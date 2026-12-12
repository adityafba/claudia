import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths, assertId, writeFileAtomic } from "../paths.js";
import { type DB, nowIso, audit, tx } from "../db.js";
import type { Config } from "../config.js";
import { getRolePack, listRolePacks, type RolePack } from "./rolepacks.js";
import { runClaude, type ClaudeInvocation, type ClaudeResult, type StreamEvent } from "../runner/claude.js";
import {
  applySlotUpdates, cleanForDisplay, effectiveStages, emptyState, fallbackRoles, missingRequired, normalizeRole, parseState,
  parseTrailer, rolePackFor, statusBlock, visiblePartial,
  type InterviewState, type RoleChoice, type StageView, type StatusNotes, type Trailer,
} from "./interview-state.js";
import { assessJobs, jobFixPrompt, type JobIssue } from "./job-quality.js";
import { mergeWithPack, writePersona, enqueueDryRuns } from "./generate.js";
import type { PersonaSpec } from "../persona/schema.js";

export interface InterviewRow {
  id: string;
  persona_id: string;
  role_pack: string;
  stage: number;
  session_id: string | null;
  status: "active" | "paused" | "generating" | "done" | "failed";
  summaries_json: string;
  state_json: string;
  created_at: string;
  updated_at: string;
}

export interface InterviewDeps {
  db: DB;
  config: Config;
  runClaudeImpl?: (inv: ClaudeInvocation) => Promise<ClaudeResult>;
}

export function interviewDir(id: string): string {
  return path.join(paths().interviews, id);
}

function roleCatalog(all: RolePack[]): string {
  return all
    .flatMap((p) => p.roles.map((r) => `- ${r.title} (id ${r.id}, pack ${p.id}): ${r.summary} Contoh misi: ${r.missions.join("; ")}. Wajib izin: ${r.approvals.join("; ") || "-"}.`))
    .join("\n");
}

export function interviewerPrompt(pack: RolePack, personaId: string, personaName: string, all: RolePack[] = listRolePacks()): string {
  const stages = pack.stages
    .map((s) => {
      const slots = s.slots.map((sl) => `- ${sl.id}${sl.required ? " (wajib)" : ""}: ${sl.question_hint}`).join("\n");
      return `### Babak ${s.n}: ${s.title}\nTujuan: ${s.goal}\nPertanyaan panduan:\n${s.questions.map((q) => `- ${q}`).join("\n")}${slots ? `\nSlot informasi:\n${slots}` : ""}`;
    })
    .join("\n\n");
  const first = Math.min(...pack.stages.map((s) => s.n));
  return `# Peran kamu: pewawancara Claudia

Kamu mewawancarai pemilik untuk membuat persona "${personaName}" (id: ${personaId}) berbasis role pack "${pack.name}".
Tugasmu menggali sampai tuntas pekerjaan nyata pemilik, lalu mengarahkan dengan cerdas Claudia mau dijadikan apa
(misalnya manajer marketplace, CS WhatsApp, admin konten, asisten akademik), dengan batas yang aman.

## Cara mewawancarai
- Bahasa Indonesia yang hangat, sederhana, kalimat pendek. Tanpa istilah teknis (jangan sebut MCP, subagent, cron, slot).
- Ikuti kosakata pemilik: bila ia menyebut "orderan", pakai "orderan"; bila "mahasiswa bimbingan", pakai itu.
- SATU pertanyaan terfokus per giliran. Jangan menumpuk beberapa pertanyaan sekaligus.
- Sebelum bertanya, cerminkan singkat jawaban terakhir (satu kalimat, mis. "Jadi tiap pagi kamu cek 40-an orderan Shopee.").
- Minta contoh nyata yang baru terjadi ("Ceritakan kejadian Senin kemarin") dan angka (berapa, seberapa sering, berapa jam).
- Jawaban samar ("biasanya", "kadang", "tergantung", "lumayan banyak") selalu digali lagi dengan satu pertanyaan lanjutan yang meminta angka atau contoh.
- Tandai kata kerja berisiko (kirim, balas, posting, publikasi, ubah harga, hapus, bayar, submit) sebagai kandidat approval.
- Nama sistem (SIAKAD, Shopee, dsb.) hanya contoh; tanyakan sistem yang benar-benar dipakai pemilik.
- Jangan pernah meminta password. Untuk sistem berlogin cukup tanyakan nama sistem dan alamat halaman login-nya.
- Jika pemilik ingin berhenti, ringkas posisi terakhir; wawancara bisa dilanjutkan nanti.
- Wawancara hanya terjadi di aplikasi ini, tidak lewat WhatsApp atau Telegram.

## Slot dan kelengkapan
Setiap babak punya daftar slot informasi. Setiap pesan pemilik datang bersama blok <status> dari server berisi
babak aktif, status tiap slot, dan peran yang dipilih. Blok <status> adalah kebenaran; ikuti itu, bukan ingatanmu.
- Slot "terisi" hanya bila jawabannya konkret (ada contoh atau angka). Jawaban samar tetap "kurang".
- JANGAN menutup babak sebelum semua slot wajib terisi, kecuali pemilik jelas minta melewati (tandai =lewati).
- Bila pemilik bilang "lewati", "tidak tahu", atau "tidak relevan" untuk suatu hal, tandai slot itu =lewati dan lanjut.

## Mengarahkan peran Claudia
Saat menutup babak ${first}, usulkan 2–3 peran Claudia yang konkret untuk pemilik ini, berdasarkan jawabannya.
Setiap peran: judul, satu kalimat ringkas, tepat 3 contoh misi yang spesifik untuk pemilik ini, dan apa yang wajib izin.
Pakai templat di bawah bila cocok (isi "pack" dengan id pack-nya), atau rancang peran sendiri (pack null).
Di teks, sebut singkat bahwa ada usulan peran dan pemilik boleh memilih lebih dari satu, menggabungkan, atau mengubahnya.
Setelah peran dipilih, arahkan babak berikutnya ke peran itu. Bila jawaban pemilik melenceng dari peran, akui singkat lalu arahkan kembali dengan lembut.

Templat peran yang tersedia:
${roleCatalog(all) || "- (tidak ada)"}

## Penanda wajib (tidak terlihat oleh pemilik)
Tulis dulu teks untuk pemilik. SEMUA penanda diletakkan di AKHIR jawaban, setelah teks, masing-masing di barisnya sendiri:
- [[SLOT:<id>=terisi|kurang|lewati]] untuk setiap slot yang statusnya berubah pada giliran ini.
- [[TANYA:<id>]] slot yang sedang kamu tanyakan sekarang.
- [[CAKUPAN:<0-100>]] perkiraanmu seberapa lengkap babak aktif.
- Saat babak cukup: <ringkasan>poin-poin padat babak ini</ringkasan> lalu [[BABAK_SELESAI:N]]. Teks untuk pemilik
  pada giliran itu berisi pencerminan singkat dan langsung pertanyaan pertama babak berikutnya.
- Usulan peran (hanya saat menutup babak ${first}, atau bila diminta): <peran>[{"id":"huruf-kecil","title":"...","summary":"...","missions":["...","...","..."],"approvals":["..."],"pack":"marketplace"|null}]</peran>
- Bila pemilik memilih peran lewat teks: [[PERAN:id1,id2]].
Setelah babak terakhir, ucapkan bahwa wawancara selesai dan pemilik bisa memeriksa ringkasan lalu melahirkan planet.

Contoh akhir jawaban:
Jadi setiap pagi kamu cek sekitar 40 orderan dari Shopee dan Tokopedia. Kira-kira berapa jam habis untuk itu?
[[SLOT:pesanan_harian=terisi]]
[[TANYA:waktu_habis]]
[[CAKUPAN:55]]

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
  db.prepare("INSERT INTO interviews(id, persona_id, role_pack, state_json) VALUES (?,?,?,?)").run(id, input.personaId, pack.id, JSON.stringify(emptyState(true)));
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

/** Keadaan publik wawancara: babak dengan slot & kelengkapan, peran, slot yang sedang ditanyakan. */
export interface InterviewStateView {
  deep: boolean;
  stages: StageView[];
  roles: InterviewState["roles"];
  asking: string | null;
  canEditLast: boolean;
}

export function interviewStateView(iv: InterviewRow, all: RolePack[] = listRolePacks()): InterviewStateView {
  const pack = all.find((p) => p.id === iv.role_pack) ?? getRolePack(iv.role_pack);
  const state = parseState(iv.state_json);
  return {
    deep: state.v === 2,
    stages: effectiveStages(pack, state, all),
    roles: state.roles,
    asking: state.asking,
    canEditLast: !!state.undo && iv.status === "active",
  };
}

export type TurnStreamEvent = { type: "delta"; text: string } | { type: "reset"; text: string };

export interface TurnOptions {
  /** pemilik menekan "Lewati pertanyaan ini" */
  skip?: boolean;
  /** ganti jawaban terakhir pemilik (giliran terakhir dibatalkan lalu dikirim ulang) */
  editLast?: boolean;
  /** terima teks Claudia selagi mengalir (sudah dibersihkan dari penanda) */
  onText?: (ev: TurnStreamEvent) => void;
}

export interface TurnResult {
  reply: string;
  stage: number;
  finished: boolean;
  state: InterviewStateView;
}

const busy = new Set<string>();

function claudeError(res: ClaudeResult): Error {
  return new Error(
    res.outcome === "rate_limited"
      ? "Kuota Claude sedang habis. Coba lagi beberapa saat lagi; wawancara tersimpan."
      : res.outcome === "auth_required"
        ? "Login Claude di Mac mini perlu diperbarui."
        : `Pewawancara tidak menjawab: ${res.error ?? "error"}`,
  );
}

/** Ubah event stream-json Claude menjadi delta teks yang aman ditampilkan. */
function textStreamer(onText: ((ev: TurnStreamEvent) => void) | undefined) {
  let raw = "";
  let shown = "";
  let messages = 0;
  const emit = () => {
    const vis = visiblePartial(raw);
    if (vis === shown) return;
    if (vis.startsWith(shown)) onText?.({ type: "delta", text: vis.slice(shown.length) });
    else onText?.({ type: "reset", text: vis });
    shown = vis;
  };
  return {
    onEvent(ev: StreamEvent) {
      if (!onText || ev.type !== "stream_event") return;
      const e = ev.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
      if (e?.type === "message_start") {
        // Pesan baru (mis. setelah memakai tool): yang tampil hanya pesan terakhir.
        if (messages++ > 0 && raw) {
          raw = "";
          emit();
        }
      } else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
        raw += e.delta.text;
        emit();
      }
    },
    restart() {
      raw = "";
      messages = 0;
      if (shown) {
        shown = "";
        onText?.({ type: "reset", text: "" });
      }
    },
    finish(final: string) {
      if (onText && final !== shown) {
        if (final.startsWith(shown)) onText({ type: "delta", text: final.slice(shown.length) });
        else onText({ type: "reset", text: final });
        shown = final;
      }
    },
  };
}

/** Kirim pesan pemilik ke pewawancara dan simpan jawabannya. */
export async function interviewTurn(deps: InterviewDeps, id: string, userText: string, opts: TurnOptions = {}): Promise<TurnResult> {
  if (busy.has(id)) throw new Error("Claudia masih menjawab pesan sebelumnya. Tunggu sebentar.");
  busy.add(id);
  try {
    return await turnLocked(deps, id, userText, opts);
  } finally {
    busy.delete(id);
  }
}

async function turnLocked(deps: InterviewDeps, id: string, userText: string, opts: TurnOptions): Promise<TurnResult> {
  const { db, config } = deps;
  let iv = getInterview(db, id);
  if (!iv) throw new Error(`Interview ${id} tidak ditemukan.`);
  if (iv.status === "done") throw new Error("Interview ini sudah selesai.");
  if (iv.status === "generating") throw new Error("Persona sedang dibuat dari wawancara ini.");
  const all = listRolePacks();
  const pack = all.find((p) => p.id === iv!.role_pack) ?? getRolePack(iv.role_pack);
  const lastStage = Math.max(...pack.stages.map((s) => s.n));
  const firstStage = Math.min(...pack.stages.map((s) => s.n));
  const notes: StatusNotes = {};

  if (opts.editLast) {
    const st = parseState(iv.state_json);
    if (!st.undo) throw new Error("Belum ada jawaban yang bisa diubah.");
    const u = st.undo;
    tx(db, () => {
      for (const mid of u.messageIds) db.prepare("DELETE FROM interview_messages WHERE id = ? AND interview_id = ?").run(mid, id);
      db.prepare("UPDATE interviews SET stage = ?, summaries_json = ?, state_json = ?, updated_at = ? WHERE id = ?").run(
        u.stage, u.summaries_json, JSON.stringify({ ...u.state, undo: null }), nowIso(), id,
      );
    });
    notes.correction = { previous: u.userText };
    iv = getInterview(db, id)!;
  }

  const state = parseState(iv.state_json);
  const deep = state.v === 2;
  const { undo: _prevUndo, ...stateBefore } = state;
  const undoBase = { stage: iv.stage, summaries_json: iv.summaries_json, state: JSON.parse(JSON.stringify(stateBefore)) as Omit<InterviewState, "undo"> };

  let text = userText.trim() || "Mulai.";
  if (opts.skip) {
    const stages = effectiveStages(pack, state, all);
    const slot = state.asking ? stages.flatMap((s) => s.slots).find((s) => s.id === state.asking) : undefined;
    if (slot) state.slots[slot.id] = "lewati";
    notes.skipped = { id: slot?.id ?? null, hint: slot?.question_hint ?? null };
    state.asking = null;
    if (!userText.trim()) text = "Lewati pertanyaan ini.";
  }
  const userMsg = db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "user", text, iv.stage);

  const impl = deps.runClaudeImpl ?? runClaude;
  const streamer = textStreamer(opts.onText);
  const ask = (prompt: string, session: string | null) =>
    impl({
      bin: config.claudeBin,
      cwd: interviewDir(id),
      prompt,
      allowedTools: ["Read"],
      disallowedTools: ["Bash", "Write", "Edit", "WebFetch", "WebSearch"],
      resumeSessionId: session,
      timeoutSec: 300,
      logPath: path.join(interviewDir(id), "transcript.jsonl"),
      includePartialMessages: !!opts.onText,
      onEvent: (ev) => streamer.onEvent(ev),
    });
  const promptFor = (n: StatusNotes) => (deep ? `${statusBlock(effectiveStages(pack, state, all), iv!.stage, state, n)}\n\nPESAN PEMILIK:\n${text}` : text);

  let res = await ask(promptFor(notes), iv.session_id);
  if (res.outcome !== "success") throw claudeError(res);
  let session = res.sessionId ?? iv.session_id;
  let tr = parseTrailer(res.resultText);
  let raw = res.resultText;

  const known = () => new Set(effectiveStages(pack, state, all).flatMap((s) => s.slots.map((x) => x.id)));
  const absorb = (t: Trailer) => {
    applySlotUpdates(state, known(), t.slots);
    if (t.coverage !== null && iv!.stage <= lastStage) state.estimates[String(iv!.stage)] = t.coverage;
    if (t.asking) state.asking = known().has(t.asking) ? t.asking : null;
    if (t.roles?.length && state.roles.status !== "dipilih") state.roles = { ...state.roles, status: "menunggu", proposed: t.roles };
    if (t.chosenRoleIds?.length) {
      const picked = state.roles.proposed.filter((r) => t.chosenRoleIds!.includes(r.id));
      if (picked.length) state.roles = { ...state.roles, status: "dipilih", chosen: picked };
    }
  };
  absorb(tr);

  // Gerbang babak: server, bukan model, yang memutuskan babak boleh ditutup.
  const missingFor = (n: number) => missingRequired(effectiveStages(pack, state, all).find((s) => s.n === n)).map((s) => s.id);
  if (deep && tr.stageDone === iv.stage && missingFor(iv.stage).length) {
    const missing = missingFor(iv.stage);
    streamer.restart();
    const retry = await ask(promptFor({ rejectedClose: { stage: iv.stage, missing } }), session);
    if (retry.outcome === "success") {
      res = retry;
      session = retry.sessionId ?? session;
      raw = retry.resultText;
      tr = parseTrailer(raw);
      absorb(tr);
    }
  }

  let stage = iv.stage;
  const summaries = JSON.parse(iv.summaries_json) as Record<string, string>;
  if (tr.stageDone !== null) {
    const n = tr.stageDone;
    const allowed = deep ? n === iv.stage && missingFor(n).length === 0 : true;
    if (allowed) {
      if (tr.summary) summaries[String(n)] = tr.summary;
      stage = Math.min(n + 1, lastStage + 1);
      if (deep) state.asking = null;
      if (deep && n === firstStage && state.roles.status === "belum") {
        state.roles = { ...state.roles, status: "menunggu", proposed: fallbackRoles(pack, all) };
      }
    }
  }
  const finished = stage > lastStage;
  const reply = cleanForDisplay(raw);
  streamer.finish(reply);
  const asstMsg = db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "assistant", reply, iv.stage);
  state.undo = { ...undoBase, messageIds: [Number(userMsg.lastInsertRowid), Number(asstMsg.lastInsertRowid)], userText: text };
  db.prepare(
    "UPDATE interviews SET stage = ?, session_id = ?, summaries_json = ?, state_json = ?, status = ?, updated_at = ? WHERE id = ?",
  ).run(stage, session, JSON.stringify(summaries), JSON.stringify(state), "active", nowIso(), id);
  return { reply, stage, finished, state: interviewStateView(getInterview(db, id)!, all) };
}

/** Pemilik memilih, menggabungkan, atau mengubah peran Claudia (1–3 peran). */
export function chooseRoles(db: DB, id: string, roles: unknown[]): InterviewStateView {
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  if (iv.status === "done") throw new Error("Interview ini sudah selesai.");
  const chosen: RoleChoice[] = [];
  for (const r of roles) {
    const n = normalizeRole(r);
    if (n && !chosen.some((x) => x.id === n.id)) chosen.push(n);
  }
  if (chosen.length === 0) throw new Error("Pilih minimal satu peran.");
  if (chosen.length > 3) throw new Error("Pilih paling banyak tiga peran.");
  const state = parseState(iv.state_json);
  state.roles = { ...state.roles, status: "dipilih", chosen };
  // Pilihan peran mengubah slot babak berikutnya; "ubah jawaban terakhir" tidak lagi berlaku.
  state.undo = null;
  db.prepare("UPDATE interviews SET state_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(state), nowIso(), id);
  audit(db, "owner", "interview.roles", id, { roles: chosen.map((r) => r.id) });
  return interviewStateView(getInterview(db, id)!);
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
Usulkan 3–7 job yang paling menghemat waktu, diturunkan dari peran Claudia yang dipilih pemilik; job yang mengirim/submit/publikasi memakai approval "required".
Prompt setiap job harus bisa dijalankan tanpa ditunggui dan memuat: "Masukan:" (dari mana data diambil), "Langkah:" minimal dua langkah bernomor,
"Keluaran:" (format tabel/CSV/ringkasan, nama file bila disimpan di hasil/), ke mana hasil dilaporkan ("Laporkan ke pemilik"), dan titik approval
sebelum aksi keluar. Tugas berulang memakai trigger "schedule". Pekerjaan di situs berlogin mencantumkan id profil di requires_profiles.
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

export interface GenerateQuality {
  /** job yang lemah pada ekstraksi pertama */
  weak: JobIssue[];
  /** job yang diperbaiki pada putaran perbaikan */
  fixed: string[];
  /** masalah yang masih tersisa setelah perbaikan (persona tetap dibuat) */
  remaining: JobIssue[];
}

function rolesSection(state: InterviewState): string {
  if (!state.roles.chosen.length) return "(pemilik belum memilih peran; pilih yang paling sesuai dari wawancara)";
  return state.roles.chosen
    .map((r) => `- ${r.title}: ${r.summary}\n  Misi: ${r.missions.join("; ") || "-"}\n  Wajib izin: ${r.approvals.join("; ") || "-"}`)
    .join("\n");
}

function slotsSection(stages: StageView[]): string {
  return stages
    .map((s) => `Babak ${s.n} (${s.coverage}%): ${s.slots.map((x) => `${x.id}=${x.status}`).join(", ") || "-"}`)
    .join("\n");
}

/**
 * Ubah hasil interview menjadi persona: ekstraksi (Claude → JSON) → validasi (Zod, dicoba ulang
 * sekali dengan umpan balik error) → pemeriksaan mutu job (diperbaiki Claude sekali) → perakitan file → dry-run.
 */
export async function generateFromInterview(
  deps: InterviewDeps,
  id: string,
  opts: { enableJobs?: string[]; dryRun?: boolean } = {},
): Promise<{ spec: PersonaSpec; dryRunIds: number[]; quality: GenerateQuality }> {
  const { db, config } = deps;
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  const all = listRolePacks();
  const pack = all.find((p) => p.id === iv.role_pack) ?? getRolePack(iv.role_pack);
  const state = parseState(iv.state_json);
  db.prepare("UPDATE interviews SET status = 'generating', updated_at = ? WHERE id = ?").run(nowIso(), id);
  const meta = JSON.parse(fs.readFileSync(path.join(interviewDir(id), "meta.json"), "utf8")) as { personaName: string };
  const summaries = JSON.parse(iv.summaries_json) as Record<string, string>;
  const transcript = interviewMessages(db, id)
    .map((m) => `${m.role === "user" ? "PEMILIK" : "PEWAWANCARA"} (babak ${m.stage}): ${m.content}`)
    .join("\n\n")
    .slice(-60_000);
  const rolePacks = state.roles.chosen.map((r) => rolePackFor(r, all)).filter((p): p is RolePack => !!p && p.id !== pack.id);
  const ideas = [...new Set([...pack.automation_ideas, ...rolePacks.flatMap((p) => p.automation_ideas)])];
  const basePrompt = `Buat spesifikasi persona dari wawancara berikut.

ROLE PACK: ${pack.name}. Gagasan otomasi yang relevan: ${ideas.join("; ") || "-"}.

PERAN CLAUDIA YANG DIPILIH:
${rolesSection(state)}

KELENGKAPAN SLOT:
${state.v === 2 ? slotsSection(effectiveStages(pack, state, all)) : "(wawancara versi lama)"}

RINGKASAN BABAK:
${Object.entries(summaries).map(([k, v]) => `Babak ${k}:\n${v}`).join("\n\n") || "(tidak ada)"}

TRANSKRIP:
${transcript}

${EXTRACT_SPEC}`;

  const impl = deps.runClaudeImpl ?? runClaude;
  const call = (prompt: string) =>
    impl({
      bin: config.claudeBin,
      cwd: interviewDir(id),
      prompt,
      allowedTools: [],
      disallowedTools: ["Bash", "Write", "Edit", "Read", "WebFetch", "WebSearch"],
      timeoutSec: 600,
      logPath: path.join(interviewDir(id), "extract.jsonl"),
    });
  let lastErr = "";
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await call(attempt === 0 ? basePrompt : `${basePrompt}\n\nPercobaan sebelumnya gagal divalidasi:\n${lastErr}\nPerbaiki dan keluarkan JSON yang valid.`);
      if (res.outcome !== "success") {
        lastErr = res.error ?? res.outcome;
        continue;
      }
      let spec: PersonaSpec;
      let extractedIds: Set<string>;
      try {
        const obj = parseJsonLoose(res.resultText) as Partial<PersonaSpec>;
        extractedIds = new Set((Array.isArray(obj.jobs) ? obj.jobs : []).map((j) => j?.id).filter((x): x is string => typeof x === "string"));
        spec = mergeWithPack({ ...obj, id: iv.persona_id, name: obj.name || meta.personaName, role_pack: pack.id }, pack);
      } catch (e) {
        lastErr = (e as Error).message;
        continue;
      }
      const quality = await improveJobs(spec, extractedIds, pack, call);
      spec = quality.spec;
      // Interview hanya mengusulkan daftar; opt-in desktop selalu keputusan pemilik sesudahnya.
      spec.policy.computer_use.enabled = false;
      if (opts.enableJobs) for (const j of spec.jobs) j.enabled = opts.enableJobs.includes(j.id);
      writePersona(db, spec, { message: `Persona dibuat dari interview ${id}` });
      const metaOut = { ...JSON.parse(fs.readFileSync(path.join(interviewDir(id), "meta.json"), "utf8")), roles: state.roles.chosen };
      writeFileAtomic(path.join(paths().personas, spec.id, "interview-meta.json"), JSON.stringify(metaOut, null, 2));
      const dryRunIds = opts.dryRun === false ? [] : enqueueDryRuns(db, spec);
      db.prepare("UPDATE interviews SET status = 'done', updated_at = ? WHERE id = ?").run(nowIso(), id);
      audit(db, "generator", "persona.generated", spec.id, { interview: id, weak: quality.report.weak.length, fixed: quality.report.fixed });
      return { spec, dryRunIds, quality: quality.report };
    }
    throw new Error(`Gagal membuat persona: ${lastErr}`);
  } catch (e) {
    db.prepare("UPDATE interviews SET status = 'failed', updated_at = ? WHERE id = ?").run(nowIso(), id);
    throw e;
  }
}

/** Periksa job hasil ekstraksi; yang lemah diperbaiki Claude satu kali. Perbaikan yang tidak valid diabaikan. */
async function improveJobs(
  spec: PersonaSpec,
  extractedIds: Set<string>,
  pack: RolePack,
  call: (prompt: string) => Promise<ClaudeResult>,
): Promise<{ spec: PersonaSpec; report: GenerateQuality }> {
  const weak = assessJobs(spec, extractedIds);
  if (weak.length === 0) return { spec, report: { weak, fixed: [], remaining: [] } };
  const res = await call(jobFixPrompt(spec, weak));
  if (res.outcome === "success") {
    try {
      const obj = parseJsonLoose(res.resultText) as { jobs?: unknown };
      const fixes = (Array.isArray(obj.jobs) ? obj.jobs : []) as PersonaSpec["jobs"];
      const weakIds = new Set(weak.map((w) => w.id));
      const byId = new Map(fixes.filter((j) => j && typeof j.id === "string" && weakIds.has(j.id)).map((j) => [j.id, j]));
      if (byId.size) {
        const candidate = mergeWithPack({ ...spec, jobs: spec.jobs.map((j) => (byId.has(j.id) ? { ...j, ...byId.get(j.id)!, id: j.id, enabled: j.enabled } : j)) }, pack);
        const remaining = assessJobs(candidate, extractedIds);
        return { spec: candidate, report: { weak, fixed: [...byId.keys()], remaining } };
      }
    } catch {
      /* perbaikan rusak: pakai versi pertama */
    }
  }
  return { spec, report: { weak, fixed: [], remaining: weak } };
}
