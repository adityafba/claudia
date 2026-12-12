import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createHook, rotateHookSecret, deleteHook, listHooks, receiveHook, ID_PATTERN } from "@claudia/core";
import type { Ctx } from "../context.js";

const id = z.string().regex(ID_PATTERN, "gunakan huruf kecil, angka, dan tanda minus");
const params = z.object({ persona: id, job: id });
const empty = z.object({}).strict("Permintaan tidak boleh berisi pengaturan lain.");

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) throw Object.assign(new Error(`Masukan pemicu tidak valid: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`), { statusCode: 400 });
  return result.data;
}

export function registerHookRoutes(app: FastifyInstance, ctx: Ctx): void {
  const url = (persona: string, job: string) => `http://127.0.0.1:${ctx.config().apiPort}/hooks/${persona}/${job}`;
  app.get("/api/hooks", async () => listHooks(ctx.db).map((h) => ({ ...h, url: url(h.persona, h.job) })));
  app.post("/api/hooks/:persona/:job", async (req, reply) => {
    const { persona, job } = parse(params, req.params);
    parse(empty, req.body);
    reply.header("cache-control", "no-store");
    return { ...createHook(ctx.db, persona, job), url: url(persona, job) };
  });
  app.post("/api/hooks/:persona/:job/rotate", async (req, reply) => {
    const { persona, job } = parse(params, req.params);
    parse(empty, req.body);
    reply.header("cache-control", "no-store");
    return { ...rotateHookSecret(ctx.db, persona, job), url: url(persona, job) };
  });
  app.delete("/api/hooks/:persona/:job", async (req) => {
    const { persona, job } = parse(params, req.params);
    deleteHook(ctx.db, persona, job);
    return { ok: true };
  });

  // Encapsulation menjaga parser JSON API tetap biasa; webhook selalu byte asli.
  void app.register(async (hooks) => {
    hooks.setErrorHandler((error, _req, reply) => {
      if (error instanceof Error && "statusCode" in error && error.statusCode === 413) return reply.code(413).send({ error: "Muatan webhook terlalu besar. Maksimal 1 MB." });
      throw error;
    });
    hooks.removeAllContentTypeParsers();
    hooks.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));
    hooks.post("/hooks/:persona/:job", { bodyLimit: 1024 * 1024 }, async (req, reply) => {
      const { persona, job } = parse(params, req.params);
      const result = receiveHook(ctx.db, persona, job, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), req.headers, ctx.config().runs.maxRetries);
      return reply.code(result.status).send(result.body);
    });
  });
}
