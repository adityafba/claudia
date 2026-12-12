import { type DB, kvGet, kvSet, kvDel, nowIso } from "./db.js";
import type { Config } from "./config.js";
import { notifier } from "./notify.js";
import { E, lamaKata, waktuKira, judulMisi } from "./pesan.js";
import { lastDueInWindow } from "./schedule.js";
import { runTitle, type RunRow } from "./runs/repo.js";

/**
 * Putaran harian di HP (Fase U): kabar energi habis/pulih (D2) dan "Claudia aktif lagi" (H3).
 * Semua kabar memakai teks dari pesan.ts.
 */

/** Waktu (ISO) energi diperkirakan pulih, selama pemilik sudah dikabari "energi habis". */
export const QUOTA_NOTICE_KEY = "harian.energi_habis_sampai";

/**
 * D2: kabari sekali per jendela cooldown. Selama jendela yang sudah dikabarkan belum lewat, kabar berikutnya
 * (run lain yang ikut tertunda, atau perkiraan yang bergeser) tidak dikirim lagi. true = pesan dikirim.
 */
export function noticeQuotaExhausted(db: DB, until: Date, tz: string, now = new Date()): boolean {
  const cur = kvGet(db, QUOTA_NOTICE_KEY);
  if (cur && Date.parse(cur) > now.getTime()) {
    if (until.getTime() > Date.parse(cur)) kvSet(db, QUOTA_NOTICE_KEY, nowIso(until));
    return false;
  }
  kvSet(db, QUOTA_NOTICE_KEY, nowIso(until));
  void notifier.owner(E.habis(waktuKira(until, tz, now)));
  return true;
}

/** D2: satu kabar saat misi pertama setelah energi habis berhasil dikerjakan. true = pesan dikirim. */
export function noticeQuotaResumed(db: DB): boolean {
  if (!kvGet(db, QUOTA_NOTICE_KEY)) return false;
  kvDel(db, QUOTA_NOTICE_KEY);
  void notifier.owner(E.pulih);
  return true;
}

/** Waktu pulih untuk ditampilkan (ringkasan pagi, /status), atau null bila energi tidak sedang habis. */
export function quotaUntil(db: DB, now = new Date()): Date | null {
  const cur = kvGet(db, QUOTA_NOTICE_KEY);
  return cur && Date.parse(cur) > now.getTime() ? new Date(cur) : null;
}

/** Jeda lebih lama dari ini dianggap Mac/daemon mati, bukan restart biasa (pembaruan, crash singkat). */
export const DOWNTIME_MS = 10 * 60_000;

/**
 * H3: teks "Claudia aktif lagi" bila daemon mati lebih dari DOWNTIME_MS, berdasarkan tick scheduler terakhir.
 * Harus dipanggil SEBELUM tick pertama (yang menimpa `scheduler.last_tick`). null = tidak perlu kabar.
 * Nasib jadwal yang terlewat mengikuti aturan scheduler: dikerjakan (catch-up) atau dilewati (`skip_if_missed`
 * atau lebih tua dari `catchUpHours`).
 */
export function downtimeNotice(db: DB, cfg: Config, o: { recovered?: number; now?: Date } = {}): string | null {
  const now = o.now ?? new Date();
  const last = kvGet(db, "scheduler.last_tick");
  if (!last) return null;
  const lastTick = new Date(last);
  const gap = now.getTime() - lastTick.getTime();
  if (!(gap > DOWNTIME_MS)) return null;
  const jobs = db
    .prepare("SELECT id, persona_id, cron, skip_if_missed, last_scheduled_at FROM jobs WHERE kind = 'schedule' AND enabled = 1 AND cron IS NOT NULL ORDER BY persona_id, id")
    .all() as { id: string; persona_id: string; cron: string; skip_if_missed: number; last_scheduled_at: string | null }[];
  const catchUpStart = now.getTime() - cfg.runs.catchUpHours * 3_600_000;
  const dikerjakan: string[] = [];
  const dilewati: string[] = [];
  for (const j of jobs) {
    let due: Date | null = null;
    try {
      due = lastDueInWindow(j.cron, cfg.timezone, lastTick, now);
    } catch {
      continue;
    }
    if (!due || (j.last_scheduled_at && new Date(j.last_scheduled_at) >= due)) continue;
    const late = now.getTime() - due.getTime() > 5 * 60_000;
    const title = judulMisi(j.persona_id, j.id);
    if (late && (j.skip_if_missed || due.getTime() < catchUpStart)) dilewati.push(title);
    else dikerjakan.push(title);
  }
  return E.aktifLagi({
    lama: lamaKata(gap),
    sejak: waktuKira(lastTick, cfg.timezone, now),
    dikerjakan,
    dilewati,
    terputus: o.recovered ?? 0,
  });
}

/** Judul misi untuk chat: judul dari berkas peran bila ada, selain itu judul run yang ramah. */
export function judulRun(db: DB, r: Pick<RunRow, "persona_id" | "job_id" | "phase" | "source" | "parent_run_id" | "prompt">): string {
  if (r.job_id && r.phase !== "approved" && r.source !== "approval") return judulMisi(r.persona_id, r.job_id);
  const t = runTitle(db, r);
  return t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t;
}
