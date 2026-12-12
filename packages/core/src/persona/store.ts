import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { paths, assertId } from "../paths.js";
import { PersonaSpecSchema, formatZodError, type PersonaSpec } from "./schema.js";
import type { DB } from "../db.js";

export function personaDir(id: string): string {
  return path.join(paths().personas, assertId(id, "persona"));
}

export function personaExists(id: string): boolean {
  return fs.existsSync(path.join(personaDir(id), "persona.yaml"));
}

export function loadPersona(id: string): PersonaSpec {
  const file = path.join(personaDir(id), "persona.yaml");
  if (!fs.existsSync(file)) throw new Error(`Persona "${id}" tidak ditemukan.`);
  const raw = YAML.parse(fs.readFileSync(file, "utf8"));
  const parsed = PersonaSpecSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`persona.yaml "${id}" tidak valid:\n${formatZodError(parsed.error)}`);
  }
  if (parsed.data.id !== id) throw new Error(`id di persona.yaml (${parsed.data.id}) tidak sama dengan nama folder (${id}).`);
  return parsed.data;
}

export function listPersonaIds(): string[] {
  const dir = paths().personas;
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, "persona.yaml")))
    .map((d) => d.name)
    .sort();
}

/**
 * Sinkronkan file persona ke database: tabel personas, jobs, browser_profiles.
 * File adalah sumber kebenaran; database hanya cerminan untuk penjadwalan dan log.
 */
export function syncPersonaToDb(db: DB, spec: PersonaSpec, cronOf: (schedule: string) => string): void {
  const dir = personaDir(spec.id);
  db.prepare(
    `INSERT INTO personas(id, name, path, active) VALUES (?,?,?,1)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, path = excluded.path`,
  ).run(spec.id, spec.name, dir);

  const existing = new Set(
    (db.prepare("SELECT id FROM jobs WHERE persona_id = ?").all(spec.id) as { id: string }[]).map((r) => r.id),
  );
  const seen = new Set<string>();
  for (const j of spec.jobs) {
    seen.add(j.id);
    const isScheduled = j.trigger === "schedule" && !!j.schedule;
    const cron = isScheduled ? cronOf(j.schedule!) : null;
    const prompt = j.agent ? `Gunakan agent "${j.agent}". ${j.prompt}` : j.prompt;
    db.prepare(
      `INSERT INTO jobs(id, persona_id, kind, cron, schedule_text, agent, prompt, approval_mode, timeout_sec, retryable,
         skip_if_missed, respect_working_hours, priority, requires_profiles, enabled)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(persona_id, id) DO UPDATE SET kind=excluded.kind, cron=excluded.cron, schedule_text=excluded.schedule_text,
         agent=excluded.agent, prompt=excluded.prompt, approval_mode=excluded.approval_mode, timeout_sec=excluded.timeout_sec,
         retryable=excluded.retryable, skip_if_missed=excluded.skip_if_missed, respect_working_hours=excluded.respect_working_hours,
         priority=excluded.priority, requires_profiles=excluded.requires_profiles, enabled=excluded.enabled`,
    ).run(
      j.id,
      spec.id,
      isScheduled ? "schedule" : j.trigger === "event" ? "event" : "manual",
      cron,
      j.schedule ?? null,
      j.agent ?? null,
      prompt,
      j.approval,
      j.timeout_sec ?? null,
      j.retryable ? 1 : 0,
      j.skip_if_missed ? 1 : 0,
      j.respect_working_hours ? 1 : 0,
      j.priority,
      JSON.stringify(j.requires_profiles),
      j.enabled ? 1 : 0,
    );
  }
  for (const old of existing) {
    if (!seen.has(old)) db.prepare("DELETE FROM jobs WHERE persona_id = ? AND id = ?").run(spec.id, old);
  }

  for (const p of spec.browser_profiles) {
    db.prepare(
      `INSERT INTO browser_profiles(id, persona_id, label, login_url, check_url, logged_out_pattern, sensitive)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET persona_id=excluded.persona_id, label=excluded.label, login_url=excluded.login_url,
         check_url=excluded.check_url, logged_out_pattern=excluded.logged_out_pattern, sensitive=excluded.sensitive`,
    ).run(p.id, spec.id, p.label, p.login_url, p.check_url ?? null, p.logged_out_pattern ?? null, p.sensitive ? 1 : 0);
  }
}
