import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  addMemory, updateMemory, forgetMemory, forgetMatching, previewForgetMatching, getMemory, listMemories, memoryStats, exportMemories,
  renderMemoryFiles, listPersonaIds, MEMORY_KINDS, type MemoryRow,
} from "@claudia/core";
import type { Ctx } from "../context.js";

/** Bentuk untuk UI: `pinned` boolean. */
export function memoryView(r: MemoryRow) {
  return { ...r, pinned: r.pinned === 1 };
}

const OWNED_KINDS = ["fakta", "preferensi", "keputusan"] as const;

function zodMessage(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join(".") || "isian"}: ${i.message}`).join("; ");
}

/**
 * Ingatan (Fase K, ADR-13). Pemilik bisa melihat, menambah, mengubah, menyematkan, melupakan, dan mengekspor.
 * Semua lewat proxy web (token tidak sampai ke browser); agent memakai /internal/memory/* lewat server MCP.
 */
export function registerMemoryRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const badRequest = (reply: FastifyReply, error: string) => reply.code(400).send({ error });
  const personaOk = (id: string) => id === "owner" || listPersonaIds().includes(id);

  app.get("/api/memories", async (req, reply) => {
    const q = z
      .object({
        persona: z.string().max(64).optional(),
        includeOwner: z.enum(["0", "1"]).optional(),
        includeForgotten: z.enum(["0", "1"]).optional(),
        q: z.string().max(300).optional(),
        kind: z.enum(MEMORY_KINDS).optional(),
        status: z.enum(["aktif", "usulan"]).optional(),
        limit: z.coerce.number().int().min(1).max(1000).optional(),
      })
      .safeParse(req.query ?? {});
    if (!q.success) return badRequest(reply, zodMessage(q.error));
    if (q.data.persona && !personaOk(q.data.persona)) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    const rows = listMemories(db, {
      personaId: q.data.persona,
      includeOwner: q.data.includeOwner === "1",
      includeForgotten: q.data.includeForgotten === "1",
      q: q.data.q,
      kind: q.data.kind,
      status: q.data.status,
      limit: q.data.limit,
    });
    return { memories: rows.map(memoryView) };
  });

  app.get("/api/memories/stats", async () => memoryStats(db));

  app.get("/api/memories/export", async (_req, reply) => {
    reply.header("content-disposition", `attachment; filename="ingatan-claudia-${new Date().toISOString().slice(0, 10)}.json"`);
    return exportMemories(db);
  });

  app.post("/api/memories", async (req, reply) => {
    const b = z
      .object({
        scope: z.enum(["owner", "persona"]),
        personaId: z.string().max(64).optional(),
        kind: z.enum(OWNED_KINDS).default("fakta"),
        text: z.string().max(2000),
        pinned: z.boolean().optional(),
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return badRequest(reply, zodMessage(b.error));
    if (b.data.scope === "persona" && (!b.data.personaId || !personaOk(b.data.personaId) || b.data.personaId === "owner")) {
      return reply.code(404).send({ error: "Persona tidak ditemukan." });
    }
    // Ingatan yang ditulis pemilik sendiri langsung disematkan, kecuali pemilik memilih tidak.
    const row = addMemory(db, {
      scope: b.data.scope,
      personaId: b.data.scope === "persona" ? b.data.personaId : null,
      kind: b.data.kind,
      text: b.data.text,
      source: "pemilik",
      pinned: b.data.pinned ?? true,
      actor: "owner",
    });
    return reply.code(201).send(memoryView(row));
  });

  app.patch<{ Params: { id: string } }>("/api/memories/:id", async (req, reply) => {
    const id = Number(req.params.id);
    const b = z
      .object({
        text: z.string().max(2000).optional(),
        kind: z.enum(OWNED_KINDS).optional(),
        pinned: z.boolean().optional(),
        status: z.literal("aktif").optional(),
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return badRequest(reply, zodMessage(b.error));
    if (!Number.isInteger(id) || !getMemory(db, id) || getMemory(db, id)!.forgotten_at) return reply.code(404).send({ error: "Ingatan tidak ditemukan." });
    return memoryView(updateMemory(db, id, b.data, "owner"));
  });

  app.delete<{ Params: { id: string } }>("/api/memories/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !forgetMemory(db, id, "owner")) return reply.code(404).send({ error: "Ingatan tidak ditemukan." });
    return { ok: true };
  });

  app.post("/api/memories/forget", async (req, reply) => {
    const b = z
      .object({
        about: z.string().trim().min(2, "Tulis hal yang ingin dilupakan.").max(300),
        personaId: z.string().max(64).optional(),
        dryRun: z.boolean().optional(),
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!b.success) return badRequest(reply, zodMessage(b.error));
    if (b.data.personaId && (!personaOk(b.data.personaId) || b.data.personaId === "owner")) return reply.code(404).send({ error: "Persona tidak ditemukan." });
    if (b.data.dryRun) {
      const rows = previewForgetMatching(db, b.data.about, { personaId: b.data.personaId ?? null });
      return { count: rows.length, preview: rows.slice(0, 5).map(memoryView) };
    }
    return { count: forgetMatching(db, b.data.about, { personaId: b.data.personaId ?? null, actor: "owner" }) };
  });

  app.post("/api/memories/render", async () => {
    renderMemoryFiles(db);
    return { ok: true };
  });
}
