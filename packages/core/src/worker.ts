import { type DB, nowIso, kvGet, kvSet, audit } from "./db.js";
import type { Config } from "./config.js";
import { claimNextRun, transition, getRun, type RunRow } from "./runs/repo.js";
import { executeRun, retryOrFail, PAUSE_KEY, type ExecuteDeps } from "./runner/execute.js";
import { logger } from "./log.js";
import { events } from "./events.js";

function pidAlive(pid: number | null): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pemulihan saat daemon start: run yang tercatat `running` tetapi prosesnya sudah mati
 * ditandai `interrupted` lalu diulang sesuai kebijakan. Proses Claude yatim dihentikan.
 */
export function recoverInterrupted(deps: ExecuteDeps): number {
  const { db } = deps;
  const rows = db.prepare("SELECT * FROM runs WHERE status = 'running'").all() as unknown as RunRow[];
  for (const r of rows) {
    if (pidAlive(r.pid)) {
      try {
        process.kill(r.pid!, "SIGTERM");
      } catch {
        /* sudah mati */
      }
    }
    retryOrFail(deps, r, { pid: null }, "interrupted", "Daemon berhenti saat run berjalan.");
    audit(db, "system", "run.recovered", String(r.id));
  }
  // Run yang terblokir login dicoba lagi saat start (mungkin pemilik sudah login ulang).
  const blocked = db.prepare("SELECT id FROM runs WHERE status = 'blocked'").all() as { id: number }[];
  for (const b of blocked) transition(db, b.id, "queued", { not_before: nowIso() });
  return rows.length;
}

export class Worker {
  private timer?: NodeJS.Timeout;
  private active = new Map<number, AbortController>();
  private stopping = false;

  constructor(private deps: { db: DB; config: () => Config; runClaudeImpl?: ExecuteDeps["runClaudeImpl"]; tickMs?: number }) {}

  start(): void {
    const tick = () => {
      if (this.stopping) return;
      try {
        this.pump();
      } catch (e) {
        logger().error({ err: (e as Error).message }, "worker tick gagal");
      }
      this.timer = setTimeout(tick, this.deps.tickMs ?? 1000);
    };
    tick();
  }

  pausedReason(): string | undefined {
    return kvGet(this.deps.db, PAUSE_KEY) || undefined;
  }

  resume(): void {
    kvSet(this.deps.db, PAUSE_KEY, "");
    audit(this.deps.db, "owner", "worker.resumed");
    events.emit({ type: "worker.resumed", data: {} });
  }

  pause(reason: string): void {
    kvSet(this.deps.db, PAUSE_KEY, reason);
    events.emit({ type: "worker.paused", data: { reason } });
  }

  /** Ambil sebanyak mungkin run siap sampai batas paralel. */
  pump(): number {
    if (this.pausedReason()) return 0;
    const cfg = this.deps.config();
    let started = 0;
    for (;;) {
      const run = claimNextRun(this.deps.db, cfg.concurrency, new Date(), { autoSwitch: cfg.accounts.autoSwitch });
      if (!run) break;
      started++;
      const ac = new AbortController();
      this.active.set(run.id, ac);
      executeRun({ db: this.deps.db, config: cfg, runClaudeImpl: this.deps.runClaudeImpl, signal: ac.signal }, run)
        .catch((e) => {
          logger().error({ run: run.id, err: (e as Error).stack }, "executeRun error tak terduga");
          const cur = getRun(this.deps.db, run.id);
          if (cur?.status === "running") {
            retryOrFail({ db: this.deps.db, config: cfg }, cur, { pid: null }, "interrupted", (e as Error).message);
          }
        })
        .finally(() => this.active.delete(run.id));
    }
    return started;
  }

  activeCount(): number {
    return this.active.size;
  }

  /** Batalkan run yang sedang berjalan atau antre. */
  cancel(runId: number): boolean {
    const ac = this.active.get(runId);
    if (ac) {
      ac.abort();
      return true;
    }
    const r = getRun(this.deps.db, runId);
    if (r && (r.status === "queued" || r.status === "deferred" || r.status === "blocked")) {
      transition(this.deps.db, runId, "canceled", { finished_at: nowIso() });
      return true;
    }
    return false;
  }

  /** Hentikan worker; tunggu run aktif selesai sampai batas waktu, lalu batalkan sisanya. */
  async stop(graceMs = 15_000): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    const deadline = Date.now() + graceMs;
    while (this.active.size > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    for (const ac of this.active.values()) ac.abort();
  }
}
