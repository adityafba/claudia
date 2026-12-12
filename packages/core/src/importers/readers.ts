import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { redactSecrets } from "./redact.js";
import { LIMITS, type ImportAgent, type ImportBundle, type ImportJob, type ImportOptions, type ImportSource } from "./types.js";

/**
 * Pembaca aplikasi sumber. Aturan keras:
 * - hanya membaca berkas yang namanya kita kenal (SOUL.md, USER.md, jobs.json, agents/*.md, ...);
 * - tidak pernah membaca .env, auth, database, sesi, riwayat chat, atau log;
 * - tidak pernah menulis ke folder sumber;
 * - setiap teks disunting (redactSecrets) dan dibatasi ukurannya sebelum keluar.
 */

export function importHome(opts: ImportOptions = {}): string {
  return opts.home ?? (process.env.CLAUDIA_IMPORT_HOME?.trim() || os.homedir());
}

/** Baca berkas teks kecil; null bila tidak ada, bukan berkas biasa, atau terlalu besar. */
function readText(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > LIMITS.maxFileBytes) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Potong teks ke batas byte UTF-8 tanpa memecah karakter. */
export function capBytes(text: string, max: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= max) return { text, truncated: false };
  return { text: buf.subarray(0, max).toString("utf8").replace(/�+$/, ""), truncated: true };
}

/** Sunting dulu, baru potong: potongan tidak boleh menyisakan separuh rahasia. */
function clean(text: string, max: number, label: string, notes: string[]): string {
  const r = capBytes(redactSecrets(text).trim(), max);
  if (r.truncated) notes.push(`${label} dipotong menjadi ${Math.round(max / 1024)} KB.`);
  return r.text;
}

export function parseFrontmatter(src: string): { data: Record<string, unknown>; body: string } {
  const m = src.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { data: {}, body: src };
  let data: Record<string, unknown> = {};
  try {
    const parsed = YAML.parse(m[1]!);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    /* frontmatter rusak: anggap kosong */
  }
  return { data, body: src.slice(m[0].length) };
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Kumpulkan folder skill (berisi SKILL.md), satu tingkat kategori didukung. */
function collectSkills(dir: string, depth = 1): { name: string; path: string }[] {
  if (!isDir(dir)) return [];
  const out: { name: string; path: string }[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (!isDir(full)) continue;
    if (fs.existsSync(path.join(full, "SKILL.md"))) {
      let real = full;
      try {
        real = fs.realpathSync(full);
      } catch {
        /* tautan putus */
      }
      out.push({ name, path: real });
    } else if (depth > 0) out.push(...collectSkills(full, depth - 1));
  }
  return out;
}

function finish(b: ImportBundle): ImportBundle {
  if (b.jobs.length > LIMITS.maxJobs) {
    b.notes.push(`Hanya ${LIMITS.maxJobs} dari ${b.jobs.length} jadwal yang dibaca.`);
    b.jobs = b.jobs.slice(0, LIMITS.maxJobs);
  }
  if (b.agents.length > LIMITS.maxAgents) {
    b.notes.push(`Hanya ${LIMITS.maxAgents} dari ${b.agents.length} agent yang dibaca.`);
    b.agents = b.agents.slice(0, LIMITS.maxAgents);
  }
  // Lapisan kedua: sunting ulang semua teks yang keluar (idempoten).
  const r = (s: string) => redactSecrets(s);
  return {
    ...b,
    displayName: r(b.displayName),
    soul: b.soul ? r(b.soul) : undefined,
    userProfile: b.userProfile ? r(b.userProfile) : undefined,
    agents: b.agents.map((a) => ({ id: r(a.id), name: r(a.name), description: r(a.description), instructions: r(a.instructions) })),
    jobs: b.jobs.map((j) => ({ id: r(j.id), title: r(j.title), schedule: j.schedule ? r(j.schedule) : undefined, prompt: r(j.prompt) })),
    skills: b.skills.map((s) => ({ name: r(s.name), path: s.path })),
    notes: b.notes.map(r),
  };
}

function joinSections(parts: [string, string | null][]): string | undefined {
  const present = parts.filter((p): p is [string, string] => !!p[1]?.trim());
  if (!present.length) return undefined;
  if (present.length === 1) return present[0]![1];
  return present.map(([h, t]) => `## ${h}\n\n${t.trim()}`).join("\n\n");
}

/* ---------------- Hermes Agent (~/.hermes) ---------------- */

/** Jadwal Hermes: string atau {kind: cron|interval|once, expr|minutes|run_at}. */
function hermesSchedule(s: unknown): string | undefined {
  if (typeof s === "string") return s;
  if (!s || typeof s !== "object") return undefined;
  const o = s as Record<string, unknown>;
  if (o.kind === "cron" && typeof o.expr === "string") return o.expr;
  if (o.kind === "interval" && typeof o.minutes === "number") return `every ${o.minutes}m`;
  if (o.kind === "once" && o.run_at) return `once ${str(o.run_at)}`;
  return str(o.display) || undefined;
}

export function readHermes(opts: ImportOptions = {}): ImportBundle {
  const root = path.join(importHome(opts), ".hermes");
  const notes: string[] = [];
  const b: ImportBundle = { source: "hermes", displayName: "Hermes Agent", root, agents: [], jobs: [], skills: [], notes };
  if (!isDir(root)) return b;

  // config.yaml besar dan bisa memuat kunci penyedia: hanya ambil kunci non-rahasia yang kita perlukan.
  let personalities = "";
  const cfgText = readText(path.join(root, "config.yaml"));
  if (cfgText) {
    try {
      const cfg = YAML.parse(cfgText) as Record<string, unknown> | null;
      const model = (cfg?.model as Record<string, unknown> | undefined)?.default;
      if (typeof model === "string" && model) notes.push(`Model di Hermes: ${model}. Tidak dipindahkan; Claudia memakai Claude.`);
      const pers = (cfg?.agent as Record<string, unknown> | undefined)?.personalities;
      if (pers && typeof pers === "object") {
        personalities = Object.entries(pers as Record<string, unknown>)
          .map(([name, v]) => {
            const text = typeof v === "string" ? v : str((v as Record<string, unknown>)?.system_prompt ?? (v as Record<string, unknown>)?.prompt);
            return text ? `### ${name}\n\n${text}` : "";
          })
          .filter(Boolean)
          .join("\n\n");
      }
    } catch {
      notes.push("config.yaml tidak bisa dibaca; dilewati.");
    }
  }
  const soul = joinSections([
    ["SOUL.md", readText(path.join(root, "SOUL.md"))],
    ["Kepribadian", personalities || null],
  ]);
  if (soul) b.soul = clean(soul, LIMITS.soulBytes, "SOUL.md", notes);

  const profile = joinSections([
    ["Tentang pemilik (USER.md)", readText(path.join(root, "memories", "USER.md"))],
    ["Catatan memori (MEMORY.md)", readText(path.join(root, "memories", "MEMORY.md"))],
  ]);
  if (profile) b.userProfile = clean(profile, LIMITS.profileBytes, "Memori pemilik", notes);

  const jobsText = readText(path.join(root, "cron", "jobs.json"));
  if (jobsText) {
    try {
      const data = JSON.parse(jobsText.replace(/^﻿/, "")) as unknown;
      const list = Array.isArray(data) ? data : ((data as { jobs?: unknown[] })?.jobs ?? []);
      for (const raw of list as Record<string, unknown>[]) {
        if (!raw || typeof raw !== "object") continue;
        const title = str(raw.name) || str(raw.id) || "Jadwal Hermes";
        if (raw.no_agent || (raw.script && !raw.prompt)) {
          notes.push(`Jadwal "${redactSecrets(title)}" menjalankan skrip, bukan agent; tidak diimpor.`);
          continue;
        }
        b.jobs.push({
          id: str(raw.id) || title,
          title,
          schedule: hermesSchedule(raw.schedule) ?? (str(raw.schedule_display) || undefined),
          prompt: clean(str(raw.prompt), LIMITS.jobPromptBytes, `Perintah jadwal "${title}"`, notes),
        });
      }
    } catch {
      notes.push("cron/jobs.json tidak bisa dibaca; jadwal dilewati.");
    }
  }

  b.skills = collectSkills(path.join(root, "skills"));
  if (fs.existsSync(path.join(root, "kanban.db"))) notes.push("Papan kanban (kanban.db) tidak diimpor.");
  if (isDir(path.join(root, "profiles"))) notes.push("Profil Hermes lain (profiles/) tidak diimpor; hanya profil utama.");
  notes.push("Riwayat chat, sesi, log, .env, dan berkas login tidak dibaca.");
  return finish(b);
}

/* ---------------- OpenClaw (~/.openclaw) ---------------- */

function openclawSchedule(s: unknown): string | undefined {
  if (typeof s === "string") return s;
  if (!s || typeof s !== "object") return undefined;
  const o = s as Record<string, unknown>;
  if (o.kind === "cron" && typeof o.expr === "string") return o.expr;
  if (o.kind === "every" && typeof o.everyMs === "number") return `every ${Math.max(1, Math.round(o.everyMs / 60000))}m`;
  if (o.kind === "at" && o.at) return `once ${str(o.at)}`;
  return undefined;
}

function identityName(text: string | null): string | undefined {
  const m = text?.match(/^\s*[-*]?\s*\**name\**\s*[:：]\s*\**\s*(.+?)\s*\**\s*$/im);
  return m?.[1]?.trim() || undefined;
}

/** HEARTBEAT.md yang hanya berisi komentar/judul dianggap kosong (OpenClaw melewatinya). */
function meaningful(text: string | null): string | null {
  if (!text) return null;
  const body = text.replace(/<!--[\s\S]*?-->/g, "").split("\n").filter((l) => l.trim() && !/^\s*#/.test(l));
  return body.length ? text : null;
}

function readWorkspace(dir: string): { soul?: string; identity?: string } {
  const soul = joinSections([
    ["SOUL.md", readText(path.join(dir, "SOUL.md"))],
    ["AGENTS.md", readText(path.join(dir, "AGENTS.md"))],
  ]);
  return { soul, identity: identityName(readText(path.join(dir, "IDENTITY.md"))) };
}

export function readOpenClaw(opts: ImportOptions = {}): ImportBundle {
  const root = path.join(importHome(opts), ".openclaw");
  const notes: string[] = [];
  const b: ImportBundle = { source: "openclaw", displayName: "OpenClaw", root, agents: [], jobs: [], skills: [], notes };
  if (!isDir(root)) return b;
  const ws = path.join(root, "workspace");

  const main = readWorkspace(ws);
  if (main.identity) b.displayName = `OpenClaw (${main.identity})`;
  if (main.soul) b.soul = clean(main.soul, LIMITS.soulBytes, "SOUL.md", notes);
  const profile = joinSections([
    ["Tentang pemilik (USER.md)", readText(path.join(ws, "USER.md"))],
    ["Catatan memori (MEMORY.md)", readText(path.join(ws, "MEMORY.md"))],
  ]);
  if (profile) b.userProfile = clean(profile, LIMITS.profileBytes, "Memori pemilik", notes);

  // Agent tambahan OpenClaw punya workspace sendiri: ~/.openclaw/workspace-<id>
  for (const name of fs.readdirSync(root).sort()) {
    const m = name.match(/^workspace-(.+)$/);
    if (!m || !isDir(path.join(root, name))) continue;
    const w = readWorkspace(path.join(root, name));
    if (!w.soul) continue;
    const label = w.identity ?? m[1]!;
    b.agents.push({
      id: m[1]!,
      name: label,
      description: `Agent OpenClaw "${label}"`,
      instructions: clean(w.soul, LIMITS.agentBytes, `Agent ${label}`, notes),
    });
  }

  const heartbeat = meaningful(readText(path.join(ws, "HEARTBEAT.md")));
  if (heartbeat) {
    b.jobs.push({
      id: "heartbeat",
      title: "Pemeriksaan berkala (HEARTBEAT)",
      schedule: "every 30m",
      prompt: clean(heartbeat, LIMITS.jobPromptBytes, "HEARTBEAT.md", notes),
    });
  }
  const jobsText = readText(path.join(root, "cron", "jobs.json"));
  if (jobsText) {
    try {
      const data = JSON.parse(jobsText) as unknown;
      const list = Array.isArray(data) ? data : ((data as { jobs?: unknown[] })?.jobs ?? []);
      for (const raw of list as Record<string, unknown>[]) {
        if (!raw || typeof raw !== "object") continue;
        const title = str(raw.name) || str(raw.jobId) || str(raw.id) || "Jadwal OpenClaw";
        const payload = (raw.payload ?? {}) as Record<string, unknown>;
        const prompt = str(payload.message) || str(payload.text) || str(raw.message) || str(raw.prompt);
        b.jobs.push({
          id: str(raw.jobId) || str(raw.id) || title,
          title,
          schedule: openclawSchedule(raw.schedule),
          prompt: clean(prompt, LIMITS.jobPromptBytes, `Perintah jadwal "${title}"`, notes),
        });
      }
    } catch {
      notes.push("cron/jobs.json tidak bisa dibaca; jadwal dilewati.");
    }
  }

  b.skills = [...collectSkills(path.join(ws, "skills"), 0), ...collectSkills(path.join(root, "skills"), 0)];
  notes.push("openclaw.json (bisa memuat kunci), sesi, log harian memory/, dan kredensial tidak dibaca.");
  return finish(b);
}

/* ---------------- Agent Claude Code (~/.claude/agents) ---------------- */

export function readClaudeAgents(opts: ImportOptions = {}): ImportBundle {
  const root = path.join(importHome(opts), ".claude", "agents");
  const notes: string[] = [];
  const b: ImportBundle = { source: "claude-agents", displayName: "Agent Claude Code", root, agents: [], jobs: [], skills: [], notes };
  if (!isDir(root)) return b;
  const files: string[] = [];
  for (const name of fs.readdirSync(root).sort()) {
    const full = path.join(root, name);
    if (name.endsWith(".md")) files.push(full);
    else if (isDir(full) && !name.startsWith(".")) {
      for (const sub of fs.readdirSync(full).sort()) if (sub.endsWith(".md")) files.push(path.join(full, sub));
    }
  }
  let droppedTools = 0;
  for (const file of files) {
    const src = readText(file);
    if (src === null) continue;
    const { data, body } = parseFrontmatter(src);
    const base = path.basename(file, ".md");
    const name = str(data.name) || base;
    if (data.tools !== undefined || data.model !== undefined) droppedTools++;
    const agent: ImportAgent = {
      id: name,
      name,
      description: clean(str(data.description) || `Agent ${name}`, 2048, `Deskripsi ${name}`, notes),
      instructions: clean(body, LIMITS.agentBytes, `Agent ${name}`, notes),
    };
    if (!agent.instructions) {
      notes.push(`Agent ${name} tidak berisi instruksi; dilewati.`);
      continue;
    }
    b.agents.push(agent);
  }
  if (droppedTools) notes.push(`Daftar tool dan model dari ${droppedTools} agent tidak dipakai; izin tool diatur oleh aturan persona Claudia.`);
  return finish(b);
}

export const READERS: Record<ImportSource, (opts?: ImportOptions) => ImportBundle> = {
  hermes: readHermes,
  openclaw: readOpenClaw,
  "claude-agents": readClaudeAgents,
};

export type { ImportJob };
