import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checkPrereqs, preparePrereqs, prereqContext, listAccounts, type PrereqProgress } from "@claudia/core";
import type { Ctx } from "../context.js";

export interface PrereqRouteDeps { check?: typeof checkPrereqs; prepare?: typeof preparePrereqs }

export function registerPrereqRoutes(app: FastifyInstance, ctx: Ctx): void {
  let active = false;
  const progress: Record<string, PrereqProgress> = {};
  let cached: ReturnType<typeof checkPrereqs> | undefined;
  let checkedAt = 0;
  const context = () => prereqContext({ claudeBin: ctx.config().claudeBin, managedLogin: listAccounts(ctx.db).length > 0 });
  const check = () => {
    if (!cached || Date.now() - checkedAt > 15_000) { cached = (ctx.prereqDeps?.check ?? checkPrereqs)(context()); checkedAt = Date.now(); }
    return cached;
  };
  app.get("/api/prereqs", async () => ({ items: check(), active, progress }));
  app.post("/api/prereqs/install", async (req, reply) => {
    const body = z.object({ id: z.string().min(1).max(80) }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pilih satu perlengkapan yang ingin disiapkan." });
    const item = check().find((p) => p.id === body.data.id);
    if (!item) return reply.code(400).send({ error: "Perlengkapan tidak dikenal." });
    if (active) return reply.code(409).send({ error: "Tunggu pemasangan yang sedang berjalan." });
    if (item.ownerAction && !item.ready) return reply.code(409).send({ error: item.ownerAction, instructions: item.ownerAction });
    active = true;
    // Yield the response before running checks. Installers use asynchronous spawn, never a request shell.
    setImmediate(() => {
      void (ctx.prereqDeps?.prepare ?? preparePrereqs)({ id: item.id, context,
        onProgress: (event) => { progress[event.id] = event; },
      }).catch(() => {
        progress[item.id] = { id: item.id, name: item.name, state: "error", detail: "Pemasangan belum berhasil. Coba lagi." };
      }).finally(() => { active = false; cached = undefined; });
    });
    return reply.code(202).send({ ok: true });
  });
}
