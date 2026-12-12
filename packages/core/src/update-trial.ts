import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths } from "./paths.js";
import { loadConfig } from "./config.js";
import { type DB, openDb, openDbNoMigrate, schemaVersion } from "./db.js";
import { runDoctor, summarize } from "./doctor.js";
import { listAccounts } from "./accounts.js";
import { enqueueRun, claimNextRun, getRun } from "./runs/repo.js";
import { executeRun } from "./runner/execute.js";
import type { TrialResult } from "./update.js";

/**
 * Uji coba pembaruan pada SALINAN data. Folder salinan berisi database (VACUUM INTO), config, persona, dan profil pemilik.
 * Run yang masih antre/berjalan di salinan dibatalkan supaya uji coba tidak pernah mengerjakan pekerjaan nyata,
 * dan port API diarahkan ke port yang tidak dipakai supaya MCP di dalam uji coba tidak bisa menyentuh daemon asli.
 */
export function prepareTrialHome(db: DB): string {
  const p = paths();
  const dir = path.join(p.home, `.update-trial-${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dbCopy = path.join(dir, "claudia.db");
  db.exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`);
  const raw = openDbNoMigrate(dbCopy);
  try {
    raw.exec("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','running','waiting_approval','timeout','interrupted','deferred','blocked')");
  } finally {
    raw.close();
  }
  const cfg = JSON.parse(fs.readFileSync(p.config, "utf8")) as Record<string, unknown>;
  cfg.apiPort = freePortSync();
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  for (const sub of ["personas", "addons"]) {
    if (fs.existsSync(path.join(p.home, sub))) fs.cpSync(path.join(p.home, sub), path.join(dir, sub), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, "shared"), { recursive: true });
  const profile = path.join(p.shared, "profile.md");
  if (fs.existsSync(profile)) fs.copyFileSync(profile, path.join(dir, "shared", "profile.md"));
  for (const sub of ["runs", "logs", "backups", "browser-profiles"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  return dir;
}

/** Port kosong acak tanpa menunggu (port rendah yang tak mungkin dipakai daemon). */
function freePortSync(): number {
  return 49_152 + Math.floor(Math.random() * 16_000);
}

/**
 * Dijalankan oleh KODE BARU (`claudia update-selftest`) dengan CLAUDIA_HOME = salinan data:
 * migrasi pada salinan, doctor cepat, lalu dry-run satu job bila sudah login Claude.
 */
export async function runTrial(opts: { dryRun?: boolean; dryRunTimeoutMs?: number } = {}): Promise<TrialResult> {
  const warnings: string[] = [];
  const raw = openDbNoMigrate(paths().db);
  const from = schemaVersion(raw);
  raw.close();
  const db = openDb(); // menjalankan migrasi kode baru pada salinan
  try {
    const to = schemaVersion(db);
    const checks = runDoctor({ quick: true, config: loadConfig(), db });
    const s = summarize(checks);
    const failed = checks.filter((c) => c.status === "fail").map((c) => c.title);
    const result: TrialResult = {
      ok: true,
      migrations: { from, to },
      doctor: { ok: s.ok, warn: s.warn, fail: s.fail, failed },
      dryRun: { status: "skipped", detail: "" },
      warnings,
    };
    if (s.fail > 0) {
      result.ok = false;
      return result;
    }
    if (opts.dryRun === false) {
      result.dryRun = { status: "skipped", detail: "dilewati atas permintaan" };
      warnings.push("Dry-run job dilewati atas permintaan.");
      return result;
    }
    const loggedIn = listAccounts(db).length > 0 || checks.some((c) => c.id === "claude-login" && c.status === "ok");
    if (!loggedIn) {
      result.dryRun = { status: "skipped", detail: "Claude belum login" };
      warnings.push("Dry-run job dilewati: Claude belum login di Mac ini.");
      return result;
    }
    const job = db.prepare("SELECT persona_id, id, prompt FROM jobs WHERE enabled = 1 ORDER BY persona_id, id LIMIT 1").get() as
      | { persona_id: string; id: string; prompt: string }
      | undefined;
    if (!job) {
      result.dryRun = { status: "skipped", detail: "belum ada job aktif" };
      warnings.push("Dry-run job dilewati: belum ada job aktif.");
      return result;
    }
    const queued = enqueueRun(db, { personaId: job.persona_id, jobId: job.id, source: "system", prompt: job.prompt, phase: "dry", maxRetries: 0, priority: 100 });
    const claimed = claimNextRun(db, 1);
    if (!claimed || claimed.id !== queued.id) {
      result.dryRun = { status: "uncertain", detail: "run uji tidak bisa dimulai" };
      warnings.push("Dry-run job tidak bisa dimulai pada salinan; hanya doctor dan migrasi yang teruji.");
      return result;
    }
    const finished = await executeRun({ db, config: loadConfig(), signal: AbortSignal.timeout(opts.dryRunTimeoutMs ?? 180_000) }, claimed).catch((e: Error) => {
      return { status: "failed", error: e.message } as { status: string; error: string | null };
    });
    const status = getRun(db, claimed.id)?.status ?? finished.status;
    const detail = `${job.persona_id}/${job.id}: ${status}${finished.error ? ` — ${String(finished.error).slice(0, 200)}` : ""}`;
    if (status === "succeeded") result.dryRun = { status: "ok", detail };
    else if (["failed", "timeout", "interrupted"].includes(status)) {
      result.dryRun = { status: "failed", detail };
      result.ok = false;
    } else {
      result.dryRun = { status: "uncertain", detail };
      warnings.push(`Hasil dry-run tidak pasti (${status}); hanya doctor dan migrasi yang teruji.`);
    }
    return result;
  } finally {
    db.close();
  }
}
