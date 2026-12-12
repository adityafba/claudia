import path from "node:path";
import { assertId } from "../paths.js";
import { type DB, audit } from "../db.js";
import { PersonaSpecSchema, formatZodError, type PersonaSpec, type AgentSpec, type JobSpec } from "../persona/schema.js";
import { personaExists } from "../persona/store.js";
import { getRolePack } from "../gen/rolepacks.js";
import { mergeWithPack, validateReferences, writePersona } from "../gen/generate.js";
import { addKnowledge } from "../knowledge.js";
import { toCron } from "../schedule.js";
import { READERS } from "./readers.js";
import { redactSecrets } from "./redact.js";
import { IMPORT_SOURCES, type ImportBundle, type ImportOptions, type ImportSource, type SourceInfo } from "./types.js";

export * from "./types.js";
export { redactSecrets, hasSecrets, REDACTED } from "./redact.js";
export { readHermes, readOpenClaw, readClaudeAgents, parseFrontmatter, capBytes, importHome } from "./readers.js";

export function isImportSource(s: string): s is ImportSource {
  return (IMPORT_SOURCES as readonly string[]).includes(s);
}

export function readSource(source: ImportSource, opts: ImportOptions = {}): ImportBundle {
  return READERS[source](opts);
}

/** Sumber mana yang ada di mesin ini, beserta jumlah isinya. Hanya membaca, tidak menulis. */
export function detectSources(opts: ImportOptions = {}): SourceInfo[] {
  return IMPORT_SOURCES.map((source) => {
    const b = readSource(source, opts);
    const counts = { soul: !!b.soul, profile: !!b.userProfile, agents: b.agents.length, jobs: b.jobs.length, skills: b.skills.length };
    const found = counts.soul || counts.profile || counts.agents > 0 || counts.jobs > 0 || counts.skills > 0;
    return { source, displayName: b.displayName, root: b.root, found, counts };
  });
}

/* ---------------- rencana impor ---------------- */

export interface PlanInput {
  personaId: string;
  personaName: string;
  rolePack?: string;
}

export interface ImportPlan {
  source: ImportSource;
  displayName: string;
  spec: PersonaSpec;
  /** hal yang perlu diperhatikan pemilik setelah impor */
  warnings: string[];
  /** apa yang tidak ikut diimpor dan alasannya */
  skipped: { item: string; reason: string }[];
  /** catatan pembaca sumber (informasi) */
  notes: string[];
  /** teks lengkap (sudah disunting) yang disimpan ke knowledge persona */
  archive?: { file: string; text: string };
}

export function slugId(raw: string, fallback = "item"): string {
  const s = raw
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "");
  return s || fallback;
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base.slice(0, 56)}-${i}`;
  used.add(id);
  return id;
}

const IDENTITY_RE = /^(you are|you're|kamu adalah|anda adalah|i am|i'm|saya adalah)\b/i;

/**
 * Ringkas teks gaya (SOUL/AGENTS) menjadi butir aturan secara deterministik, tanpa LLM:
 * buang judul, blok kode, dan kalimat identitas aplikasi lama; pecah per kalimat.
 */
export function styleLines(text: string, max: number): { lines: string[]; identity: string[]; more: number } {
  const cleaned = text.replace(/```[\s\S]*?```/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const out: string[] = [];
  const identity: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^[-*_=]{3,}$/.test(line) || /^\|/.test(line)) continue;
    const item = line.replace(/^(?:[-*+]|\d+[.)])\s+/, "").replace(/\*\*|__/g, "").replace(/^\[[ x]\]\s*/i, "");
    const parts = item.split(/(?<=[.!?])\s+(?=["'(\p{Lu}])/u);
    for (const p of parts) {
      let s = p.trim();
      if (s.length < 3) continue;
      if (IDENTITY_RE.test(s)) {
        identity.push(s);
        continue;
      }
      if (s.length > 300) s = `${s.slice(0, 297).trimEnd()}…`;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
  }
  return { lines: out.slice(0, max), identity, more: Math.max(0, out.length - max) };
}

/** Petakan jadwal sumber ke jadwal Claudia. Yang tidak bisa dipetakan menjadi job manual. */
export function mapSchedule(raw: string | undefined): { schedule?: string; trigger: "schedule" | "manual"; note?: string } {
  const s = raw?.trim();
  if (!s) return { trigger: "manual" };
  if (/^once\b/i.test(s)) return { trigger: "manual", note: `jadwal sekali jalan (${s.replace(/^once\s*/i, "")}) tidak dipindahkan` };
  const every = s.match(/^every\s+(\d+)\s*m$/i);
  if (every) {
    const n = Number(every[1]);
    if (n >= 1 && n < 60) return { schedule: `setiap ${n} menit`, trigger: "schedule" };
    if (n % 60 === 0 && n / 60 >= 1 && n / 60 < 24) return { schedule: n === 60 ? "setiap jam" : `setiap ${n / 60} jam`, trigger: "schedule" };
    return { trigger: "manual", note: `interval ${n} menit tidak punya jam tetap; atur jadwalnya sendiri` };
  }
  try {
    toCron(s);
    return { schedule: s, trigger: "schedule" };
  } catch {
    return { trigger: "manual", note: `jadwal asli "${s}" tidak dikenali; atur jadwalnya sendiri` };
  }
}

/** Satu baris ringkas untuk deskripsi agent. */
function oneLine(s: string, max = 300): string {
  const l = s.replace(/\s+/g, " ").trim();
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
}

/**
 * Susun draf persona dari bundle impor, digabung dengan role pack. Tidak menulis apa pun.
 * Semua job hasil impor dibuat MATI: pemilik menyalakannya sendiri setelah memeriksa.
 */
export function planImport(bundle: ImportBundle, input: PlanInput): ImportPlan {
  const personaId = assertId(input.personaId.trim(), "id persona");
  const personaName = input.personaName.trim();
  if (!personaName) throw new Error("Nama persona wajib diisi.");
  const pack = getRolePack(input.rolePack?.trim() || "umum");
  const warnings: string[] = [];
  const skipped: ImportPlan["skipped"] = [];
  const rules: string[] = [];
  const r = redactSecrets;

  if (bundle.soul) {
    const st = styleLines(bundle.soul, 20);
    for (const l of st.lines) rules.push(`Gaya kerja: ${l}`);
    if (st.identity.length) skipped.push({ item: `Kalimat identitas aplikasi lama (${st.identity.length})`, reason: `Persona ini bernama ${personaName}, bukan ${bundle.displayName}.` });
    if (st.more) warnings.push(`${st.more} butir gaya lain tidak dijadikan aturan; teks lengkapnya disimpan di Arsip persona.`);
  }
  if (bundle.userProfile) {
    const st = styleLines(bundle.userProfile, 10);
    for (const l of st.lines) rules.push(`Tentang pemilik: ${l}`);
    if (st.more) warnings.push(`${st.more} catatan pemilik lain disimpan di Arsip persona, tidak dijadikan aturan.`);
  }

  const agentIds = new Set<string>();
  const agents: AgentSpec[] = bundle.agents.map((a) => ({
    id: uniqueId(slugId(a.id || a.name, "agent"), agentIds),
    name: r(a.name || a.id),
    description: r(oneLine(a.description || a.name)),
    instructions: r(a.instructions),
    profiles: [],
  }));

  const jobIds = new Set<string>();
  const jobs: JobSpec[] = [];
  for (const j of bundle.jobs) {
    if (!j.prompt.trim()) {
      skipped.push({ item: `Jadwal "${j.title}"`, reason: "Tidak berisi perintah untuk agent." });
      continue;
    }
    const m = mapSchedule(j.schedule);
    if (m.note) warnings.push(`Jadwal "${j.title}": ${m.note}. Dibuat sebagai pekerjaan manual.`);
    jobs.push({
      id: uniqueId(slugId(j.id || j.title, "jadwal"), jobIds),
      title: r(oneLine(j.title, 120)),
      schedule: m.schedule,
      trigger: m.trigger,
      prompt: r(j.prompt),
      approval: "policy",
      retryable: true,
      skip_if_missed: false,
      respect_working_hours: true,
      priority: 50,
      requires_profiles: [],
      enabled: false,
    });
  }

  if (bundle.skills.length) {
    const marker = `${path.sep}.claude${path.sep}skills${path.sep}`;
    const global = bundle.skills.filter((s) => s.path.includes(marker));
    const other = bundle.skills.filter((s) => !s.path.includes(marker));
    if (global.length) skipped.push({ item: `Skill Claude Code (${global.length}): ${global.slice(0, 12).map((s) => s.name).join(", ")}${global.length > 12 ? ", …" : ""}`, reason: "Sudah berlaku untuk semua persona lewat ~/.claude/skills; tidak perlu disalin." });
    if (other.length) skipped.push({ item: `Skill ${bundle.displayName} (${other.length}): ${other.slice(0, 12).map((s) => s.name).join(", ")}${other.length > 12 ? ", …" : ""}`, reason: "Format skill aplikasi lain tidak disalin otomatis. Salin yang dibutuhkan ke ~/.claude/skills bila cocok." });
  }

  let spec = mergeWithPack(
    {
      id: personaId,
      name: personaName,
      role_pack: pack.id,
      summary: `Persona hasil impor dari ${bundle.displayName}.`,
      agents,
      jobs,
      rules,
    },
    pack,
  );
  const packJobsOn = spec.jobs.filter((j) => j.enabled).length;
  if (packJobsOn) warnings.push(`${packJobsOn} pekerjaan bawaan kelas "${pack.name}" juga dibuat mati.`);
  spec = { ...spec, jobs: spec.jobs.map((j) => ({ ...j, enabled: false })) };
  const parsed = PersonaSpecSchema.safeParse(spec);
  if (!parsed.success) throw new Error(`Draf persona tidak valid:\n${formatZodError(parsed.error)}`);
  validateReferences(parsed.data);
  if (jobs.length) warnings.push(`${jobs.length} jadwal diimpor dalam keadaan mati. Periksa lalu nyalakan di Otomasi.`);
  if (!bundle.soul && !bundle.userProfile && !agents.length && !jobs.length) warnings.push(`Tidak ada isi yang bisa diimpor dari ${bundle.displayName}; persona dibuat dari kelas "${pack.name}" saja.`);

  let archive: ImportPlan["archive"];
  if (bundle.soul || bundle.userProfile) {
    const parts = [`# Impor dari ${bundle.displayName}`, "", "Teks asli (rahasia sudah disunting). Dipakai sebagai rujukan gaya kerja persona ini."];
    if (bundle.soul) parts.push("", "## Gaya dan instruksi", "", bundle.soul);
    if (bundle.userProfile) parts.push("", "## Tentang pemilik", "", bundle.userProfile);
    archive = { file: `impor-${bundle.source}.md`, text: r(parts.join("\n") + "\n") };
  }

  return { source: bundle.source, displayName: bundle.displayName, spec: parsed.data, warnings, skipped, notes: bundle.notes, archive };
}

/* ---------------- terapkan ---------------- */

export class PersonaExistsError extends Error {
  constructor(id: string) {
    super(`Persona "${id}" sudah ada. Pilih id lain, atau timpa (versi lama tetap bisa dikembalikan dari Riwayat).`);
  }
}

export interface ApplyResult {
  personaId: string;
  dir: string;
  committed: boolean;
  overwritten: boolean;
}

/**
 * Tulis persona hasil impor lewat writePersona() (validasi + commit git).
 * Menolak id yang sudah ada kecuali overwrite; penimpaan menjadi commit baru sehingga bisa dikembalikan.
 */
export function applyImport(db: DB, plan: ImportPlan, opts: { overwrite?: boolean } = {}): ApplyResult {
  const parsed = PersonaSpecSchema.safeParse(plan.spec);
  if (!parsed.success) throw new Error(`Draf persona tidak valid:\n${formatZodError(parsed.error)}`);
  const spec = parsed.data;
  validateReferences(spec);
  const existed = personaExists(spec.id);
  if (existed && !opts.overwrite) throw new PersonaExistsError(spec.id);
  if (plan.archive) {
    const file = path.basename(plan.archive.file);
    addKnowledge(db, spec.id, file, Buffer.from(redactSecrets(plan.archive.text), "utf8"), `Teks asli dari ${plan.displayName}`);
  }
  const res = writePersona(db, spec, { message: `Impor persona dari ${plan.displayName}` });
  audit(db, "owner", "persona.import", spec.id, { source: plan.source, agents: spec.agents.length, jobs: spec.jobs.length, overwrite: existed });
  return { personaId: spec.id, dir: res.dir, committed: res.committed, overwritten: existed };
}

/** Baca sumber lalu susun rencana (pratinjau). Tidak menulis apa pun. */
export function previewImport(source: ImportSource, input: PlanInput, opts: ImportOptions = {}): ImportPlan {
  return planImport(readSource(source, opts), input);
}

/** Ringkasan rencana untuk ditampilkan (tanpa teks instruksi panjang). */
export function summarizePlan(plan: ImportPlan) {
  return {
    source: plan.source,
    displayName: plan.displayName,
    persona: { id: plan.spec.id, name: plan.spec.name, rolePack: plan.spec.role_pack, summary: plan.spec.summary },
    rules: plan.spec.rules,
    agents: plan.spec.agents.map((a) => ({ id: a.id, name: a.name, description: a.description, chars: a.instructions.length })),
    jobs: plan.spec.jobs.map((j) => ({ id: j.id, title: j.title, schedule: j.schedule ?? null, trigger: j.trigger, enabled: j.enabled })),
    archive: plan.archive ? { file: plan.archive.file, bytes: Buffer.byteLength(plan.archive.text) } : null,
    warnings: plan.warnings,
    skipped: plan.skipped,
    notes: plan.notes,
  };
}
