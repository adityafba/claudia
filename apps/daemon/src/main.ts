#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  initHome, logger, recoverInterrupted, Worker, Scheduler, integrityOk, dailyDbBackup, pruneLogs,
  listProfiles, checkSession, kvGet, kvSet, appRoot, paths, currentRelease, updateTick, notifier, downtimeNotice,
} from "@claudia/core";
import { buildServer } from "./server.js";
import { startUpdateProcess } from "./routes/update.js";
import { liveConfig, type Ctx } from "./context.js";
import { startTelegram } from "./gateway/telegram.js";
import { startWhatsApp } from "./gateway/whatsapp.js";

function version(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(appRoot(), "package.json"), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

async function main() {
  const { config, db } = initHome();
  const log = logger();
  if (!integrityOk(db)) {
    log.fatal("Database rusak. Jalankan: claudia restore <arsip backup>");
    console.error("Database rusak. Jalankan: claudia restore <arsip backup> (backup harian ada di ~/claudia/backups)");
    process.exit(78); // EX_CONFIG: launchd tidak perlu terus me-restart dengan cepat
  }
  const cfg = liveConfig(config);
  const worker = new Worker({ db, config: cfg });
  // ctx dibuat sesudah scheduler; pemeriksaan pembaruan harian membacanya saat dipanggil
  const scheduler = new Scheduler({
    db,
    config: cfg,
    updateTick: (now) =>
      updateTick({ db, config: cfg, notify: (t) => notifier.owner(t), apply: () => void startUpdateProcess(ctx, "update") }, now),
  });
  const commit = (await currentRelease(appRoot())).commit.slice(0, 7);
  const ctx: Ctx = { db, config: cfg, worker, scheduler, startedAt: new Date(), version: version(), commit };

  const recovered = recoverInterrupted({ db, config: cfg() });
  if (recovered) log.warn({ recovered }, "run terputus dipulihkan");
  // H3: dihitung sebelum tick pertama scheduler (yang menimpa waktu tick terakhir).
  const backNotice = downtimeNotice(db, cfg(), { recovered });

  const app = buildServer(ctx);
  await app.listen({ host: cfg().apiHost, port: cfg().apiPort });
  log.info({ port: cfg().apiPort, version: ctx.version, commit }, "Claudia daemon aktif");
  fs.writeFileSync(path.join(paths().home, "daemon.pid"), String(process.pid));

  // Gateway chat; dimulai ulang otomatis bila pengaturan kanal berubah.
  const chatDeps = { db, config: cfg, worker };
  let stopChannels: (() => Promise<void>)[] = [];
  let channelSig = "";
  const applyChannels = async () => {
    const c = cfg();
    const sig = JSON.stringify([c.channels, kvGet(db, "channels.restart") ?? ""]);
    if (sig === channelSig) return;
    channelSig = sig;
    for (const s of stopChannels) await s().catch(() => undefined);
    stopChannels = [];
    for (const start of [startTelegram, startWhatsApp]) {
      try {
        stopChannels.push(await start(chatDeps));
      } catch (e) {
        log.error({ err: (e as Error).message }, "kanal chat gagal dimulai");
      }
    }
  };
  // Berantai: timer dan tombol di UI tidak boleh memulai dua sambungan sekaligus.
  let syncing = Promise.resolve();
  const syncChannels = () =>
    (syncing = syncing.then(applyChannels).catch((e) => void log.error({ err: (e as Error).message }, "sinkron kanal gagal")));
  ctx.syncChannels = syncChannels;
  await syncChannels();
  const channelTimer = setInterval(() => void syncChannels(), 15_000);

  worker.start();
  scheduler.start();
  // Beri WhatsApp waktu tersambung sebelum kabar "aktif lagi" dikirim.
  if (backNotice) setTimeout(() => void notifier.owner(backNotice), 30_000).unref();

  // Pemeliharaan harian: backup DB, pangkas log, cek sesi login.
  const maintenance = async () => {
    const today = new Date().toISOString().slice(0, 10);
    if (kvGet(db, "maintenance.day") === today) return;
    kvSet(db, "maintenance.day", today);
    try {
      dailyDbBackup(db, cfg().backup.keepDays);
      pruneLogs(30);
      const runsDir = paths().runs;
      const cutoff = Date.now() - cfg().runs.logRetentionDays * 86_400_000;
      for (const f of fs.readdirSync(runsDir)) {
        const full = path.join(runsDir, f);
        if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true });
      }
      for (const p of listProfiles(db)) await checkSession(db, p.id).catch(() => undefined);
    } catch (e) {
      log.error({ err: (e as Error).message }, "pemeliharaan harian gagal");
    }
  };
  void maintenance();
  const maintTimer = setInterval(() => void maintenance(), 10 * 60_000);

  let shuttingDown = false;
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ sig }, "daemon berhenti");
    clearInterval(channelTimer);
    clearInterval(maintTimer);
    scheduler.stop();
    await worker.stop(10_000);
    for (const s of stopChannels) await s().catch(() => undefined);
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (e) => log.error({ err: String(e) }, "unhandledRejection"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
