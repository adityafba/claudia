import fs from "node:fs";
import path from "node:path";
import Handlebars from "handlebars";
import YAML from "yaml";
import { paths, writeFileAtomic } from "../paths.js";
import { PersonaSpecSchema, formatZodError, jobRunPrompt, stationPageProblem, type PersonaSpec } from "../persona/schema.js";
import { personaDir, personaExists, listPersonaIds, syncPersonaToDb } from "../persona/store.js";
import { gitAvailable, isRepo, pgit } from "../persona/git.js";
import { guardPersona, anchorPersona, inTrustedHistory } from "../persona/guard.js";
import { templatePath, type RolePack } from "./rolepacks.js";
import { enabledPluginsFor } from "../plugins.js";
import { browserServerName, fenceRules } from "../policy.js";
import { playwrightServer } from "../browser.js";
import { toCron } from "../schedule.js";
import { type DB, audit } from "../db.js";
import { enqueueRun } from "../runs/repo.js";
import { getAddonManifest } from "../addons.js";
import { COMPUTER_USE_TOOLS } from "../computer-use.js";
import { ensureMemoryGitignored, renderPersonaMemoryFile } from "../memory.js";
import { ensureOutputsGitignored } from "../outputs.js";

Handlebars.registerHelper("eq", (a: unknown, b: unknown) => a === b);
Handlebars.registerHelper("join", (arr: unknown, sep: unknown) =>
  Array.isArray(arr) ? arr.join(typeof sep === "string" ? sep : ", ") : "",
);

function render(name: string, ctx: unknown): string {
  const src = fs.readFileSync(templatePath(name), "utf8");
  return Handlebars.compile(src, { noEscape: true })(ctx);
}

/** Gabungkan bawaan role pack dengan hasil interview (hasil interview menang). */
export function mergeWithPack(spec: Partial<PersonaSpec> & { id: string; name: string }, pack?: RolePack): PersonaSpec {
  const d = pack?.defaults ?? {};
  const byId = <T extends { id: string }>(a: T[] = [], b: T[] = []) => {
    const m = new Map<string, T>();
    for (const x of a) m.set(x.id, x);
    for (const x of b) m.set(x.id, x);
    return [...m.values()];
  };
  const merged = {
    ...d,
    ...spec,
    role_pack: spec.role_pack ?? pack?.id ?? "umum",
    agents: byId(d.agents, spec.agents),
    skills: byId(d.skills, spec.skills),
    // C2: misi bawaan role pack hanya usulan nonaktif sampai pemilik menyalakannya atau wawancara memilihnya.
    jobs: byId((d.jobs ?? []).map((j) => ({ ...j, enabled: false })), spec.jobs),
    browser_profiles: byId(d.browser_profiles, spec.browser_profiles),
    rules: [...new Set([...(d.rules ?? []), ...(spec.rules ?? [])])],
    policy: {
      computer_use: spec.policy?.computer_use ?? d.policy?.computer_use,
      auto: [...new Set([...(d.policy?.auto ?? []), ...(spec.policy?.auto ?? [])])],
      approval: [...new Set([...(d.policy?.approval ?? []), ...(spec.policy?.approval ?? [])])],
      deny: [...new Set([...(d.policy?.deny ?? []), ...(spec.policy?.deny ?? [])])],
      approval_actions: [...new Set([...(d.policy?.approval_actions ?? []), ...(spec.policy?.approval_actions ?? [])])],
      private_data: [...new Set([...(d.policy?.private_data ?? []), ...(spec.policy?.private_data ?? [])])],
    },
  };
  const parsed = PersonaSpecSchema.safeParse(merged);
  if (!parsed.success) throw new Error(`Spesifikasi persona tidak valid:\n${formatZodError(parsed.error)}`);
  validateReferences(parsed.data);
  return parsed.data;
}

/** Cek silang: job → agent, job/agent → profil browser, jadwal valid. */
export function validateReferences(p: PersonaSpec): void {
  const agents = new Set(p.agents.map((a) => a.id));
  const profiles = new Set(p.browser_profiles.map((b) => b.id));
  const errs: string[] = [];
  if (p.policy.computer_use.enabled && p.policy.computer_use.apps.length === 0)
    errs.push("computer use aktif: isi aplikasi yang boleh dipakai");
  if (new Set(p.policy.computer_use.apps.map((a) => a.toLowerCase())).size !== p.policy.computer_use.apps.length)
    errs.push("aplikasi computer use tidak boleh berulang");
  for (const j of p.jobs) {
    if (j.trigger === "event" && !j.event) errs.push(`job ${j.id}: pemicu event wajib memiliki pengaturan event`);
    if (j.trigger !== "event" && j.event) errs.push(`job ${j.id}: pengaturan event hanya boleh untuk trigger event`);
    if (j.agent && !agents.has(j.agent)) errs.push(`job ${j.id}: agent "${j.agent}" tidak ada`);
    for (const r of j.requires_profiles) if (!profiles.has(r)) errs.push(`job ${j.id}: profil "${r}" tidak ada`);
    // Jelajah sekali izin (ADR-16) selalu terikat stasiun tertentu, tidak pernah "semua stasiun".
    if (j.browse_clicks && !j.requires_profiles.length) errs.push(`job ${j.id}: izin klik menu butuh stasiun; isi requires_profiles`);
    if (j.trigger === "schedule") {
      if (!j.schedule) errs.push(`job ${j.id}: trigger schedule tapi jadwal kosong`);
      else {
        try {
          toCron(j.schedule);
        } catch (e) {
          errs.push(`job ${j.id}: ${(e as Error).message}`);
        }
      }
    }
  }
  for (const a of p.agents) for (const r of a.profiles) if (!profiles.has(r)) errs.push(`agent ${a.id}: profil "${r}" tidak ada`);
  // Peta halaman (ADR-16): alamat hanya boleh di dalam situs stasiunnya, juga bila spec dirakit tanpa lewat Zod.
  for (const b of p.browser_profiles) {
    for (const page of b.pages) {
      const problem = stationPageProblem(b, page.url);
      if (problem) errs.push(`stasiun ${b.id}: halaman "${page.name}": ${problem}`);
    }
    if (new Set(b.pages.map((x) => x.url)).size !== b.pages.length) errs.push(`stasiun ${b.id}: alamat halaman tidak boleh berulang`);
  }
  if (p.first_mission && !p.jobs.some((j) => j.id === p.first_mission)) errs.push(`misi pertama "${p.first_mission}" tidak ada di daftar job`);
  if (errs.length) throw new Error(`Referensi persona tidak konsisten:\n- ${errs.join("\n- ")}`);
}

export interface WriteResult {
  dir: string;
  files: string[];
  committed: boolean;
}

/**
 * Tulis semua file persona dari spesifikasi. Idempoten: menulis ulang file hasil generator,
 * tetapi TIDAK menghapus knowledge atau file buatan pemilik.
 */
export function writePersona(db: DB, spec: PersonaSpec, opts: { message?: string; trustWorkingTree?: boolean } = {}): WriteResult {
  const parsed = PersonaSpecSchema.safeParse(spec);
  if (!parsed.success) throw new Error(`Spesifikasi persona tidak valid:\n${formatZodError(parsed.error)}`);
  spec = parsed.data;
  validateReferences(spec);
  const dir = personaDir(spec.id);
  // Commit di bawah memakai `git add -A`. Tanpa penjaga ini, berkas aturan yang diubah agent di tengah run akan
  // ikut ter-commit dan menjadi versi tepercaya. `trustWorkingTree` hanya untuk `claudia persona terapkan`.
  if (!opts.trustWorkingTree && personaExists(spec.id)) {
    const g = guardPersona(db, spec.id, { when: "write" });
    if (g.error) throw new Error(g.error);
  }
  const files: string[] = [];
  const put = (rel: string, content: string) => {
    writeFileAtomic(path.join(dir, rel), content);
    files.push(rel);
  };

  const ctx = { p: spec, hasProfiles: spec.browser_profiles.length > 0, sharedProfile: path.join(paths().shared, "profile.md") };
  put("persona.yaml", YAML.stringify(spec, { lineWidth: 120 }));
  put("CLAUDE.md", render("CLAUDE.md.hbs", ctx));
  put("rules/aturan.md", render("rules.md.hbs", ctx));
  put("policy.yaml", YAML.stringify(spec.policy));

  // Hapus agent/skill hasil generator lama yang sudah tidak ada di spesifikasi.
  pruneGenerated(path.join(dir, ".claude", "agents"), new Set(spec.agents.map((a) => `${a.id}.md`)));
  for (const a of spec.agents) put(`.claude/agents/${a.id}.md`, render("agent.md.hbs", { a, p: spec }));
  for (const s of spec.skills) put(`.claude/skills/${s.id}/SKILL.md`, render("skill.md.hbs", { s, p: spec }));

  // Skill bawaan add-on aktif disalin ke persona (diperbarui setiap generate).
  pruneGenerated(path.join(dir, ".claude", "skills"), new Set([...spec.skills.map((s) => s.id), ...addonSkillNames(spec)]));
  for (const a of spec.addons) {
    let m;
    try {
      m = getAddonManifest(a);
    } catch {
      continue;
    }
    for (const rel of m.installs.skills) {
      const src = path.join(m.dir, rel.replace(/^\.\//, ""), "SKILL.md");
      if (!fs.existsSync(src)) continue;
      const name = `addon-${a}-${path.basename(rel)}`;
      put(`.claude/skills/${name}/SKILL.md`, fs.readFileSync(src, "utf8") + "\n<!-- claudia-generated: true -->\n");
    }
  }

  const settings = {
    enabledPlugins: enabledPluginsFor(spec.plugins),
    permissions: {
      // Berkas aturan dan data di luar persona ditutup juga di sesi interaktif (ADR-15).
      deny: [
        ...spec.policy.deny,
        ...(!spec.policy.computer_use.enabled ? COMPUTER_USE_TOOLS : []),
        ...fenceRules(spec.id, listPersonaIds()),
      ],
      // Jangan auto-approve desktop: dialog aplikasi per sesi tetap milik pemilik.
      ask: spec.policy.computer_use.enabled ? [...COMPUTER_USE_TOOLS] : [],
    },
    $claudia: {
      generated: true, note: "Dibuat oleh Claudia. Ubah lewat persona.yaml atau web UI.",
      computerUse: { ...spec.policy.computer_use, enable: "Aktifkan computer-use manual lewat /mcp di sesi interaktif." },
    },
  };
  put(".claude/settings.json", JSON.stringify(settings, null, 2) + "\n");

  // .mcp.json untuk sesi interaktif (Orca / terminal). Run headless memakai konfigurasi per-run.
  const mcp: Record<string, unknown> = {};
  for (const b of spec.browser_profiles) mcp[browserServerName(b.id)] = playwrightServer(b);
  put(".mcp.json", JSON.stringify({ mcpServers: mcp }, null, 2) + "\n");

  fs.mkdirSync(path.join(dir, "knowledge"), { recursive: true });
  const idx = path.join(dir, "knowledge", "INDEX.md");
  if (!fs.existsSync(idx)) put("knowledge/INDEX.md", "# Knowledge\n\nDaftar dokumen rujukan persona ini. Diperbarui otomatis saat unggah.\n");
  if (!fs.existsSync(path.join(dir, ".gitignore"))) put(".gitignore", "*.tmp\n.DS_Store\ningatan.md\nhasil/\n");
  // Ingatan disematkan (dimuat CLAUDE.md lewat @ingatan.md). Hasil generator dari database, tidak masuk git.
  ensureMemoryGitignored(dir);
  // Berkas hasil misi adalah data pemilik, bukan aturan: tidak masuk riwayat persona.
  ensureOutputsGitignored(dir);
  writeFileAtomic(path.join(dir, "ingatan.md"), renderPersonaMemoryFile(db, spec.id));

  syncPersonaToDb(db, spec, toCron);
  audit(db, "generator", "persona.write", spec.id, { files: files.length });
  const committed = gitCommit(dir, opts.message ?? `Perbarui persona ${spec.id}`);
  anchorPersona(db, spec.id);
  return { dir, files, committed };
}

function addonSkillNames(spec: PersonaSpec): string[] {
  const out: string[] = [];
  for (const a of spec.addons) {
    try {
      for (const rel of getAddonManifest(a).installs.skills) out.push(`addon-${a}-${path.basename(rel)}`);
    } catch {
      /* add-on hilang */
    }
  }
  return out;
}

function pruneGenerated(dir: string, keep: Set<string>): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (keep.has(name)) continue;
    const full = path.join(dir, name);
    const marker = fs.statSync(full).isDirectory() ? path.join(full, "SKILL.md") : full;
    if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").includes("claudia-generated: true")) {
      fs.rmSync(full, { recursive: true, force: true });
    }
  }
}

export function gitCommit(dir: string, message: string): boolean {
  if (!gitAvailable()) return false;
  if (!isRepo(dir)) pgit(dir, ["init", "-q"]);
  // ingatan.md tidak pernah masuk riwayat (supaya "lupakan" sungguh hilang), juga bila .gitignore lama belum memuatnya.
  // masuk/ (foto dari chat yang belum diputuskan, Fase U) adalah data pemilik, bukan aturan.
  pgit(dir, ["add", "-A", "--", ".", ":(exclude)ingatan.md", ":(exclude)masuk"]);
  if (!pgit(dir, ["status", "--porcelain"]).stdout.trim()) return false;
  return pgit(dir, ["commit", "-q", "--no-verify", "-m", message]).ok;
}

export function gitHistory(dir: string, limit = 20): { hash: string; date: string; message: string }[] {
  if (!gitAvailable() || !isRepo(dir)) return [];
  const r = pgit(dir, ["log", `-${limit}`, "--pretty=format:%h%x09%cI%x09%s"]);
  return r.stdout
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [hash, date, ...m] = l.split("\t");
      return { hash: hash!, date: date!, message: m.join("\t") };
    });
}

/** Kembalikan isi folder ke commit tertentu (membuat commit baru, riwayat tidak dihapus). Pakai restorePersona(). */
export function gitRestore(dir: string, hash: string): void {
  if (!/^[0-9a-f]{4,40}$/.test(hash)) throw new Error("Hash commit tidak valid.");
  const r = pgit(dir, ["checkout", hash, "--", "."]);
  if (!r.ok) throw new Error(`Gagal mengembalikan: ${r.stderr}`);
  gitCommit(dir, `Kembalikan ke ${hash}`);
}

/**
 * Kembalikan persona ke versi lama dari riwayatnya. Hanya commit di riwayat tepercaya yang diterima (commit lepas
 * buatan pihak lain ditolak), dan berkas aturan yang berubah di luar Claudia dibuang dulu supaya tidak ikut ter-commit.
 * Pemanggil melanjutkan dengan loadPersona() + writePersona() untuk menyinkronkan database dan berkas turunan.
 */
export function restorePersona(db: DB, id: string, hash: string): void {
  const g = guardPersona(db, id, { when: "write" });
  if (g.error) throw new Error(g.error);
  if (!g.verified || !inTrustedHistory(db, id, hash)) throw new Error("Versi itu tidak ada di riwayat persona ini.");
  gitRestore(personaDir(id), hash);
  anchorPersona(db, id);
  audit(db, "owner", "persona.restored", id, { commit: hash });
}

/** Antre dry-run untuk setiap job aktif (bukti persona bekerja, tanpa aksi keluar). */
export function enqueueDryRuns(db: DB, spec: PersonaSpec): number[] {
  return spec.jobs
    .filter((j) => j.enabled)
    .map(
      (j) =>
        enqueueRun(db, {
          personaId: spec.id,
          jobId: j.id,
          source: "manual",
          phase: "dry",
          prompt: `[DRY-RUN] ${jobRunPrompt(j)}\n\nIni uji kering: baca dan rangkum apa yang AKAN kamu lakukan, tanpa aksi keluar.`,
          priority: 60,
          maxRetries: 0,
        }).id,
    );
}
