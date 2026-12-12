import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  detectSources, previewImport, applyImport, summarizePlan, PersonaExistsError, personaExists, IMPORT_SOURCES, ID_PATTERN,
} from "@claudia/core";
import type { Ctx } from "../context.js";

const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

const body = z.object({
  source: z.enum(IMPORT_SOURCES, { errorMap: () => ({ message: `pilih salah satu: ${IMPORT_SOURCES.join(", ")}` }) }),
  personaId: z.string().regex(ID_PATTERN, "gunakan huruf kecil, angka, dan tanda minus"),
  personaName: z.string().trim().min(1, "nama persona wajib diisi").max(80, "nama persona terlalu panjang"),
  rolePack: z.string().regex(ID_PATTERN, "kelas tidak valid").default("umum"),
});
const applyBody = body.extend({ overwrite: z.boolean().default(false) });

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw httpError(400, `Masukan impor tidak valid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** Kesalahan rencana (id tidak valid, kelas tidak ada, referensi rusak) adalah kesalahan masukan, bukan server. */
function plan(input: z.infer<typeof body>) {
  try {
    return previewImport(input.source, input);
  } catch (e) {
    throw httpError(400, (e as Error).message);
  }
}

/**
 * Impor persona dari aplikasi agent lain (Fase H). Sumber selalu dibaca ulang di server:
 * draf dari browser tidak pernah dipercaya, dan teks sudah disunting sebelum keluar dari core.
 */
export function registerImportRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get("/api/import/sources", async () => detectSources());

  app.post("/api/import/preview", async (req) => {
    const input = parse(body, req.body);
    return { ...summarizePlan(plan(input)), exists: personaExists(input.personaId) };
  });

  app.post("/api/import/apply", async (req) => {
    const input = parse(applyBody, req.body);
    const p = plan(input);
    try {
      return { ok: true, ...applyImport(ctx.db, p, { overwrite: input.overwrite }) };
    } catch (e) {
      if (e instanceof PersonaExistsError) throw httpError(409, e.message);
      throw e;
    }
  });
}
