import fs from "node:fs";
import path from "node:path";
import { Cron } from "croner";
import { type DB, kvGet } from "./db.js";
import type { Config } from "./config.js";
import { listPersonaIds, loadPersona, personaDir } from "./persona/store.js";
import type { PersonaSpec } from "./persona/schema.js";
import { describeCron } from "./schedule.js";
import { stationIdsFor, usageSince, type RunRow } from "./runs/repo.js";
import { PAUSE_KEY } from "./runner/execute.js";

/** Setelah kuota Claude habis (`quota.limited_at`), energi dipaksa rendah selama jendela ini. */
export const QUOTA_RECOVERY_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

export type GalaxyJobTrigger = "schedule" | "manual" | "event";

export interface GalaxyJob {
  id: string;
  title: string;
  enabled: boolean;
  trigger: GalaxyJobTrigger;
  cron: string | null;
  label: string;
  nextAt: string | null;
  prevAt: string | null;
  lastStatus: string | null;
  /** Median durasi (ms) dari maks 10 run `succeeded` terakhir job ini; null bila belum ada. */
  medianDurationMs: number | null;
}

export interface GalaxyPersona {
  id: string;
  name: string;
  rolePack: string;
  ok: boolean;
  agents: { id: string; name: string }[];
  jobs: GalaxyJob[];
  stations: { id: string; label: string; session: string }[];
  knowledgeCount: number;
}

export interface Galaxy {
  now: string;
  owner: { name: string };
  energy: { runs24h: number; tokens24h: number; limitedAt: string | null; level: number };
  paused: string | null;
  personas: GalaxyPersona[];
  activeRuns: {
    id: number;
    personaId: string;
    jobId: string | null;
    agent: string | null;
    stationIds: string[];
    startedAt: string | null;
    phase: string;
  }[];
  pendingApprovals: { id: number; personaId: string; action: string; expiresAt: string; createdAt: string }[];
}

/**
 * `loadPersona` (baca YAML + validasi Zod) mendominasi biaya `/api/galaxy`, padahal file jarang berubah.
 * Cache per file, dikunci oleh mtime+ukuran+inode (penulisan atomik mengganti inode); file tetap sumber kebenaran.
 */
const personaCache = new Map<string, { key: string; spec: PersonaSpec }>();

function loadPersonaCached(id: string): PersonaSpec {
  const file = path.join(personaDir(id), "persona.yaml");
  const st = fs.statSync(file);
  const key = `${st.mtimeMs}:${st.size}:${st.ino}`;
  const hit = personaCache.get(file);
  if (hit && hit.key === key) return hit.spec;
  const spec = loadPersona(id);
  personaCache.set(file, { key, spec });
  return spec;
}

function median(xs: number[] | undefined): number | null {
  if (!xs || xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

/**
 * Perkiraan sisa energi 0..1 (dibulatkan 2 desimal).
 * `level = 1 − min(1, tokens24h / budget)`; bila `limitedAt` kurang dari 5 jam lalu, `level ≤ 0.1`.
 */
export function energyLevel(
  tokens24h: number,
  budget: number,
  limitedAt: Date | string | null | undefined,
  now: Date = new Date(),
): number {
  let level = budget > 0 ? 1 - Math.min(1, Math.max(0, tokens24h) / budget) : 0;
  const t = limitedAt ? new Date(limitedAt).getTime() : NaN;
  if (Number.isFinite(t) && now.getTime() - t < QUOTA_RECOVERY_MS) level = Math.min(level, 0.1);
  return Math.round(level * 100) / 100;
}

/**
 * Kemunculan jadwal terakhir pada atau sebelum `now`, dihitung dari ekspresi cron (bukan riwayat run).
 * croner hanya bisa maju, jadi cari mundur dengan jendela yang makin lebar.
 */
export function previousRun(cron: Cron, now: Date): Date | null {
  for (const hours of [1, 24, 24 * 8, 24 * 32, 24 * 400, 24 * 2000]) {
    let cursor = cron.nextRun(new Date(now.getTime() - hours * 3_600_000 - 1000));
    let last: Date | null = null;
    let guard = 0;
    while (cursor && cursor <= now && guard++ < 5_000) {
      last = cursor;
      cursor = cron.nextRun(cursor);
    }
    if (last) return last;
  }
  return null;
}

/** Satu pembacaan seluruh keadaan untuk peta Rasi. Murni baca (tidak mengubah database). */
export function buildGalaxy(db: DB, config: Config, now: Date = new Date()): Galaxy {
  const nowIsoStr = now.toISOString();
  const tz = config.timezone;

  // Data per-persona dibaca sekali lalu dikelompokkan (hindari N+1).
  const cronByJob = new Map<string, string | null>();
  for (const r of db.prepare("SELECT persona_id, id, cron FROM jobs").all() as { persona_id: string; id: string; cron: string | null }[]) {
    cronByJob.set(`${r.persona_id}\u0000${r.id}`, r.cron);
  }

  const lastStatus = new Map<string, string>();
  for (const r of db
    .prepare(
      `SELECT r.persona_id, r.job_id, r.status FROM runs r
       JOIN (SELECT MAX(id) AS id FROM runs WHERE job_id IS NOT NULL GROUP BY persona_id, job_id) m ON m.id = r.id`,
    )
    .all() as { persona_id: string; job_id: string; status: string }[]) {
    lastStatus.set(`${r.persona_id}\u0000${r.job_id}`, r.status);
  }

  const durations = new Map<string, number[]>();
  for (const r of db
    .prepare(
      `SELECT persona_id, job_id, started_at, finished_at FROM (
         SELECT persona_id, job_id, started_at, finished_at,
                ROW_NUMBER() OVER (PARTITION BY persona_id, job_id ORDER BY id DESC) AS rn
         FROM runs WHERE status = 'succeeded' AND job_id IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL
       ) WHERE rn <= 10`,
    )
    .all() as { persona_id: string; job_id: string; started_at: string; finished_at: string }[]) {
    const ms = Date.parse(r.finished_at) - Date.parse(r.started_at);
    if (!Number.isFinite(ms) || ms < 0) continue;
    const key = `${r.persona_id}\u0000${r.job_id}`;
    const list = durations.get(key) ?? [];
    list.push(ms);
    durations.set(key, list);
  }

  const stationsBy = new Map<string, GalaxyPersona["stations"]>();
  for (const r of db
    .prepare("SELECT id, persona_id, label, session_status FROM browser_profiles WHERE persona_id IS NOT NULL ORDER BY id")
    .all() as { id: string; persona_id: string; label: string; session_status: string }[]) {
    const list = stationsBy.get(r.persona_id) ?? [];
    list.push({ id: r.id, label: r.label, session: r.session_status });
    stationsBy.set(r.persona_id, list);
  }

  const knowledgeBy = new Map<string, number>();
  for (const r of db.prepare("SELECT persona_id, COUNT(*) AS n FROM knowledge_fts GROUP BY persona_id").all() as {
    persona_id: string;
    n: number;
  }[]) {
    knowledgeBy.set(r.persona_id, r.n);
  }

  // Hasil per ekspresi cron hanya bergantung pada (cron, tz, now): hitung sekali per ekspresi.
  const windows = new Map<string, { nextAt: string | null; prevAt: string | null }>();
  const windowOf = (expr: string) => {
    let w = windows.get(expr);
    if (!w) {
      const c = new Cron(expr, { timezone: tz, paused: true });
      w = { nextAt: c.nextRun(now)?.toISOString() ?? null, prevAt: previousRun(c, now)?.toISOString() ?? null };
      windows.set(expr, w);
    }
    return w;
  };

  const personas: GalaxyPersona[] = listPersonaIds().map((id) => {
    const stations = stationsBy.get(id) ?? [];
    const knowledgeCount = knowledgeBy.get(id) ?? 0;
    try {
      const p = loadPersonaCached(id);
      const jobs: GalaxyJob[] = p.jobs.map((j) => {
        const key = `${id}\u0000${j.id}`;
        const expr = j.trigger === "event" ? null : cronByJob.get(key) ?? null;
        const trigger: GalaxyJobTrigger = j.trigger === "event" ? "event" : expr ? "schedule" : "manual";
        const { nextAt, prevAt } = expr ? windowOf(expr) : { nextAt: null, prevAt: null };
        return {
          id: j.id,
          title: j.title,
          enabled: j.enabled,
          trigger,
          cron: expr,
          label: trigger === "event" ? "Pemicu: webhook" : expr ? describeCron(expr) : "Manual",
          nextAt,
          prevAt,
          lastStatus: lastStatus.get(key) ?? null,
          medianDurationMs: median(durations.get(key)),
        };
      });
      return {
        id,
        name: p.name,
        rolePack: p.role_pack,
        ok: true,
        agents: p.agents.map((a) => ({ id: a.id, name: a.name })),
        jobs,
        stations,
        knowledgeCount,
      };
    } catch {
      return { id, name: id, rolePack: "?", ok: false, agents: [], jobs: [], stations, knowledgeCount };
    }
  });

  const activeRuns = (
    db
      .prepare(
        `SELECT r.id, r.persona_id, r.job_id, r.started_at, r.phase, j.agent
         FROM runs r LEFT JOIN jobs j ON j.persona_id = r.persona_id AND j.id = r.job_id
         WHERE r.status = 'running' ORDER BY r.id`,
      )
      .all() as (Pick<RunRow, "id" | "persona_id" | "job_id" | "started_at" | "phase"> & { agent: string | null })[]
  ).map((r) => ({
    id: r.id,
    personaId: r.persona_id,
    jobId: r.job_id,
    agent: r.agent ?? null,
    stationIds: stationIdsFor(db, r),
    startedAt: r.started_at,
    phase: r.phase,
  }));

  const pendingApprovals = (
    db.prepare("SELECT id, persona_id, action, expires_at, created_at FROM approvals WHERE status = 'pending' ORDER BY id").all() as {
      id: number;
      persona_id: string;
      action: string;
      expires_at: string;
      created_at: string;
    }[]
  ).map((a) => ({ id: a.id, personaId: a.persona_id, action: a.action, expiresAt: a.expires_at, createdAt: a.created_at }));

  const usage = usageSince(db, new Date(now.getTime() - DAY_MS));
  const tokens24h = usage.tokensIn + usage.tokensOut;
  const limitedAt = kvGet(db, "quota.limited_at") || null;

  return {
    now: nowIsoStr,
    owner: { name: config.owner.name },
    energy: {
      runs24h: usage.runs,
      tokens24h,
      limitedAt,
      level: energyLevel(tokens24h, config.energyBudget24h, limitedAt, now),
    },
    paused: kvGet(db, PAUSE_KEY) || null,
    personas,
    activeRuns,
    pendingApprovals,
  };
}
