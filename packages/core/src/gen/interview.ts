import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths, assertId, writeFileAtomic } from "../paths.js";
import { type DB, nowIso, audit } from "../db.js";
import type { Config } from "../config.js";
import { getRolePack, type RolePack } from "./rolepacks.js";
import { runClaude, type ClaudeInvocation, type ClaudeResult } from "../runner/claude.js";
import { mergeWithPack, writePersona, enqueueDryRuns } from "./generate.js";
import type { PersonaSpec } from "../persona/schema.js";
import { seedFromInterview } from "../memory.js";

export interface InterviewRow {
  id: string;
  persona_id: string;
  role_pack: string;
  stage: number;
  session_id: string | null;
  status: "active" | "paused" | "generating" | "done" | "failed";
  summaries_json: string;
  created_at: string;
  updated_at: string;
}

export interface InterviewDeps {
  db: DB;
  config: Config;
  runClaudeImpl?: (inv: ClaudeInvocation) => Promise<ClaudeResult>;
}

const STAGE_DONE_RE = /\[\[BABAK_SELESAI:(\d+)\]\]/;
const SUMMARY_RE = /<ringkasan>([\s\S]*?)<\/ringkasan>/;

export function interviewDir(id: string): string {
  return path.join(paths().interviews, id);
}

function interviewerPrompt(pack: RolePack, personaId: string, personaName: string): string {
  const stages = pack.stages
    .map((s) => `### Babak ${s.n}: ${s.title}\nTujuan: ${s.goal}\nPertanyaan panduan:\n${s.questions.map((q) => `- ${q}`).join("\n")}`)
    .join("\n\n");
  return `# Peran kamu: pewawancara Claudia

Kamu mewawancarai pemilik untuk membuat persona "${personaName}" (id: ${personaId}) berbasis role pack "${pack.name}".
Tujuan akhirnya: memahami pekerjaan nyata pemilik agar Claudia bisa mengotomasi hal yang benar, dengan batas yang aman.

## Cara mewawancarai
- Bahasa Indonesia yang hangat, sederhana, tanpa istilah teknis (jangan sebut MCP, subagent, cron).
- Satu atau dua pertanyaan per giliran. Minta cerita konkret ("ceritakan Senin lalu"), bukan daftar abstrak.
- Gali angka: jumlah kelas/pelanggan, jam per minggu, frekuensi.
- Tandai kata kerja berisiko (submit, kirim, publikasi, hapus, bayar) sebagai kandidat approval.
- Semua nama sistem (SIAKAD, marketplace, dsb.) hanya contoh; tanyakan sistem yang benar-benar dipakai pemilik.
- Jangan pernah meminta password. Untuk sistem berlogin cukup tanyakan nama sistem dan alamat halaman login-nya.
- Jika pemilik ingin berhenti, ringkas posisi terakhir; wawancara bisa dilanjutkan nanti.

## Penanda wajib
Saat satu babak cukup informasinya, tutup babak itu dengan:
<ringkasan>
(ringkasan poin-poin babak ini, padat, yang akan dipakai membuat persona)
</ringkasan>
[[BABAK_SELESAI:N]]
lalu langsung buka babak berikutnya. Setelah babak terakhir, ucapkan bahwa wawancara selesai dan pemilik bisa menekan tombol "Buat persona".

## Babak
${stages}
`;
}

export function startInterview(db: DB, input: { personaId: string; personaName: string; rolePack: string }): InterviewRow {
  assertId(input.personaId, "persona");
  const pack = getRolePack(input.rolePack);
  const id = `iv-${input.personaId}-${crypto.randomBytes(3).toString("hex")}`;
  const dir = interviewDir(id);
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, "CLAUDE.md"), interviewerPrompt(pack, input.personaId, input.personaName));
  writeFileAtomic(path.join(dir, "meta.json"), JSON.stringify({ ...input, created: nowIso() }, null, 2));
  db.prepare("INSERT INTO interviews(id, persona_id, role_pack) VALUES (?,?,?)").run(id, input.personaId, pack.id);
  audit(db, "owner", "interview.start", id);
  return getInterview(db, id)!;
}

export function getInterview(db: DB, id: string): InterviewRow | undefined {
  return db.prepare("SELECT * FROM interviews WHERE id = ?").get(id) as InterviewRow | undefined;
}

export function listInterviews(db: DB): InterviewRow[] {
  return db.prepare("SELECT * FROM interviews ORDER BY updated_at DESC").all() as unknown as InterviewRow[];
}

export function interviewMessages(db: DB, id: string): { role: string; content: string; stage: number; created_at: string }[] {
  return db
    .prepare("SELECT role, content, stage, created_at FROM interview_messages WHERE interview_id = ? ORDER BY id")
    .all(id) as { role: string; content: string; stage: number; created_at: string }[];
}

/** Hapus penanda internal sebelum teks ditampilkan ke pemilik. */
export function cleanForDisplay(text: string): string {
  return text.replace(STAGE_DONE_RE, "").replace(SUMMARY_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Kirim pesan pemilik ke pewawancara dan simpan jawabannya. */
export async function interviewTurn(deps: InterviewDeps, id: string, userText: string): Promise<{ reply: string; stage: number; finished: boolean }> {
  const { db, config } = deps;
  const iv = getInterview(db, id);
  if (!iv) throw new Error(`Interview ${id} tidak ditemukan.`);
  if (iv.status === "done") throw new Error("Interview ini sudah selesai.");
  const pack = getRolePack(iv.role_pack);
  const lastStage = Math.max(...pack.stages.map((s) => s.n));
  const text = userText.trim() || "Mulai.";
  db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "user", text, iv.stage);

  const impl = deps.runClaudeImpl ?? runClaude;
  const res = await impl({
    bin: config.claudeBin,
    cwd: interviewDir(id),
    prompt: text,
    allowedTools: ["Read"],
    disallowedTools: ["Bash", "Write", "Edit", "WebFetch", "WebSearch"],
    resumeSessionId: iv.session_id,
    timeoutSec: 300,
    logPath: path.join(interviewDir(id), "transcript.jsonl"),
  });
  if (res.outcome !== "success") {
    throw new Error(
      res.outcome === "rate_limited"
        ? "Kuota Claude sedang habis. Coba lagi beberapa saat lagi; wawancara tersimpan."
        : res.outcome === "auth_required"
          ? "Login Claude di Mac mini perlu diperbarui."
          : `Pewawancara tidak menjawab: ${res.error ?? "error"}`,
    );
  }
  const raw = res.resultText;
  let stage = iv.stage;
  const summaries = JSON.parse(iv.summaries_json) as Record<string, string>;
  const done = raw.match(STAGE_DONE_RE);
  const sum = raw.match(SUMMARY_RE);
  if (done) {
    const n = Number(done[1]);
    if (sum) summaries[String(n)] = sum[1]!.trim();
    stage = Math.min(n + 1, lastStage + 1);
  }
  const finished = stage > lastStage;
  db.prepare(
    "UPDATE interviews SET stage = ?, session_id = ?, summaries_json = ?, status = ?, updated_at = ? WHERE id = ?",
  ).run(Math.min(stage, lastStage + 1), res.sessionId ?? iv.session_id, JSON.stringify(summaries), "active", nowIso(), id);
  const reply = cleanForDisplay(raw);
  db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "assistant", reply, iv.stage);
  return { reply, stage, finished };
}

/** Pemilik mengedit ringkasan sebuah babak (sebelum persona dibuat). */
export function updateSummary(db: DB, id: string, stage: number, text: string): void {
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  const s = JSON.parse(iv.summaries_json) as Record<string, string>;
  s[String(stage)] = text;
  db.prepare("UPDATE interviews SET summaries_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(s), nowIso(), id);
}

const EXTRACT_SPEC = `Keluarkan HANYA satu objek JSON (tanpa teks lain, tanpa \`\`\`) dengan bentuk:
{
  "name": string, "summary": string,
  "identity": {"title": string, "institution": string, "tone": string},
  "working_hours": {"days": ["mon".."sun"], "start": "HH:MM", "end": "HH:MM"},
  "routines": string[], "systems": string[],
  "browser_profiles": [{"id": "huruf-kecil", "label": string, "login_url": "https://...", "check_url"?: "https://...", "sensitive": true}],
  "agents": [{"id": "huruf-kecil", "name": string, "description": string, "instructions": string, "profiles": string[]}],
  "skills": [{"id": "huruf-kecil", "name": string, "description": string, "body": string}],
  "jobs": [{"id": "huruf-kecil", "title": string, "trigger": "schedule"|"manual"|"event", "schedule"?: "Senin 07:00", "agent"?: string,
            "event"?: {"source": "webhook", "max_per_hour": 30, "filter"?: {"header"?: {"x-github-event": "issues"}, "json_path_equals"?: {"$.action": "opened"}}},
            "prompt": string, "approval": "policy"|"required"|"none", "requires_profiles": string[], "enabled": boolean}],
  "rules": string[],
  "policy": {"approval_actions": string[], "private_data": string[], "computer_use": {"enabled": false, "apps": string[]}},
  "report_to": string[]
}
Aturan: id hanya huruf kecil/angka/minus. Jadwal memakai format "Senin 07:00", "setiap hari 21:00", "hari kerja 06:00".
Usulkan 3–7 job yang paling menghemat waktu; job yang mengirim/submit/publikasi memakai approval "required".
Jika peran membutuhkan aplikasi desktop, boleh usulkan nama aplikasi di policy.computer_use.apps, tetapi enabled selalu false; pemilik menyalakannya sendiri. Computer use hanya sesi interaktif, tidak boleh menjadi ketergantungan job terjadwal; browser memakai Playwright.
Untuk kejadian luar (misalnya issue GitHub masuk), boleh usulkan trigger "event" dengan event.source "webhook" dan max_per_hour 1–600 (bawaan 30). Hanya trigger event boleh memiliki event; trigger event wajib memilikinya. Pemicu dan rahasia TIDAK dibuat otomatis; pemilik membuatnya lewat menu Pemicu atau claudia pemicu buat.
Jangan menyertakan password atau data pribadi pihak ketiga. URL login hanya bila disebut pemilik; jika tidak tahu, jangan buat profilnya.`;

function parseJsonLoose(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Tidak ada objek JSON dalam jawaban.");
  return JSON.parse(t.slice(start, end + 1));
}

/**
 * Ubah hasil interview menjadi persona: ekstraksi (Claude → JSON) → validasi (Zod, dicoba ulang
 * sekali dengan umpan balik error) → perakitan file → dry-run.
 */
export async function generateFromInterview(
  deps: InterviewDeps,
  id: string,
  opts: { enableJobs?: string[]; dryRun?: boolean } = {},
): Promise<{ spec: PersonaSpec; dryRunIds: number[] }> {
  const { db, config } = deps;
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  const pack = getRolePack(iv.role_pack);
  db.prepare("UPDATE interviews SET status = 'generating', updated_at = ? WHERE id = ?").run(nowIso(), id);
  const meta = JSON.parse(fs.readFileSync(path.join(interviewDir(id), "meta.json"), "utf8")) as { personaName: string };
  const summaries = JSON.parse(iv.summaries_json) as Record<string, string>;
  const transcript = interviewMessages(db, id)
    .map((m) => `${m.role === "user" ? "PEMILIK" : "PEWAWANCARA"} (babak ${m.stage}): ${m.content}`)
    .join("\n\n")
    .slice(-60_000);
  const basePrompt = `Buat spesifikasi persona dari wawancara berikut.

ROLE PACK: ${pack.name}. Gagasan otomasi yang relevan: ${pack.automation_ideas.join("; ") || "-"}.

RINGKASAN BABAK:
${Object.entries(summaries).map(([k, v]) => `Babak ${k}:\n${v}`).join("\n\n") || "(tidak ada)"}

TRANSKRIP:
${transcript}

${EXTRACT_SPEC}`;

  const impl = deps.runClaudeImpl ?? runClaude;
  let lastErr = "";
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await impl({
        bin: config.claudeBin,
        cwd: interviewDir(id),
        prompt: attempt === 0 ? basePrompt : `${basePrompt}\n\nPercobaan sebelumnya gagal divalidasi:\n${lastErr}\nPerbaiki dan keluarkan JSON yang valid.`,
        allowedTools: [],
        disallowedTools: ["Bash", "Write", "Edit", "Read", "WebFetch", "WebSearch"],
        timeoutSec: 600,
        logPath: path.join(interviewDir(id), "extract.jsonl"),
      });
      if (res.outcome !== "success") {
        lastErr = res.error ?? res.outcome;
        continue;
      }
      try {
        const obj = parseJsonLoose(res.resultText) as Partial<PersonaSpec>;
        const spec = mergeWithPack({ ...obj, id: iv.persona_id, name: obj.name || meta.personaName, role_pack: pack.id }, pack);
        // Interview hanya mengusulkan daftar; opt-in desktop selalu keputusan pemilik sesudahnya.
        spec.policy.computer_use.enabled = false;
        if (opts.enableJobs) for (const j of spec.jobs) j.enabled = opts.enableJobs.includes(j.id);
        writePersona(db, spec, { message: `Persona dibuat dari interview ${id}` });
        fs.copyFileSync(path.join(interviewDir(id), "meta.json"), path.join(paths().personas, spec.id, "interview-meta.json"));
        seedInterviewMemory(db, spec.id, summaries);
        const dryRunIds = opts.dryRun === false ? [] : enqueueDryRuns(db, spec);
        db.prepare("UPDATE interviews SET status = 'done', updated_at = ? WHERE id = ?").run(nowIso(), id);
        audit(db, "generator", "persona.generated", spec.id, { interview: id });
        return { spec, dryRunIds };
      } catch (e) {
        lastErr = (e as Error).message;
      }
    }
    throw new Error(`Gagal membuat persona: ${lastErr}`);
  } catch (e) {
    db.prepare("UPDATE interviews SET status = 'failed', updated_at = ? WHERE id = ?").run(nowIso(), id);
    throw e;
  }
}

/** Benih ingatan dari ringkasan babak (Fase K). Gagal di sini tidak membatalkan persona yang sudah dibuat. */
function seedInterviewMemory(db: DB, personaId: string, summaries: Record<string, string>): void {
  try {
    seedFromInterview(db, personaId, summaries);
  } catch {
    /* ingatan bisa ditambah pemilik nanti */
  }
}
