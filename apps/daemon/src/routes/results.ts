import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  listPersonaIds, getRun, firstMissionInfo, startFirstMission, listOutputs, outputPath, resolveTableFile, readTable,
  queryTable, writeOutput, TableError, FIRST_FILE_MAX_BYTES, type Cell,
} from "@claudia/core";
import type { Ctx } from "../context.js";

const CellSchema = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]);

function zodMessage(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join(".") || "isian"}: ${i.message}`).join("; ");
}

/**
 * Nilai pertama (Fase Q) dan berkas hasil misi (C4) untuk pemilik, serta tool tabel (C5) untuk agent.
 * Rute /api/* lewat proxy web; rute /internal/table/* hanya dipanggil server MCP selama run berjalan, dan persona
 * SELALU diambil dari run itu, bukan dari masukan agent.
 */
export function registerResultRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const fail = (reply: FastifyReply, code: number, error: string) => reply.code(code).send({ error });
  const persona = (id: string) => listPersonaIds().includes(id);

  /* ---------------- uji pertama dengan berkas ---------------- */

  app.get<{ Params: { id: string } }>("/api/personas/:id/first-mission", async (req, reply) => {
    if (!persona(req.params.id)) return fail(reply, 404, "Persona tidak ditemukan.");
    return firstMissionInfo(db, req.params.id);
  });

  app.post<{ Params: { id: string } }>("/api/personas/:id/first-mission", async (req, reply) => {
    if (!persona(req.params.id)) return fail(reply, 404, "Persona tidak ditemukan.");
    const b = z
      .union([
        z.object({ sample: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "contoh tidak dikenal") }),
        z.object({
          name: z.string().min(1, "nama berkas wajib").max(200),
          base64: z.string().min(1, "berkas kosong").max(Math.ceil((FIRST_FILE_MAX_BYTES * 4) / 3) + 8, "berkas terlalu besar (maks 15 MB)"),
        }),
      ])
      .safeParse(req.body ?? {});
    if (!b.success) return fail(reply, 400, "Pilih berkas Excel/CSV atau salah satu contoh.");
    try {
      const r = await startFirstMission(
        db,
        req.params.id,
        "sample" in b.data ? { sample: b.data.sample } : { name: b.data.name, data: Buffer.from(b.data.base64, "base64") },
      );
      return {
        runId: r.runId, file: r.file, mission: r.mission, summary: r.summary, outputs: r.outputs,
        profile: { rows: r.profile.rows, sheet: r.profile.sheet, columns: r.profile.columns.length, issues: r.profile.issues.length, numbers: r.profile.numbers, group: r.profile.group },
      };
    } catch (e) {
      if (e instanceof TableError) return fail(reply, 400, e.message);
      throw e;
    }
  });

  /* ---------------- berkas hasil (C4) ---------------- */

  app.get<{ Params: { id: string } }>("/api/personas/:id/results", async (req, reply) => {
    if (!persona(req.params.id)) return fail(reply, 404, "Persona tidak ditemukan.");
    return { files: listOutputs(req.params.id) };
  });

  app.get<{ Params: { id: string; name: string } }>("/api/personas/:id/results/:name", async (req, reply) => {
    if (!persona(req.params.id)) return fail(reply, 404, "Persona tidak ditemukan.");
    let file: string;
    try {
      file = outputPath(req.params.id, decodeURIComponent(req.params.name));
    } catch {
      return fail(reply, 404, "Berkas hasil tidak ditemukan.");
    }
    const name = path.basename(file);
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    const type = name.toLowerCase().endsWith(".xlsx") ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8";
    reply
      .header("content-type", type)
      .header("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("cache-control", "no-store");
    return reply.send(fs.readFileSync(file));
  });

  /* ---------------- tool tabel untuk agent (C5) ---------------- */

  const runningRun = (runId: number) => {
    const r = getRun(db, runId);
    return r && r.status === "running" ? r : null;
  };

  const tableCall = async <T>(reply: FastifyReply, body: unknown, schema: z.ZodType<T & { runId: number }>, fn: (personaId: string, b: T & { runId: number }, phase: string) => Promise<unknown>) => {
    const p = schema.safeParse(body ?? {});
    if (!p.success) return fail(reply, 400, zodMessage(p.error));
    const run = runningRun(p.data.runId);
    if (!run) return fail(reply, 409, "Run tidak sedang berjalan.");
    try {
      return await fn(run.persona_id, p.data, run.phase);
    } catch (e) {
      if (e instanceof TableError) return fail(reply, 400, e.message);
      throw e;
    }
  };

  const Base = { runId: z.number().int(), file: z.string().min(1).max(300), sheet: z.union([z.string().max(100), z.number().int().min(1).max(500)]).optional() };

  app.post("/internal/table/read", async (req, reply) =>
    tableCall(reply, req.body, z.object({ ...Base, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(200).optional() }), async (pid, b) => {
      const t = await readTable(resolveTableFile(pid, b.file), { sheet: b.sheet });
      const offset = b.offset ?? 0;
      const limit = b.limit ?? 50;
      return { sheet: t.sheet, sheets: t.sheets, header: t.header, total: t.rows.length, offset, rows: t.rows.slice(offset, offset + limit) };
    }),
  );

  const Filter = z.object({
    column: z.string().max(200),
    op: z.enum(["=", "!=", ">", ">=", "<", "<=", "contains", "empty", "not_empty"]),
    value: z.union([z.string().max(500), z.number()]).optional(),
  });
  const Query = z.object({
    filter: z.array(Filter).max(20).optional(),
    derive: z.array(z.object({ as: z.string().min(1).max(100), weights: z.record(z.number()), round: z.number().int().min(0).max(6).optional() })).max(10).optional(),
    bands: z.array(z.object({ column: z.string().max(200), as: z.string().min(1).max(100), scale: z.array(z.object({ min: z.number(), label: z.string().max(50) })).min(1).max(20) })).max(5).optional(),
    groupBy: z.array(z.string().max(200)).max(5).optional(),
    aggregate: z.array(z.object({ fn: z.enum(["count", "sum", "avg", "min", "max"]), column: z.string().max(200).optional(), as: z.string().max(100).optional() })).max(20).optional(),
    sort: z.array(z.object({ column: z.string().max(200), dir: z.enum(["asc", "desc"]).optional() })).max(5).optional(),
    columns: z.array(z.string().max(200)).max(100).optional(),
    limit: z.number().int().min(1).max(1000).optional(),
    offset: z.number().int().min(0).optional(),
  });

  app.post("/internal/table/query", async (req, reply) =>
    tableCall(reply, req.body, z.object({ ...Base, query: Query }), async (pid, b) => {
      const t = await readTable(resolveTableFile(pid, b.file), { sheet: b.sheet });
      return { sheet: t.sheet, ...queryTable(t, b.query) };
    }),
  );

  app.post("/internal/table/write", async (req, reply) =>
    tableCall(
      reply,
      req.body,
      z.object({
        runId: z.number().int(),
        name: z.string().min(1).max(120),
        sheets: z
          .array(z.object({ name: z.string().min(1).max(60), header: z.array(z.string().max(200)).min(1).max(200), rows: z.array(z.array(CellSchema).max(200)).max(50_000) }))
          .min(1)
          .max(10),
      }),
      async (pid, b, phase) => {
        // Dry-run tidak pernah menulis (tool juga dimatikan di policy.ts); dicek lagi di sini.
        if (phase === "dry") throw Object.assign(new Error("Uji kering tidak boleh menulis berkas."), { statusCode: 403 });
        const sheets = b.sheets.map((s) => ({ name: s.name, rows: [s.header as Cell[], ...(s.rows as Cell[][])] }));
        const out = writeOutput(db, pid, b.name, sheets, { runId: b.runId, actor: `run:${b.runId}` });
        return { name: out.name, path: `hasil/${out.name}`, bytes: out.bytes };
      },
    ),
  );
}
