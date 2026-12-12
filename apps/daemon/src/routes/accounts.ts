import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  listAccounts, getAccount, activeAccount, busyAccountIds, maskEmail, setAccountPaused, setAccountOrder,
} from "@claudia/core";
import type { Ctx } from "../context.js";

/** Error 4xx untuk penangan error server (pesan Bahasa Indonesia). */
const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw httpError(400, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/**
 * Akun Claude terkelola (ADR-10). Hanya metadata; email selalu disamarkan, token tidak pernah ada di Claudia.
 * Menambah/login akun hanya lewat CLI di Mac mini (`claudia akun tambah|login`), karena login butuh browser pemilik.
 */
export function registerAccountRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const mustGet = (id: string) => {
    const a = getAccount(db, id);
    if (!a) throw httpError(404, "Akun Claude tidak ditemukan.");
    return a;
  };

  app.get("/api/accounts", async () => {
    const active = activeAccount(db)?.id ?? null;
    const busy = busyAccountIds(db);
    return {
      autoSwitch: ctx.config().accounts.autoSwitch,
      activeId: active,
      accounts: listAccounts(db).map((a) => ({
        id: a.id,
        label: a.label,
        email: maskEmail(a.email),
        order: a.order_idx,
        active: a.id === active,
        running: busy.has(a.id),
        paused: !!a.paused,
        cooldown_until: a.cooldown_until,
        signed_out_at: a.signed_out_at,
        last_ok_at: a.last_ok_at,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/api/accounts/:id/pause", async (req) => {
    setAccountPaused(db, mustGet(req.params.id).id, true);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/accounts/:id/resume", async (req) => {
    setAccountPaused(db, mustGet(req.params.id).id, false);
    return { ok: true };
  });

  app.put("/api/accounts/order", async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().min(1)).min(1) }), req.body);
    try {
      setAccountOrder(db, ids);
    } catch (e) {
      throw httpError(400, (e as Error).message);
    }
    return { ok: true };
  });
}
