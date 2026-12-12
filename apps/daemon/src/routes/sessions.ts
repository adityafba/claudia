import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { listPersonaIds, openInteractiveSession, remoteStatus, type InteractiveOptions, type SessionResult, type RemoteStatus } from "@claudia/core";
import type { Ctx } from "../context.js";

export interface SessionRouteDeps {
  open?: (db: Ctx["db"], id: string, options: InteractiveOptions) => Promise<SessionResult>;
  status?: (options: { claudeBin: string }) => RemoteStatus;
}

export function registerSessionRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post<{ Params: { id: string } }>("/api/personas/:id/session", async (req, reply) => {
    if (!listPersonaIds().includes(req.params.id)) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    const body = z.object({ via: z.enum(["terminal", "orca"]) }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pilih tempat sesi: terminal atau orca." });
    return (ctx.sessionDeps?.open ?? openInteractiveSession)(ctx.db, req.params.id, { via: body.data.via, config: ctx.config() });
  });
  app.get("/api/remote/status", async () => (ctx.sessionDeps?.status ?? remoteStatus)({ claudeBin: ctx.config().claudeBin }));
}
