import { type DB, nowIso, tx, afterCommit } from "../db.js";
import { assertTransition, TERMINAL, type RunStatus } from "./state.js";
import { events } from "../events.js";
import type { RunPhase } from "../policy.js";
import { chooseAccountForRun, hasAccounts } from "../accounts.js";

export interface RunRow {
  id: number;
  persona_id: string;
  job_id: string | null;
  source: string;
  prompt: string;
  status: RunStatus;
  phase: RunPhase;
  priority: number;
  attempt: number;
  max_retries: number;
  not_before: string;
  session_id: string | null;
  resume_session_id: string | null;
  parent_run_id: number | null;
  chat_ref: string | null;
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  result_text: string | null;
  error: string | null;
  log_path: string | null;
  /** akun Claude terkelola yang dipakai run (diisi saat diambil worker); null = akun sistem */
  account_id: string | null;
  /**
   * Jelajah sekali izin (ADR-16): JSON id stasiun yang kliknya disetujui pemilik untuk run ini; null = run biasa.
   * Run seperti ini memakai izin sekali pakai, jadi tidak pernah diulang otomatis (lihat `isOneShot`).
   */
  browse_profiles: string | null;
  created_at: string;
  updated_at: string;
}

/** Sumber run uji pertama dengan berkas pemilik (first-mission.ts): tanpa stasiun/browser, tanpa web. */
export const FILE_TRIAL_SOURCE = "file" as const;

export interface EnqueueInput {
  personaId: string;
  prompt: string;
  /** "file" = uji pertama dengan berkas pemilik (first-mission.ts): tanpa stasiun, tanpa web; "customer" = Fase T */
  source: "schedule" | "manual" | "chat" | "web" | "approval" | "system" | "catchup" | "event" | "customer" | "file";
  jobId?: string | null;
  phase?: RunPhase;
  priority?: number;
  maxRetries?: number;
  notBefore?: Date;
  resumeSessionId?: string | null;
  parentRunId?: number | null;
  chatRef?: string | null;
  /** jelajah sekali izin: stasiun yang kliknya sudah disetujui (hanya diisi dari keputusan approval) */
  browseProfiles?: string[] | null;
}

/** Run yang memakai izin sekali pakai (fase approved, atau jelajah yang disetujui): tidak pernah diulang otomatis. */
export function isOneShot(run: Pick<RunRow, "phase" | "browse_profiles">): boolean {
  return run.phase === "approved" || run.browse_profiles != null;
}

/** Stasiun yang kliknya disetujui untuk run ini (kosong untuk run biasa atau isi kolom yang rusak). */
export function browseGrant(run: Pick<RunRow, "browse_profiles">): string[] {
  if (!run.browse_profiles) return [];
  try {
    const ids = JSON.parse(run.browse_profiles) as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function enqueueRun(db: DB, i: EnqueueInput): RunRow {
  const r = db
    .prepare(
      `INSERT INTO runs(persona_id, job_id, source, prompt, status, phase, priority, max_retries, not_before,
         resume_session_id, parent_run_id, chat_ref, browse_profiles)
       VALUES (?,?,?,?,'queued',?,?,?,?,?,?,?,?) RETURNING *`,
    )
    .get(
      i.personaId,
      i.jobId ?? null,
      i.source,
      i.prompt,
      i.phase ?? "normal",
      i.priority ?? 50,
      i.maxRetries ?? 2,
      nowIso(i.notBefore ?? new Date()),
      i.resumeSessionId ?? null,
      i.parentRunId ?? null,
      i.chatRef ?? null,
      i.browseProfiles ? JSON.stringify(i.browseProfiles) : null,
    ) as unknown as RunRow;
  return r;
}

export function getRun(db: DB, id: number): RunRow | undefined {
  return db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
}

/** Judul tampilan saja; prompt dan kebijakan eksekusi tetap utuh. */
export function runTitle(db: DB, run: Pick<RunRow, "phase" | "source" | "parent_run_id" | "prompt">): string {
  if (run.source === "customer") return "Siapkan draf balasan pelanggan";
  if (run.phase === "approved" || run.source === "approval") {
    const actions = run.parent_run_id == null ? [] : db.prepare(
      "SELECT action FROM approvals WHERE run_id = ? AND status IN ('approved','uncertain','executed') ORDER BY id",
    ).all(run.parent_run_id) as { action: string }[];
    const text = actions.map((a) => a.action.replace(/\s+/g, " ").trim()).filter(Boolean).join("; ");
    return `Lanjutan setelah izin${text ? `: ${text}` : ""}`;
  }
  if (run.source === "file") return "Uji pertama dengan berkas";
  return run.prompt.replace(/\s+/g, " ").trim() || "Perintah langsung";
}

/**
 * Pindahkan status run dengan validasi state machine. Perubahan tambahan (kolom lain)
 * ditulis dalam transaksi yang sama.
 */
export function transition(
  db: DB,
  id: number,
  to: RunStatus,
  patch: Partial<Omit<RunRow, "id" | "status">> = {},
): RunRow {
  return tx(db, () => {
    const cur = getRun(db, id);
    if (!cur) throw new Error(`Run #${id} tidak ditemukan.`);
    assertTransition(cur.status, to);
    const cols = Object.keys(patch);
    const sets = ["status = ?", "updated_at = ?", ...cols.map((c) => `${c} = ?`)];
    const vals = [to, nowIso(), ...cols.map((c) => (patch as Record<string, unknown>)[c] ?? null)];
    db.prepare(`UPDATE runs SET ${sets.join(", ")} WHERE id = ?`).run(...(vals as never[]), id);
    const next = getRun(db, id)!;
    emitTransition(db, cur.status, next);
    return next;
  });
}

/** Stasiun (profil login) yang dituju run: profil yang dibutuhkan job-nya. */
export function stationIdsFor(db: DB, run: Pick<RunRow, "persona_id" | "job_id"> & { source?: string }): string[] {
  // Uji pertama dengan berkas tidak pernah memakai stasiun (execute.ts).
  if (!run.job_id || run.source === "file") return [];
  const j = db.prepare("SELECT requires_profiles FROM jobs WHERE persona_id = ? AND id = ?").get(run.persona_id, run.job_id) as
    | { requires_profiles: string }
    | undefined;
  try {
    return j ? (JSON.parse(j.requires_profiles) as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * Event UI untuk perpindahan status (dikirim setelah commit): `run.started` saat masuk running,
 * `run.finished` saat keluar dari running atau mencapai status akhir.
 */
function emitTransition(db: DB, from: RunStatus, run: RunRow): void {
  if (run.status === "running" && from !== "running") {
    const data = { id: run.id, personaId: run.persona_id, jobId: run.job_id, stationIds: stationIdsFor(db, run), source: run.source, phase: run.phase, title: runTitle(db, run) };
    afterCommit(db, () => events.emit({ type: "run.started", data }));
  } else if (from === "running" || TERMINAL.has(run.status)) {
    const data = { id: run.id, status: run.status, personaId: run.persona_id };
    afterCommit(db, () => events.emit({ type: "run.finished", data }));
  }
}

/**
 * Ambil satu run antre secara atomik dan tandai running, sekaligus tetapkan akun Claude-nya (transaksi yang sama).
 * Dengan akun terkelola: maksimal 1 run berjalan per akun, dan run `--resume` hanya memakai akun asalnya; run yang
 * akunnya belum layak dilewati (menunggu). Mengembalikan undefined bila tidak ada yang siap atau batas paralel tercapai.
 */
export function claimNextRun(
  db: DB,
  concurrency: number,
  now = new Date(),
  opts: { autoSwitch?: boolean } = {},
): RunRow | undefined {
  return tx(db, () => {
    const running = (db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'").get() as { n: number }).n;
    if (running >= concurrency) return undefined;
    const candidates = db
      .prepare(
        `SELECT * FROM runs WHERE status = 'queued' AND not_before <= ?
         ORDER BY priority DESC, id ASC LIMIT ?`,
      )
      .all(nowIso(now), hasAccounts(db) ? 50 : 1) as unknown as RunRow[];
    for (const next of candidates) {
      const choice = chooseAccountForRun(db, next, now, opts);
      if ("wait" in choice) {
        if (choice.notBefore) db.prepare("UPDATE runs SET not_before = ? WHERE id = ?").run(choice.notBefore, next.id);
        continue;
      }
      db.prepare(
        "UPDATE runs SET status = 'running', started_at = ?, updated_at = ?, attempt = attempt + 1, account_id = ? WHERE id = ?",
      ).run(nowIso(now), nowIso(now), choice.accountId, next.id);
      const claimed = getRun(db, next.id)!;
      emitTransition(db, "queued", claimed);
      return claimed;
    }
    return undefined;
  });
}

export function listRuns(
  db: DB,
  opts: { personaId?: string; status?: string; since?: string; until?: string; limit?: number; offset?: number } = {},
): RunRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.personaId) {
    where.push("persona_id = ?");
    args.push(opts.personaId);
  }
  if (opts.status) {
    where.push("status = ?");
    args.push(opts.status);
  }
  // Rentang waktu (untuk penggeser waktu Rasi): berdasarkan waktu run dibuat.
  if (opts.since) {
    where.push("created_at >= ?");
    args.push(opts.since);
  }
  if (opts.until) {
    where.push("created_at <= ?");
    args.push(opts.until);
  }
  const sql = `SELECT * FROM runs ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY id DESC LIMIT ? OFFSET ?`;
  args.push(opts.limit ?? 50, opts.offset ?? 0);
  return db.prepare(sql).all(...(args as never[])) as unknown as RunRow[];
}

export function countByStatus(db: DB): Record<string, number> {
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM runs GROUP BY status").all() as { status: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

/** Pemakaian token 24 jam terakhir (untuk perkiraan kuota). */
export function usageSince(db: DB, since: Date): { runs: number; tokensIn: number; tokensOut: number } {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS runs, COALESCE(SUM(tokens_in),0) AS ti, COALESCE(SUM(tokens_out),0) AS tout
       FROM runs WHERE started_at >= ?`,
    )
    .get(nowIso(since)) as { runs: number; ti: number; tout: number };
  return { runs: r.runs, tokensIn: r.ti, tokensOut: r.tout };
}
