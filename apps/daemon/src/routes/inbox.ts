import { z } from "zod";
import type { FastifyInstance } from "fastify";
import {
  CustomerSetupSchema,
  configureCustomerConnection,
  customerStatus,
  listCustomerConversations,
  customerConversation,
  getCustomerConnection,
  inboxSecretKey,
  readInboxSecret,
  tokenEquals,
  verifyCustomerSignature,
  receiveCustomerMessage,
  createCustomerDraft,
  editCustomerDraft,
  sendCustomerReply,
  whatsappCloudConnector,
  getRun,
  inboxEnabled,
  customerContext,
  parseOrderExport,
  importOrders,
  queryOrders,
  enableInboxForPersona,
  type CustomerConnector,
} from "@claudia/core";
import type { Ctx } from "../context.js";
export interface InboxRouteDeps {
  connectors?: CustomerConnector[];
}
const personaParams = z.object({ persona: z.string().regex(/^[a-z0-9][a-z0-9-]*$/) });
function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error("Isian kotak masuk belum lengkap atau tidak valid.");
  return parsed.data;
}
const phoneMessage = z.object({
  id: z.string().min(1).max(300),
  from: z.string().regex(/^\d{5,30}$/),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string().min(1).max(12000) }).optional(),
});
const cloudPayload = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }),
                messages: z.array(phoneMessage).max(100).optional(),
              }),
            }),
          )
          .max(100),
      }),
    )
    .max(100),
});
export function registerInboxRoutes(app: FastifyInstance, ctx: Ctx): void {
  const connectors = ctx.inboxDeps?.connectors ?? [whatsappCloudConnector()];
  app.get("/api/inbox/:persona", async (req) => {
    const { persona } = parse(personaParams, req.params);
    return { connections: customerStatus(ctx.db, persona), conversations: listCustomerConversations(ctx.db, persona) };
  });
  app.put("/api/inbox/:persona/connection", async (req) => {
    const { persona } = parse(personaParams, req.params);
    const result = configureCustomerConnection(ctx.db, persona, parse(CustomerSetupSchema, req.body));
    return { ...result, webhookPath: `/hooks/customer/${result.id}/messages` };
  });
  app.get("/api/inbox/:persona/conversations/:id", async (req) => {
    const { persona, id } = parse(personaParams.extend({ id: z.coerce.number().int().positive() }), req.params);
    return customerConversation(ctx.db, id, persona);
  });
  app.patch("/api/inbox/drafts/:approvalId", async (req) => {
    const { approvalId } = parse(z.object({ approvalId: z.coerce.number().int().positive() }), req.params);
    const { text } = parse(z.object({ text: z.string().min(1).max(4000) }).strict(), req.body);
    editCustomerDraft(ctx.db, approvalId, text);
    return { ok: true };
  });
  app.post("/internal/inbox/draft", async (req) => {
    const b = parse(
      z.object({ runId: z.number().int().positive(), text: z.string().min(1).max(4000) }).strict(),
      req.body,
    );
    return createCustomerDraft(ctx.db, b.runId, b.text, ctx.config().runs.approvalTtlHours);
  });
  app.post("/internal/inbox/reply", async (req) => {
    const b = parse(
      z
        .object({
          runId: z.number().int().positive(),
          approvalId: z.number().int().positive(),
          draftId: z.number().int().positive(),
          text: z.string().min(1).max(4000),
        })
        .strict(),
      req.body,
    );
    await sendCustomerReply(ctx.db, b, connectors);
    return { ok: true };
  });
  app.post("/api/orders/:persona/import", async (req) => {
    const { persona } = parse(personaParams, req.params);
    const b = parse(
      z
        .object({
          name: z.string().max(200),
          base64: z.string().max(14000000),
          marketplace: z.enum(["shopee", "tokopedia", "tiktok", "lazada"]).optional(),
        })
        .strict(),
      req.body,
    );
    const rows = await parseOrderExport(b.name, Buffer.from(b.base64, "base64"), b.marketplace);
    enableInboxForPersona(ctx.db, persona);
    return importOrders(ctx.db, persona, rows);
  });
  app.get("/api/orders/:persona", async (req) => {
    const { persona } = parse(personaParams, req.params);
    return { summary: queryOrders(ctx.db, persona) };
  });
  app.post("/internal/orders/query", async (req, reply) => {
    const b = parse(
      z
        .object({
          runId: z.number().int().positive(),
          groupBy: z.enum(["day", "product", "status"]).default("day"),
          from: z.string().optional(),
          to: z.string().optional(),
        })
        .strict(),
      req.body,
    );
    const run = getRun(ctx.db, b.runId);
    if (!run || run.status !== "running" || customerContext(ctx.db, run.id) || !inboxEnabled(ctx.db, run.persona_id))
      return reply.code(403).send({ error: "Rekap hanya tersedia untuk misi pemilik dengan kotak masuk aktif." });
    return {
      summary: queryOrders(ctx.db, run.persona_id, b.groupBy, b.from, b.to),
      note: "Omzet bruto dari harga satuan × jumlah; termasuk semua status. Bukan pembayaran bersih.",
    };
  });
  // Same local webhook surface as Fase F, with exact raw bytes and independent Meta authentication.
  void app.register(async (hooks) => {
    hooks.removeAllContentTypeParsers();
    hooks.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 1024 * 1024 }, (_req, body, done) =>
      done(null, body),
    );
    hooks.get("/hooks/customer/:connectionId/messages", async (req, reply) => {
      const { connectionId } = parse(z.object({ connectionId: z.string().uuid() }), req.params);
      const connection = getCustomerConnection(ctx.db, connectionId);
      const query = parse(
        z.object({
          "hub.mode": z.string(),
          "hub.verify_token": z.string().max(200),
          "hub.challenge": z.string().regex(/^\d{1,100}$/),
        }),
        req.query,
      );
      if (
        !connection?.enabled ||
        !inboxEnabled(ctx.db, connection.persona_id) ||
        query["hub.mode"] !== "subscribe" ||
        !tokenEquals(query["hub.verify_token"], readInboxSecret(inboxSecretKey(connectionId, "verifyToken")) ?? "")
      )
        return reply.code(403).send({ error: "Verifikasi sambungan gagal." });
      return reply.type("text/plain").send(query["hub.challenge"]);
    });
    hooks.post("/hooks/customer/:connectionId/messages", { bodyLimit: 1024 * 1024 }, async (req, reply) => {
      const { connectionId } = parse(z.object({ connectionId: z.string().uuid() }), req.params);
      const connection = getCustomerConnection(ctx.db, connectionId);
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const secret = readInboxSecret(inboxSecretKey(connectionId, "appSecret"));
      const signature = req.headers["x-hub-signature-256"];
      if (
        !connection?.enabled ||
        connection.channel !== "whatsapp-cloud" ||
        !secret ||
        typeof signature !== "string" ||
        !verifyCustomerSignature(secret, raw, signature)
      )
        return reply.code(401).send({ error: "Verifikasi sambungan gagal." });
      let payload;
      try {
        payload = cloudPayload.parse(JSON.parse(raw.toString("utf8")));
      } catch {
        return reply.code(400).send({ error: "Pesan masuk tidak dapat dibaca." });
      }
      let accepted = 0,
        duplicates = 0;
      for (const entry of payload.entry)
        for (const change of entry.changes) {
          if (change.value.metadata.phone_number_id !== connection.phone_number_id)
            return reply.code(403).send({ error: "Nomor bisnis tidak cocok." });
          for (const message of change.value.messages ?? []) {
            if (message.type !== "text" || !message.text) continue;
            const result = receiveCustomerMessage(ctx.db, connection, {
              externalId: message.id,
              handle: message.from,
              text: message.text.body,
              timestamp: Number(message.timestamp),
            });
            if (result.duplicate) duplicates++;
            else accepted++;
          }
        }
      return { accepted, duplicates };
    });
  });
}
