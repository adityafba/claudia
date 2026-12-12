import { Cron } from "croner";
import { type DB, nowIso, kvGet, kvSet } from "./db.js";
import type { Config } from "./config.js";
import { enqueueRun } from "./runs/repo.js";
import { lastDueInWindow, isWithinWorkingHours, nextWorkingStart } from "./schedule.js";
import { expireApprovals, remindApprovals } from "./approvals.js";
import { morningBriefTick } from "./ringkasan-pagi.js";
import { loadPersona } from "./persona/store.js";
import { logger } from "./log.js";

interface JobRow {
  id: string;
  persona_id: string;
  cron: string;
  prompt: string;
  priority: number;
  retryable: number;
  skip_if_missed: number;
  respect_working_hours: number;
  last_scheduled_at: string | null;
  enabled: number;
}

/**
 * Scheduler berbasis "tick": setiap 20 detik memeriksa job yang jatuh tempo sejak
 * pemeriksaan terakhir. Karena memakai jendela waktu (bukan timer per job), jadwal
 * yang terlewat saat Mac mati otomatis tertangkap sebagai catch-up.
 */
export class Scheduler {
  private timer?: NodeJS.Timeout;
  constructor(private deps: { db: DB; config: () => Config; tickMs?: number; /** pemeriksaan pembaruan harian (update.ts) */ updateTick?: (now: Date) => Promise<void> | void }) {}

  start(): void {
    const loop = () => {
      try {
        this.tick();
      } catch (e) {
        logger().error({ err: (e as Error).message }, "scheduler tick gagal");
      }
      this.timer = setTimeout(loop, this.deps.tickMs ?? 20_000);
    };
    loop();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  tick(now = new Date()): number {
    const { db } = this.deps;
    const cfg = this.deps.config();
    expireApprovals(db, now);
    // Fase U: pengingat sebelum keputusan hangus (D3) dan ringkasan pagi (H2). Kegagalannya tidak menghentikan jadwal.
    try {
      remindApprovals(db, cfg.daily.reminderHours, now);
      morningBriefTick(db, cfg, now);
    } catch (e) {
      logger().warn({ err: (e as Error).message }, "putaran harian dilewati");
    }

    const lastTickIso = kvGet(db, "scheduler.last_tick");
    const catchUpMs = cfg.runs.catchUpHours * 3_600_000;
    const firstEver = !lastTickIso;
    const lastTick = lastTickIso ? new Date(lastTickIso) : new Date(now.getTime() - 60_000);
    const isCatchUp = now.getTime() - lastTick.getTime() > 5 * 60_000;
    const windowStart = new Date(Math.max(lastTick.getTime(), now.getTime() - catchUpMs));

    const jobs = db
      .prepare("SELECT * FROM jobs WHERE kind = 'schedule' AND enabled = 1 AND cron IS NOT NULL")
      .all() as unknown as JobRow[];
    let enq = 0;
    for (const j of jobs) {
      try {
        const due = lastDueInWindow(j.cron, cfg.timezone, windowStart, now);
        if (!due) continue;
        if (j.last_scheduled_at && new Date(j.last_scheduled_at) >= due) continue; // sudah diantre
        if (firstEver) {
          db.prepare("UPDATE jobs SET last_scheduled_at = ? WHERE persona_id = ? AND id = ?").run(nowIso(due), j.persona_id, j.id);
          continue;
        }
        if (isCatchUp && j.skip_if_missed && now.getTime() - due.getTime() > 5 * 60_000) {
          db.prepare("UPDATE jobs SET last_scheduled_at = ? WHERE persona_id = ? AND id = ?").run(nowIso(due), j.persona_id, j.id);
          continue;
        }
        let notBefore = now;
        if (j.respect_working_hours) {
          try {
            const wh = loadPersona(j.persona_id).working_hours;
            if (!isWithinWorkingHours(now, wh, cfg.timezone)) notBefore = nextWorkingStart(now, wh, cfg.timezone);
          } catch {
            /* persona rusak: biarkan executor yang melaporkan */
          }
        }
        const late = now.getTime() - due.getTime() > 5 * 60_000;
        enqueueRun(db, {
          personaId: j.persona_id,
          jobId: j.id,
          source: late ? "catchup" : "schedule",
          prompt: j.prompt,
          priority: j.priority,
          maxRetries: j.retryable ? cfg.runs.maxRetries : 0,
          notBefore,
        });
        db.prepare("UPDATE jobs SET last_scheduled_at = ? WHERE persona_id = ? AND id = ?").run(nowIso(due), j.persona_id, j.id);
        enq++;
      } catch (e) {
        logger().warn({ job: j.id, err: (e as Error).message }, "job dilewati");
      }
    }
    kvSet(db, "scheduler.last_tick", nowIso(now));
    if (this.deps.updateTick) {
      void Promise.resolve()
        .then(() => this.deps.updateTick!(now))
        .catch((e: Error) => logger().warn({ err: e.message }, "updateTick gagal"));
    }
    return enq;
  }

  /** Jadwal berikutnya untuk setiap job (dipakai UI). */
  upcoming(limit = 20): { personaId: string; jobId: string; at: string }[] {
    const cfg = this.deps.config();
    const jobs = this.deps.db
      .prepare("SELECT id, persona_id, cron FROM jobs WHERE kind = 'schedule' AND enabled = 1 AND cron IS NOT NULL")
      .all() as { id: string; persona_id: string; cron: string }[];
    return jobs
      .map((j) => ({ personaId: j.persona_id, jobId: j.id, next: new Cron(j.cron, { timezone: cfg.timezone, paused: true }).nextRun() }))
      .filter((x) => x.next)
      .sort((a, b) => a.next!.getTime() - b.next!.getTime())
      .slice(0, limit)
      .map((x) => ({ personaId: x.personaId, jobId: x.jobId, at: x.next!.toISOString() }));
  }
}
