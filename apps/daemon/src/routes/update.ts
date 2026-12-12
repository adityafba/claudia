import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  appRoot, paths, updateConfig, updateStatus, checkAndStore, getUpdateState, setUpdateState, getUpdateSource, currentRelease,
  readPrevious, checkForUpdate, setUpdateSource, kvSet, UpdateError, NO_SOURCE_MESSAGE, logger, type ReleaseInfo,
} from "@claudia/core";
import type { Ctx } from "../context.js";

/** Titik suntik untuk pengujian; produksi memakai bawaan. */
export interface UpdateRouteDeps {
  check?: typeof checkForUpdate;
  /** jalankan proses terlepas dari daemon (harus tetap hidup saat daemon dimulai ulang) */
  spawnDetached?: (cmd: string, args: string[], env: NodeJS.ProcessEnv) => { pid?: number };
  appDir?: string;
  cliPath?: string;
}

const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw httpError(400, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

function defaultSpawn(cmd: string, args: string[], env: NodeJS.ProcessEnv): { pid?: number } {
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", env });
  child.on("error", (e) => logger().error({ err: e.message }, "proses pembaruan gagal dimulai"));
  child.unref();
  return { pid: child.pid };
}

/**
 * Mulai `claudia update --ya` / `claudia rollback --ya` sebagai proses TERLEPAS (detached): proses ini harus selamat
 * ketika launchd memulai ulang daemon di tengah pembaruan. Kemajuan ditulis proses itu ke kv `update.state`.
 */
export function startUpdateProcess(
  ctx: Ctx,
  action: "update" | "rollback",
  opts: { skipDryRun?: boolean; restoreDb?: "auto" | "yes" | "no" } = {},
): { pid?: number } {
  const deps = ctx.updateDeps ?? {};
  const cli = deps.cliPath ?? path.join(appRoot(), "apps", "cli", "dist", "main.js");
  if (!deps.spawnDetached && !fs.existsSync(cli)) throw httpError(409, "Perintah claudia belum dibangun di folder aplikasi. Jalankan: claudia update di Terminal.");
  const args = [cli, action, "--ya"];
  if (action === "update" && opts.skipDryRun) args.push("--tanpa-uji-kering");
  if (action === "rollback" && opts.restoreDb === "yes") args.push("--db");
  if (action === "rollback" && opts.restoreDb === "no") args.push("--tanpa-db");
  const env = { ...process.env, CLAUDIA_HOME: paths().home, CLAUDIA_APP_ROOT: appRoot() };
  const { pid } = (deps.spawnDetached ?? defaultSpawn)(process.execPath, args, env);
  setUpdateState(ctx.db, {
    state: "applying",
    message: action === "update" ? "Memulai pembaruan…" : "Memulai pengembalian versi…",
    pid,
    action,
  });
  return { pid };
}

/**
 * API pembaruan (docs/02-api.md "Pembaruan"). Status dibaca dari hasil pemeriksaan terakhir; yang menyentuh jaringan
 * hanya `POST /api/update/check`. Pemasangan berjalan di proses terpisah dan menyimpan kemajuannya di kv `update.state`,
 * sehingga UI bisa terus memantau `GET /api/update` setelah daemon dimulai ulang.
 */
export function registerUpdateRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const deps = () => ctx.updateDeps ?? {};
  // versi dari proses yang berjalan; commit penuh dibaca dari folder aplikasi (sama dengan yang berjalan, kecuali di tengah penukaran)
  const fullCurrent = async (): Promise<ReleaseInfo> => ({ version: ctx.version, commit: (await currentRelease(deps().appDir)).commit });
  const status = async () => updateStatus(db, ctx.config(), { appDir: deps().appDir, current: await fullCurrent() });
  const mustNotBeApplying = () => {
    if (getUpdateState(db).state === "applying") throw httpError(409, "Pembaruan sedang berjalan. Tunggu sampai selesai.");
  };

  app.get("/api/update", async () => status());

  app.put("/api/update/source", async (req) => {
    const { url } = parse(z.object({ url: z.string({ required_error: "Alamat sumber wajib diisi.", invalid_type_error: "Alamat sumber harus berupa teks." }).trim().min(1, "Alamat sumber wajib diisi.").max(4096, "Alamat sumber terlalu panjang.") }), req.body);
    mustNotBeApplying();
    try {
      await setUpdateSource(url, deps().appDir);
    } catch (e) {
      if (e instanceof UpdateError) throw httpError(e.code === "bad-source" ? 400 : 409, e.message);
      throw e;
    }
    // Hasil pemeriksaan repo lama tidak berlaku untuk sumber yang baru.
    kvSet(db, "update.check", "");
    updateConfig((c) => { c.update.available = undefined; });
    return status();
  });

  app.post("/api/update/check", async () => {
    mustNotBeApplying();
    let error: string | null = null;
    try {
      await checkAndStore(db, { appDir: deps().appDir, channel: ctx.config().update.channel, check: deps().check });
    } catch (e) {
      if (!(e instanceof UpdateError)) throw e;
      error = e.message;
    }
    return { ...(await status()), error };
  });

  app.post("/api/update/apply", async (req, reply) => {
    const body = parse(z.object({ skipDryRun: z.boolean().optional() }), req.body);
    mustNotBeApplying();
    if (!(await getUpdateSource(deps().appDir)).configured) throw httpError(409, NO_SOURCE_MESSAGE);
    startUpdateProcess(ctx, "update", { skipDryRun: body.skipDryRun });
    reply.code(202);
    return { state: "applying", message: getUpdateState(db).message };
  });

  app.post("/api/update/rollback", async (req, reply) => {
    const body = parse(z.object({ restoreDb: z.enum(["auto", "yes", "no"]).optional() }), req.body);
    mustNotBeApplying();
    if (!readPrevious() || !fs.existsSync(`${deps().appDir ?? appRoot()}.prev`)) {
      throw httpError(409, "Tidak ada versi sebelumnya untuk dikembalikan.");
    }
    startUpdateProcess(ctx, "rollback", { restoreDb: body.restoreDb });
    reply.code(202);
    return { state: "applying", message: getUpdateState(db).message };
  });

  app.put("/api/update/settings", async (req) => {
    const b = parse(
      z.object({ channel: z.enum(["stable", "main"]).optional(), autoCheck: z.boolean().optional(), autoInstall: z.boolean().optional() }),
      req.body,
    );
    updateConfig((c) => {
      if (b.channel !== undefined && b.channel !== c.update.channel) {
        c.update.channel = b.channel;
        c.update.available = undefined; // hasil periksa kanal lama tidak berlaku
      }
      if (b.autoCheck !== undefined) c.update.autoCheck = b.autoCheck;
      if (b.autoInstall !== undefined) c.update.autoInstall = b.autoInstall;
    });
    return status();
  });
}
