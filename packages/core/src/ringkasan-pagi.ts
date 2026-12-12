import { type DB, kvGet, kvSet, nowIso } from "./db.js";
import type { Config } from "./config.js";
import type { RunRow } from "./runs/repo.js";
import { usageSince } from "./runs/repo.js";
import { notifier } from "./notify.js";
import { localParts, ringkasanPagi, energiTeks, waktuKira } from "./pesan.js";
import { judulRun, quotaUntil } from "./harian.js";
import { energyLevel } from "./galaxy.js";

/**
 * H2: ringkasan pagi lewat chat (bawaan mati). Isinya 24 jam terakhir: misi selesai, misi gagal, keputusan yang
 * menunggu, dan energi. Sekali sehari; bila Mac mati di jam kirim, masih dikirim sampai 3 jam sesudahnya.
 */

const BRIEF_DAY_KEY = "harian.ringkasan_pagi_hari";
const LATE_LIMIT_MIN = 180;

/** Hari lokal (YYYY-MM-DD) bila ringkasan jatuh tempo sekarang, atau null. */
export function morningBriefDue(cfg: Config, now: Date, lastDay: string | null | undefined): string | null {
  const b = cfg.daily.morningBrief;
  if (!b.enabled) return null;
  const p = localParts(now, cfg.timezone);
  const [h, m] = b.time.split(":").map(Number) as [number, number];
  const diff = p.h * 60 + p.min - (h * 60 + m);
  if (diff < 0 || diff > LATE_LIMIT_MIN) return null;
  return lastDay === p.day ? null : p.day;
}

export function composeMorningBrief(db: DB, cfg: Config, now = new Date()): string {
  const since = nowIso(new Date(now.getTime() - 86_400_000));
  const finished = db
    .prepare(
      "SELECT * FROM runs WHERE finished_at >= ? AND status IN ('succeeded','failed') AND phase != 'dry' ORDER BY finished_at DESC",
    )
    .all(since) as unknown as RunRow[];
  // Terbaru lebih dulu.
  const titles = (status: string) => [...new Set(finished.filter((r) => r.status === status).map((r) => judulRun(db, r)))];
  const menunggu = (db.prepare("SELECT id, action FROM approvals WHERE status = 'pending' ORDER BY id").all() as { id: number; action: string }[]);
  const name = cfg.owner.name.trim();
  return ringkasanPagi({
    sapaan: `Selamat pagi${name ? `, ${name}` : ""}`,
    selesai: titles("succeeded"),
    gagal: titles("failed"),
    menunggu,
    energi: energiSekarang(db, cfg, now),
  });
}

/** Energi dalam kata untuk chat: "penuh", "sisa sekitar 40%", "menipis", atau "habis, pulih sekitar pukul 14.30". */
export function energiSekarang(db: DB, cfg: Config, now = new Date()): string {
  const usage = usageSince(db, new Date(now.getTime() - 86_400_000));
  const until = quotaUntil(db, now);
  const level = energyLevel(usage.tokensIn + usage.tokensOut, cfg.energyBudget24h, kvGet(db, "quota.limited_at") || null, now);
  return energiTeks(level, until ? waktuKira(until, cfg.timezone, now) : null);
}

/** Dipanggil tiap tick scheduler. true = ringkasan dikirim. */
export function morningBriefTick(db: DB, cfg: Config, now = new Date()): boolean {
  const day = morningBriefDue(cfg, now, kvGet(db, BRIEF_DAY_KEY));
  if (!day) return false;
  kvSet(db, BRIEF_DAY_KEY, day);
  void notifier.owner(composeMorningBrief(db, cfg, now));
  return true;
}
