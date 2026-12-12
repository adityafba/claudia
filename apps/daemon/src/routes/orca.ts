import { z } from "zod";
import type { FastifyInstance } from "fastify";
import {
  orcaClient, detectOrca, listOrcaBots, OrcaDelegator, OrcaRuntime, DelegateSchema, ConnectorSchema, orcaConnector,
  orcaBotProposal, getDelegation, getRun, loadPersona, listPersonaIds, enabledAddonsFor, writePersona, configureAddon,
  updateConfig, kvGet, kvSet, audit, getApproval, markExecuting, markExecuted, OrcaGoogleSignIn, type OrcaCall, type ReadOnlyCall,
} from "@claudia/core";
import type { Ctx } from "../context.js";

export interface OrcaRouteDeps { call?: OrcaCall; readOnly?: ReadOnlyCall; detected?: () => boolean; bin?: string; pollMs?: number }
const settingsSchema = z.object({ enabled: z.boolean(), dailyCap: z.number().int().min(0).max(100),
  personaCaps: z.record(z.number().int().min(0).max(100)).default({}), manageRuntime: z.boolean().default(true) }).strict();

export function registerOrcaRoutes(app: FastifyInstance, ctx: Ctx) {
  const call = ctx.orcaDeps?.call ?? orcaClient();
  const detected = ctx.orcaDeps?.detected ?? (() => detectOrca());
  const delegator = new OrcaDelegator(ctx.db, ctx.config, ctx.orcaDeps?.readOnly);
  const runtime = new OrcaRuntime(ctx.config, call, ctx.orcaDeps?.bin);
  const google = new OrcaGoogleSignIn(ctx.orcaDeps?.bin, undefined, (status) => audit(ctx.db, "owner", "orca.gmail-login", undefined, { status }));
  app.addHook("onReady", async () => { delegator.start(ctx.orcaDeps?.pollMs); runtime.start(); });
  app.addHook("preClose", async () => { delegator.stop(); runtime.stop(); google.stop(); });

  app.post("/api/orca/google/connect", async (_req, reply) => {
    if (!ctx.config().orca.enabled || !detected()) return reply.code(400).send({ error: "Aktifkan tim bantuan yang tersedia sebelum menyambungkan Gmail." });
    return google.start();
  });
  app.get("/api/orca/google/connect", async () => google.current() ?? { status: "idle", message: "Gmail belum disambungkan melalui Claudia." });
  app.post("/api/orca/google/callback", async (req, reply) => {
    const input = z.object({ id: z.string().uuid(), callback: z.string().min(1).max(8000) }).strict().safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: "Tempel alamat callback login yang lengkap." });
    google.submit(input.data.id, input.data.callback);
    return { ok: true };
  });

  app.get("/api/orca", async () => {
    const installed = detected();
    let bots: Awaited<ReturnType<typeof listOrcaBots>> = [];
    let botError: string | null = null;
    if (installed && ctx.config().orca.enabled) {
      try { bots = await listOrcaBots(call); } catch { botError = "Daftar kru mesin belum dapat dibaca."; }
    }
    const links = JSON.parse(kvGet(ctx.db, "orca.bot-links") ?? "{}") as Record<string, string>;
    const connectorPersonaIds = listPersonaIds().filter((id) => {
      try { return loadPersona(id).addons.includes("orca-konektor") && enabledAddonsFor(ctx.db, id).includes("orca-konektor"); } catch { return false; }
    });
    return { installed, settings: ctx.config().orca, runtime: runtime.state, bots, links, botError, connectorPersonaIds,
      connectors: { gmail: "login-diperlukan", slack: "konteks-bot-diperlukan", botCreation: "belum-didukung" } };
  });
  app.put("/api/orca", async (req, reply) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Batas bantuan harus angka bulat 0–100 dan sakelar harus benar/salah." });
    if (parsed.data.enabled && !detected()) return reply.code(400).send({ error: "Mesin bantuan belum terpasang. Claudia tetap dapat bekerja tanpa tim tambahan." });
    const ids = listPersonaIds();
    if (Object.keys(parsed.data.personaCaps).some((id) => !ids.includes(id))) return reply.code(400).send({ error: "Persona untuk batas bantuan tidak ditemukan." });
    updateConfig((cfg) => { cfg.orca = parsed.data; });
    if (!parsed.data.enabled) google.stop();
    audit(ctx.db, "owner", "orca.pengaturan", undefined, parsed.data);
    await runtime.sync();
    return { ok: true };
  });
  // Rincian proposal hanya di Ruang mesin. UI awam menggunakan kru native yang sudah tersedia.
  app.put<{ Params: { id: string } }>("/api/personas/:id/orca-connectors", async (req, reply) => {
    const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pilih aktif atau nonaktif untuk akses sambungan." });
    if (!listPersonaIds().includes(req.params.id)) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    if (parsed.data.enabled && !ctx.config().orca.enabled) return reply.code(400).send({ error: "Aktifkan tim bantuan sebelum memberikan akses sambungan." });
    const persona = loadPersona(req.params.id);
    persona.addons = persona.addons.filter((id) => id !== "orca-konektor");
    if (parsed.data.enabled) persona.addons.push("orca-konektor");
    writePersona(ctx.db, persona, { message: `${parsed.data.enabled ? "Izinkan" : "Cabut"} akses sambungan Gmail/Slack` });
    const ids = listPersonaIds().filter((id) => { try { return loadPersona(id).addons.includes("orca-konektor"); } catch { return false; } });
    configureAddon(ctx.db, "orca-konektor", {}, ids);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/personas/:id/orca-proposal", async (req, reply) => {
    if (!listPersonaIds().includes(req.params.id)) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    return orcaBotProposal(loadPersona(req.params.id));
  });
  app.put<{ Params: { id: string } }>("/api/personas/:id/orca-link", async (req, reply) => {
    if (!ctx.config().orca.enabled) return reply.code(400).send({ error: "Tim bantuan belum aktif." });
    if (!listPersonaIds().includes(req.params.id)) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    const parsed = z.object({ botId: z.string().min(1).max(200), confirmed: z.literal(true) }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pilih kru dan konfirmasikan pemasangan." });
    const bots = await listOrcaBots(call);
    if (!bots.some((bot) => bot.id === parsed.data.botId)) return reply.code(400).send({ error: "Kru tidak ditemukan pada daftar mesin bantuan." });
    const links = JSON.parse(kvGet(ctx.db, "orca.bot-links") ?? "{}");
    links[req.params.id] = parsed.data.botId; kvSet(ctx.db, "orca.bot-links", JSON.stringify(links));
    audit(ctx.db, "owner", "orca.bot-terpasang", req.params.id, { botId: parsed.data.botId });
    return { ok: true };
  });

  app.post("/internal/orca/delegate", async (req, reply) => {
    const parsed = z.object({ runId: z.number().int().positive(), ...DelegateSchema.shape }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Isi agent, tugas mandiri, dan batas waktu 1–30 menit yang valid." });
    const { runId, ...task } = parsed.data;
    const row = await delegator.submit(runId, task);
    return delegator.wait(row);
  });
  app.get<{ Params: { id: string } }>("/internal/orca/delegate/:id", async (req, reply) => {
    const row = getDelegation(ctx.db, req.params.id);
    return row ?? reply.code(404).send({ error: "Delegasi tidak ditemukan." });
  });
  app.post("/internal/orca/connector", async (req, reply) => {
    const parsed = z.object({ runId: z.number().int().positive(), input: ConnectorSchema }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Argumen sambungan tidak valid." });
    if (!ctx.config().orca.enabled) return reply.code(400).send({ error: "Tim bantuan belum diaktifkan." });
    const { runId, input } = parsed.data;
    const run = getRun(ctx.db, runId);
    if (!run || run.status !== "running") return reply.code(400).send({ error: "Misi tidak sedang berjalan." });
    const persona = loadPersona(run.persona_id);
    if (!persona.addons.includes("orca-konektor") || !enabledAddonsFor(ctx.db, run.persona_id).includes("orca-konektor"))
      return reply.code(403).send({ error: "Sambungan belum diizinkan untuk persona ini." });
    if (input.tool === "slack_post") {
      const approval = getApproval(ctx.db, input.approvalId);
      if (run.phase !== "approved" || !approval || approval.status !== "approved" || approval.run_id !== run.parent_run_id ||
        approval.persona_id !== run.persona_id || new Date(approval.expires_at) <= new Date())
        return reply.code(403).send({ error: "Pesan hanya dapat dikirim pada fase yang sudah disetujui pemilik." });
      let preview;
      try { preview = JSON.parse(approval.preview_json ?? "null"); } catch { /* gagal tertutup */ }
      if (preview?.tool !== "slack_post" || preview?.ref !== input.ref || preview?.text !== input.text)
        return reply.code(403).send({ error: "Tujuan dan isi pesan harus sama persis dengan pratinjau yang disetujui." });
      markExecuting(ctx.db, input.approvalId);
      audit(ctx.db, `run:${runId}`, "orca.slack-post.mulai", String(input.approvalId));
      try {
        const result = await orcaConnector(call, input);
        markExecuted(ctx.db, input.approvalId);
        audit(ctx.db, `run:${runId}`, "orca.slack-post.selesai", String(input.approvalId));
        return { result };
      } catch {
        ctx.db.prepare("UPDATE approvals SET status = 'uncertain' WHERE id = ?").run(input.approvalId);
        audit(ctx.db, `run:${runId}`, "orca.slack-post.tidak-pasti", String(input.approvalId));
        return reply.code(409).send({ error: "Hasil kirim belum pasti. Jangan kirim ulang; periksa riwayat tujuan terlebih dahulu." });
      }
    }
    const result = await orcaConnector(call, input);
    audit(ctx.db, `run:${runId}`, `orca.${input.tool}`);
    return { result };
  });
}
