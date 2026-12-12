import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  initHome, paths, loadPersona, PersonaSpecSchema, validateReferences, detectSources, readSource, planImport, previewImport,
  applyImport, redactSecrets, mapSchedule, styleLines, slugId, PersonaExistsError, summarizePlan, REDACTED, type DB,
} from "../src/index.js";

// Rahasia palsu: tidak boleh muncul di rencana, berkas persona, knowledge, maupun audit.
const FAKE = {
  ant: "sk-ant-api03-FAKEfakeFAKEfake1234567890abcdefXYZ",
  openai: "sk-proj-FAKEopenaiKEY0987654321zyxwvu",
  envLine: "OPENAI_API_KEY=sk-test-ENVfake1234567890",
  pemBody: "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCFAKEPEMBODY",
  dotenv: "DOTENV_SHOULD_NEVER_BE_READ_42",
  bearer: "Bearer abcDEF123456ghiJKL789",
};
const PEM = `-----BEGIN PRIVATE KEY-----\n${FAKE.pemBody}\nQUJDREVGR0hJSktMTU5PUA==\n-----END PRIVATE KEY-----`;
const SECRET_NEEDLES = [FAKE.ant, FAKE.openai, "sk-test-ENVfake1234567890", FAKE.pemBody, FAKE.dotenv, "abcDEF123456ghiJKL789", "BEGIN PRIVATE KEY"];

let db: DB;
let home: string;

function write(rel: string, content: string) {
  const f = path.join(home, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

function listFiles(dir: string, skipGit = true): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipGit && e.name === ".git") continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(f, skipGit));
    else out.push(f);
  }
  return out;
}

function snapshot(dir: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const f of listFiles(dir, false)) m.set(f, `${fs.lstatSync(f).mtimeMs}:${fs.lstatSync(f).size}`);
  return m;
}

function expectNoSecrets(text: string) {
  for (const s of SECRET_NEEDLES) expect(text, `bocor: ${s}`).not.toContain(s);
}

beforeAll(() => {
  ({ db } = initHome());
  home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-import-home-"));

  // --- Hermes ---
  write(".hermes/SOUL.md", `You are Hermes Agent, built by Nous Research. Be direct: match the length of your reply to the weight of the ask. No filler. Use key ${FAKE.ant} only when needed. When unsure, say so plainly.\n`);
  write(".hermes/config.yaml", `model:\n  default: "ag/gemini-test"\nproviders:\n  anthropic:\n    api_key: ${FAKE.ant}\nagent:\n  personalities:\n    teliti: "Selalu cek ulang angka sebelum melapor."\n`);
  write(".hermes/.env", `${FAKE.envLine}\nX=${FAKE.dotenv}\n`);
  write(".hermes/auth.json", `{"token":"${FAKE.dotenv}"}`);
  write(".hermes/memories/USER.md", `Pemilik bernama Andi, dosen informatika.\nKunci SSH lama:\n${PEM}\n`);
  write(".hermes/memories/MEMORY.md", `Laporan dikirim tiap Jumat.\n${FAKE.envLine}\n`);
  write(".hermes/cron/jobs.json", JSON.stringify({
    jobs: [
      { id: "abc123", name: "Ringkasan pagi", prompt: `Ringkas email masuk. ${FAKE.bearer}`, schedule: { kind: "cron", expr: "0 7 * * 1-5", display: "0 7 * * 1-5" }, enabled: true },
      { id: "def456", name: "Cek server", prompt: "Cek status server", schedule: { kind: "interval", minutes: 30 }, enabled: true },
      { id: "ghi789", name: "Sekali saja", prompt: "Ingatkan rapat", schedule: { kind: "once", run_at: "2026-12-20T09:00:00+07:00" } },
      { id: "scr", name: "Skrip backup", script: "backup.sh", no_agent: true },
    ],
  }));
  write(".hermes/sessions/s1.json", `{"msg":"${FAKE.dotenv}"}`);
  write(".hermes/state.db", FAKE.dotenv);
  write(".hermes/skills/devops/sdlc-review/SKILL.md", "---\nname: sdlc-review\n---\nReview.\n");
  write(".claude/skills/hyperframes/SKILL.md", "---\nname: hyperframes\n---\nVideo.\n");
  fs.symlinkSync(path.join(home, ".claude/skills/hyperframes"), path.join(home, ".hermes/skills/hyperframes"));

  // --- OpenClaw ---
  write(".openclaw/openclaw.json", `{ gateway: { auth: { token: "${FAKE.dotenv}" } } }`);
  write(".openclaw/workspace/SOUL.md", "# Soul\n\n- Hangat tapi ringkas.\n- Tanya dulu sebelum aksi besar.\n");
  write(".openclaw/workspace/AGENTS.md", "# Operating\n\n1. Baca memori harian sebelum mulai.\n");
  write(".openclaw/workspace/IDENTITY.md", "- **Name:** Kai\n- **Emoji:** 🦞\n");
  write(".openclaw/workspace/USER.md", `- Nama: Budi\n- Token lama: ${FAKE.openai}\n`);
  write(".openclaw/workspace/HEARTBEAT.md", "# Heartbeat\n\n- Cek kalender 2 jam ke depan.\n");
  write(".openclaw/workspace-riset/SOUL.md", "Kamu peneliti. Kutip sumber.\n");
  write(".openclaw/workspace-riset/IDENTITY.md", "Name: Riset\n");
  write(".openclaw/workspace/skills/cuaca/SKILL.md", "---\nname: cuaca\n---\n");
  write(".openclaw/cron/jobs.json", JSON.stringify({
    version: 1,
    jobs: [
      { jobId: "j1", name: "Brief pagi", schedule: { kind: "cron", expr: "30 6 * * *", tz: "Asia/Jakarta" }, payload: { kind: "agentTurn", message: "Buat brief pagi." }, enabled: true },
      { jobId: "j2", name: "Tiap 2 jam", schedule: { kind: "every", everyMs: 7_200_000 }, payload: { kind: "systemEvent", text: "Cek inbox." } },
      { jobId: "j3", name: "Kosong", schedule: { kind: "at", at: "2026-12-31T23:00:00Z" }, payload: { kind: "agentTurn", message: "" } },
    ],
  }));
  write(".openclaw/agents/main/sessions/x.jsonl", FAKE.dotenv);

  // --- Agent Claude Code ---
  write(".claude/agents/code-reviewer.md", `---\nname: code-reviewer\ndescription: Reviews diffs for bugs.\ntools: Read, Grep, Bash\nmodel: opus\n---\n\nYou review code.\n${FAKE.envLine}\nAuthorization: ${FAKE.bearer}\n`);
  write(".claude/agents/desain.md", "---\nname: Desain UI!\ndescription: |\n  Merancang layar.\n  Baris kedua.\n---\nRancang layar yang sederhana.\n");
  write(".claude/agents/kosong.md", "---\nname: kosong\n---\n");
});

afterAll(() => db.close());

describe("redactSecrets", () => {
  it("menyunting kunci, KEY=nilai, PEM, bearer, dan kredensial URL; email tetap", () => {
    const text = [
      `kunci ${FAKE.ant}`, FAKE.envLine, "  export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123", "api_key: abc", PEM,
      `curl -H "Authorization: ${FAKE.bearer}"`, "postgres://user:hunter2@db.local/x", "AKIAABCDEFGHIJKLMNOP", "hubungi andi@kampus.ac.id",
      "max 300 kata, jangan bertele-tele",
    ].join("\n");
    const out = redactSecrets(text);
    for (const s of [FAKE.ant, "sk-test-ENVfake", "ghp_abc", FAKE.pemBody, "abcDEF123456", "hunter2", "AKIAABCDEFGHIJKLMNOP"]) expect(out).not.toContain(s);
    expect(out).toContain("OPENAI_API_KEY=" + REDACTED);
    expect(out).toContain("andi@kampus.ac.id");
    expect(out).toContain("max 300 kata, jangan bertele-tele");
    expect(redactSecrets(out)).toBe(out);
  });
  it("styleLines membuang judul dan kalimat identitas; mapSchedule memetakan jadwal", () => {
    const s = styleLines("# Judul\nYou are Bot X. Be brief and to the point at all times, with no filler words whatsoever in replies to the owner. Say when unsure and never guess at missing data or invent numbers that you do not have. Keep it short.", 10);
    expect(s.identity).toEqual(["You are Bot X."]);
    expect(s.lines.some((l) => l.startsWith("Be brief"))).toBe(true);
    expect(s.lines.join(" ")).not.toContain("Judul");
    expect(mapSchedule("0 7 * * 1-5")).toEqual({ schedule: "0 7 * * 1-5", trigger: "schedule" });
    expect(mapSchedule("every 30m")).toEqual({ schedule: "setiap 30 menit", trigger: "schedule" });
    expect(mapSchedule("every 120m")).toEqual({ schedule: "setiap 2 jam", trigger: "schedule" });
    expect(mapSchedule("every 1440m").trigger).toBe("manual");
    expect(mapSchedule("once 2026-01-01").trigger).toBe("manual");
    expect(mapSchedule("every monday 9am").trigger).toBe("manual");
    expect(slugId("Desain UI!")).toBe("desain-ui");
    expect(slugId("!!!", "agent")).toBe("agent");
  });
});

describe("impor persona", () => {
  it("detectSources menghitung isi tiap sumber tanpa membaca berkas rahasia", () => {
    const src = Object.fromEntries(detectSources({ home }).map((s) => [s.source, s]));
    expect(src.hermes!.found).toBe(true);
    expect(src.hermes!.counts).toEqual({ soul: true, profile: true, agents: 0, jobs: 3, skills: 2 });
    expect(src.openclaw!.displayName).toBe("OpenClaw (Kai)");
    expect(src.openclaw!.counts).toMatchObject({ soul: true, profile: true, agents: 1, jobs: 4, skills: 1 });
    expect(src["claude-agents"]!.counts.agents).toBe(2);
    const empty = detectSources({ home: fs.mkdtempSync(path.join(os.tmpdir(), "claudia-empty-")) });
    expect(empty.every((s) => !s.found)).toBe(true);
    for (const s of ["hermes", "openclaw", "claude-agents"] as const) expectNoSecrets(JSON.stringify(readSource(s, { home })));
  });

  it("pratinjau Hermes: aturan gaya, job mati, rahasia tersunting, tidak menulis apa pun", () => {
    const before = snapshot(home);
    const personasBefore = fs.readdirSync(paths().personas);
    const plan = previewImport("hermes", { personaId: "hermes", personaName: "Hermes" }, { home });
    expect(PersonaSpecSchema.parse(plan.spec).id).toBe("hermes");
    validateReferences(plan.spec);
    expect(plan.spec.role_pack).toBe("umum");
    expect(plan.spec.rules.some((r) => r.startsWith("Gaya kerja: Be direct"))).toBe(true);
    expect(plan.spec.rules.join("\n")).not.toContain("You are Hermes");
    expect(plan.spec.rules.some((r) => r.includes("Andi"))).toBe(true);
    expect(plan.skipped.some((s) => s.item.startsWith("Kalimat identitas"))).toBe(true);
    expect(plan.spec.jobs.map((j) => [j.title, j.trigger, j.schedule ?? null, j.enabled])).toEqual([
      ["Ringkasan pagi", "schedule", "0 7 * * 1-5", false],
      ["Cek server", "schedule", "setiap 30 menit", false],
      ["Sekali saja", "manual", null, false],
    ]);
    expect(plan.notes.join("\n")).toMatch(/skrip/);
    expect(plan.skipped.some((s) => s.item.includes("hyperframes") && s.reason.includes("~/.claude/skills"))).toBe(true);
    expect(plan.skipped.some((s) => s.item.includes("sdlc-review"))).toBe(true);
    expect(plan.archive?.text).toContain("Selalu cek ulang angka");
    expectNoSecrets(JSON.stringify(plan));
    expectNoSecrets(JSON.stringify(summarizePlan(plan)));
    expect(fs.readdirSync(paths().personas)).toEqual(personasBefore);
    expect(snapshot(home)).toEqual(before);
  });

  it("terapkan: persona + commit git, tanpa rahasia di berkas, knowledge, maupun audit", () => {
    const before = snapshot(home);
    const plan = previewImport("hermes", { personaId: "hermes", personaName: "Hermes" }, { home });
    const res = applyImport(db, plan);
    expect(res.committed).toBe(true);
    const p = loadPersona("hermes");
    expect(p.jobs.every((j) => !j.enabled)).toBe(true);
    const dir = path.join(paths().personas, "hermes");
    const log = spawnSync("git", ["-C", dir, "log", "--pretty=%s"], { encoding: "utf8" }).stdout.trim().split("\n");
    expect(log).toEqual(["Impor persona dari Hermes Agent"]);
    expect(fs.readFileSync(path.join(dir, "knowledge", "impor-hermes.md"), "utf8")).toContain("Be direct");
    for (const f of listFiles(dir)) expectNoSecrets(fs.readFileSync(f, "utf8"));
    const show = spawnSync("git", ["-C", dir, "show", "--stat", "-p", "HEAD"], { encoding: "utf8" }).stdout;
    expectNoSecrets(show);
    expectNoSecrets(JSON.stringify(db.prepare("SELECT * FROM audit_log").all()));
    expectNoSecrets(JSON.stringify(db.prepare("SELECT * FROM knowledge_fts").all()));
    const jobs = db.prepare("SELECT id, enabled FROM jobs WHERE persona_id = 'hermes'").all() as { enabled: number }[];
    expect(jobs.length).toBe(3);
    expect(jobs.every((j) => j.enabled === 0)).toBe(true);
    expect(snapshot(home)).toEqual(before);
  });

  it("menolak id yang sudah ada; timpa menjadi commit baru yang bisa dikembalikan", () => {
    const plan = previewImport("openclaw", { personaId: "hermes", personaName: "Kai" }, { home });
    expect(() => applyImport(db, plan)).toThrow(PersonaExistsError);
    expect(loadPersona("hermes").name).toBe("Hermes");
    const res = applyImport(db, plan, { overwrite: true });
    expect(res.overwritten).toBe(true);
    expect(loadPersona("hermes").name).toBe("Kai");
    const log = spawnSync("git", ["-C", res.dir, "log", "--pretty=%s"], { encoding: "utf8" }).stdout.trim().split("\n");
    expect(log).toEqual(["Impor persona dari OpenClaw (Kai)", "Impor persona dari Hermes Agent"]);
  });

  it("OpenClaw: agent workspace lain, HEARTBEAT jadi job mati, payload kosong dilewati", () => {
    const plan = previewImport("openclaw", { personaId: "kai", personaName: "Kai" }, { home });
    expect(plan.spec.agents.map((a) => [a.id, a.name])).toEqual([["riset", "Riset"]]);
    expect(plan.spec.jobs.map((j) => [j.id, j.trigger, j.schedule ?? null])).toEqual([
      ["heartbeat", "schedule", "setiap 30 menit"],
      ["j1", "schedule", "30 6 * * *"],
      ["j2", "schedule", "setiap 2 jam"],
    ]);
    expect(plan.spec.jobs.every((j) => !j.enabled)).toBe(true);
    expect(plan.skipped.some((s) => s.item.includes("Kosong"))).toBe(true);
    expect(plan.spec.rules).toContain("Gaya kerja: Hangat tapi ringkas.");
    expect(plan.spec.rules).toContain("Tentang pemilik: Nama: Budi");
    expectNoSecrets(JSON.stringify(plan));
  });

  it("Agent Claude Code: id di-slug, tool dibuang, agent kosong dilewati, persona valid", () => {
    const plan = previewImport("claude-agents", { personaId: "desain", personaName: "Desain" }, { home });
    expect(plan.spec.agents.map((a) => a.id)).toEqual(["code-reviewer", "desain-ui"]);
    expect(plan.spec.agents[1]!.description).toBe("Merancang layar. Baris kedua.");
    expect(plan.spec.agents[0]!.instructions).toContain("You review code.");
    expect(JSON.stringify(plan.spec)).not.toMatch(/Grep, Bash|"opus"/);
    expect(plan.notes.join("\n")).toMatch(/tool dan model dari 1 agent/);
    expect(plan.notes.join("\n")).toMatch(/kosong tidak berisi instruksi/);
    expectNoSecrets(JSON.stringify(plan));
    applyImport(db, plan);
    const files = fs.readdirSync(path.join(paths().personas, "desain", ".claude", "agents")).sort();
    expect(files).toEqual(["code-reviewer.md", "desain-ui.md"]);
    for (const f of listFiles(path.join(paths().personas, "desain"))) expectNoSecrets(fs.readFileSync(f, "utf8"));
  });

  it("membatasi ukuran SOUL dan jumlah jadwal; masukan tidak valid ditolak", () => {
    const big = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-big-"));
    fs.mkdirSync(path.join(big, ".hermes", "cron"), { recursive: true });
    fs.writeFileSync(path.join(big, ".hermes", "SOUL.md"), "Kalimat gaya yang cukup panjang.\n".repeat(2000));
    fs.writeFileSync(path.join(big, ".hermes", "cron", "jobs.json"), JSON.stringify({ jobs: Array.from({ length: 40 }, (_, i) => ({ id: `j${i}`, name: `Job ${i}`, prompt: "x", schedule: "0 8 * * *" })) }));
    const b = readSource("hermes", { home: big });
    expect(Buffer.byteLength(b.soul!)).toBeLessThanOrEqual(20 * 1024);
    expect(b.jobs.length).toBe(30);
    expect(b.notes.join("\n")).toMatch(/dipotong/);
    expect(() => planImport(b, { personaId: "Bukan Id", personaName: "X" })).toThrow(/tidak valid/);
    expect(() => planImport(b, { personaId: "ok", personaName: " " })).toThrow(/wajib/);
    expect(() => planImport(b, { personaId: "ok", personaName: "X", rolePack: "tidak-ada" })).toThrow(/tidak ditemukan/);
  });
});
