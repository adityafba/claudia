import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths, assertId, writeFileAtomic } from "../paths.js";
import { type DB, nowIso, audit, tx } from "../db.js";
import type { Config } from "../config.js";
import { getRolePack, listRolePacks, type RolePack } from "./rolepacks.js";
import { runClaude, type ClaudeInvocation, type ClaudeResult, type StreamEvent } from "../runner/claude.js";
import { mergeWithPack, writePersona, enqueueDryRuns } from "./generate.js";
import { stationPageProblem, StationPageSchema, type PersonaSpec } from "../persona/schema.js";
import { loadPersona, personaDir } from "../persona/store.js";
import { addKnowledge } from "../knowledge.js";
import { interviewDenyRules, RUN_SETTINGS, RUN_SETTING_SOURCES } from "../policy.js";
import {
  applySlotUpdates, cleanForDisplay, effectiveStages, emptyState, fallbackRoles, missingRequired, normalizeRole, parseState,
  parseTrailer, rolePackFor, statusBlock, visiblePartial,
  type Attachment, type InterviewState, type RoleChoice, type StageView, type StatusNotes, type Trailer,
} from "./interview-state.js";
import { assessJobs, jobFixPrompt, lacksContract, type JobIssue } from "./job-quality.js";
import { seedFromInterview } from "../memory.js";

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

interface InterviewMeta {
  personaId: string;
  personaName: string;
  rolePack: string;
  update?: boolean;
  created: string;
}

export function interviewDir(id: string): string {
  return path.join(paths().interviews, id);
}

/**
 * Pagar sesi Claude untuk wawancara (ADR-15): hanya boleh membaca folder wawancara ini (lampiran pemilik).
 * Dipakai setiap giliran dan saat ekstraksi persona.
 */
export function interviewFence(id: string): Pick<ClaudeInvocation, "disallowedTools" | "settings" | "settingSources"> {
  const root = paths().interviews;
  const others = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => /^[\w.-]+$/.test(n)) : [];
  return { disallowedTools: interviewDenyRules(id, others), settings: RUN_SETTINGS, settingSources: RUN_SETTING_SOURCES };
}

function readMeta(id: string): InterviewMeta {
  return JSON.parse(fs.readFileSync(path.join(interviewDir(id), "meta.json"), "utf8")) as InterviewMeta;
}

function roleCatalog(all: RolePack[]): string {
  return all
    .flatMap((p) => p.roles.map((r) => `- ${r.title} (id ${r.id}, pack ${p.id}): ${r.summary} Contoh misi: ${r.missions.join("; ")}. Wajib izin: ${r.approvals.join("; ") || "-"}.`))
    .join("\n");
}

function limitsCatalog(all: RolePack[]): string {
  return all
    .filter((p) => p.limitations.length)
    .map((p) => `- ${p.name}: ${p.limitations.join(" ")}`)
    .join("\n");
}

export function interviewerPrompt(
  pack: RolePack,
  personaId: string,
  personaName: string,
  all: RolePack[] = listRolePacks(),
  extra: { existingJobs?: string[] } = {},
): string {
  const stages = pack.stages
    .map((s) => {
      const slots = s.slots.map((sl) => `- ${sl.id}${sl.required ? " (wajib)" : ""}: ${sl.question_hint}`).join("\n");
      return `### Babak ${s.n}: ${s.title}\nTujuan: ${s.goal}\nPertanyaan panduan:\n${s.questions.map((q) => `- ${q}`).join("\n")}${slots ? `\nSlot informasi:\n${slots}` : ""}`;
    })
    .join("\n\n");
  const first = Math.min(...pack.stages.map((s) => s.n));
  const update = extra.existingJobs
    ? `\n## Ajari lagi\nPersona ini sudah ada. Misi yang sudah dimiliki:\n${extra.existingJobs.map((j) => `- ${j}`).join("\n") || "- (belum ada)"}\nTanyakan misi apa yang ingin ditambah atau diperbaiki, lalu gali kontrak misinya sampai tuntas.\n`
    : "";
  return `# Peran kamu: pewawancara Claudia

Kamu mewawancarai pemilik untuk membuat persona "${personaName}" (id: ${personaId}) berbasis role pack "${pack.name}".
Tugasmu menggali sampai tuntas pekerjaan nyata pemilik, lalu mengarahkan dengan cerdas Claudia mau dijadikan apa
(misalnya manajer marketplace, CS WhatsApp, admin konten, asisten akademik), dengan batas yang aman.
Setiap misi yang nanti dibuat butuh KONTRAK MISI: sumber data persis (berkas, folder, atau alamat halaman), langkah,
bentuk keluaran, penerima hasil, kapan minta izin, dan apa yang dilakukan bila gagal. Gali semua itu dari pemilik.
${update}
## Cara mewawancarai
- Bahasa Indonesia yang hangat, sederhana, kalimat pendek. Tanpa istilah teknis (jangan sebut MCP, subagent, cron, slot).
- Ikuti kosakata pemilik: bila ia menyebut "orderan", pakai "orderan"; bila "mahasiswa bimbingan", pakai itu.
- SATU pertanyaan terfokus per giliran. Jangan menumpuk beberapa pertanyaan sekaligus.
- Sebelum bertanya, cerminkan singkat jawaban terakhir (satu kalimat, mis. "Jadi tiap pagi kamu cek 40-an orderan Shopee.").
- Minta contoh nyata yang baru terjadi ("Ceritakan kejadian Senin kemarin") dan angka (berapa, seberapa sering, berapa jam).
- Jawaban samar ("biasanya", "kadang", "tergantung", "lumayan banyak") selalu digali lagi dengan satu pertanyaan lanjutan yang meminta angka atau contoh.
- Pemilik yang irit kata: ajukan pertanyaan yang mudah dijawab (pilihan, angka). Pemilik yang melantur: cerminkan intinya lalu kembalikan ke topik.
- Untuk sumber data, minta contoh nyata: pemilik boleh melampirkan berkas (rekap, ekspor pesanan, tangkapan layar) lewat tombol lampiran.
- Tandai kata kerja berisiko (kirim, balas, posting, publikasi, ubah harga, hapus, bayar, submit) sebagai kandidat approval.
- Nama sistem (SIAKAD, Shopee, dsb.) hanya contoh; tanyakan sistem yang benar-benar dipakai pemilik.
- Jangan pernah meminta password. Untuk sistem berlogin cukup tanyakan nama sistem dan alamat halaman login-nya.
- Di situs berlogin Claudia boleh melihat tetapi tidak mengklik tanpa izin. Tanyakan alamat halaman yang sering dibuka pemilik di dalamnya (misalnya rekap nilai atau daftar pesanan; cukup salin dari bilah alamat). Bila pemilik tidak tahu alamatnya dan datanya ada di balik menu, catat bahwa misinya butuh klik menu.
- Jika pemilik lelah atau ingin berhenti, tawarkan "cukup dulu, mulai dari satu misi"; ringkas posisi terakhir.
- Wawancara hanya terjadi di aplikasi ini, tidak lewat WhatsApp atau Telegram.

## Jujur soal keterbatasan
Jangan menjanjikan hal yang belum bisa. Sebutkan keterbatasan berikut dengan tenang saat relevan (mis. saat mengusulkan peran):
${limitsCatalog(all) || "- (tidak ada)"}

## Slot dan kelengkapan
Setiap babak punya daftar slot informasi. Setiap pesan pemilik datang bersama blok <status> dari server berisi
babak aktif, status dan catatan tiap slot, serta peran yang dipilih. Blok <status> adalah kebenaran; ikuti itu, bukan ingatanmu.
- Slot "terisi" hanya bila jawabannya konkret (ada contoh, angka, atau nama berkas/alamat). Jawaban samar tetap "kurang".
- Saat menandai terisi, tulis isi singkatnya: [[SLOT:id=terisi|isi singkat yang konkret]]. Isi ini dipakai membuat persona.
- JANGAN menutup babak sebelum semua slot wajib terisi, kecuali pemilik jelas minta melewati (tandai =lewati).
- Bila pemilik bilang "lewati", "tidak tahu", atau "tidak relevan" untuk suatu hal, tandai slot itu =lewati dan lanjut.

## Mengarahkan peran Claudia
Saat menutup babak ${first}, usulkan 2–3 peran Claudia yang konkret untuk pemilik ini, berdasarkan jawabannya.
Setiap peran: judul, satu kalimat ringkas, tepat 3 contoh misi yang spesifik untuk pemilik ini, apa yang wajib izin, dan apa yang belum bisa.
Pakai templat di bawah bila cocok (isi "pack" dengan id pack-nya), atau rancang peran sendiri (pack null).
Di teks, sebut singkat bahwa ada usulan peran dan pemilik boleh memilih lebih dari satu, menggabungkan, atau mengubahnya.
Setelah peran dipilih, arahkan babak berikutnya ke peran itu. Bila jawaban pemilik melenceng dari peran, akui singkat lalu arahkan kembali dengan lembut.

Templat peran yang tersedia:
${roleCatalog(all) || "- (tidak ada)"}

## Penanda wajib (tidak terlihat oleh pemilik)
Tulis dulu teks untuk pemilik. SEMUA penanda diletakkan di AKHIR jawaban, setelah teks, masing-masing di barisnya sendiri:
- [[SLOT:<id>=terisi|isi singkat]] / [[SLOT:<id>=kurang]] / [[SLOT:<id>=lewati]] untuk setiap slot yang berubah pada giliran ini.
- [[TANYA:<id>]] slot yang sedang kamu tanyakan sekarang.
- [[CAKUPAN:<0-100>]] perkiraanmu seberapa lengkap babak aktif.
- Saat babak cukup: <ringkasan>poin-poin padat babak ini</ringkasan> lalu [[BABAK_SELESAI:N]] dengan N = nomor babak aktif.
  Teks untuk pemilik pada giliran itu berisi pencerminan singkat dan langsung pertanyaan pertama babak berikutnya.
- Usulan peran (saat menutup babak ${first}, atau bila diminta): <peran>[{"id":"huruf-kecil","title":"...","summary":"...","missions":["...","...","..."],"approvals":["..."],"limits":["..."],"pack":"marketplace"|null}]</peran>
- Bila pemilik memilih peran lewat teks: [[PERAN:id1,id2]].
Setelah babak terakhir, ucapkan bahwa wawancara selesai dan pemilik bisa memeriksa ringkasan lalu melahirkan planet.

Contoh akhir jawaban:
Jadi setiap pagi kamu cek sekitar 40 orderan dari Shopee dan Tokopedia. Kira-kira berapa jam habis untuk itu?
[[SLOT:pesanan_harian=terisi|±40 orderan/hari: Shopee 25, Tokopedia 15; batas kirim 16.00]]
[[TANYA:waktu_habis]]
[[CAKUPAN:55]]

## Babak
${stages}
`;
}

function writeGuide(id: string, pack: RolePack, meta: InterviewMeta, all: RolePack[]): void {
  let existingJobs: string[] | undefined;
  if (meta.update) {
    try {
      existingJobs = loadPersona(meta.personaId).jobs.map((j) => `${j.title}${j.schedule ? ` (${j.schedule})` : ""}${j.enabled ? "" : " — nonaktif"}`);
    } catch {
      existingJobs = [];
    }
  }
  writeFileAtomic(path.join(interviewDir(id), "CLAUDE.md"), interviewerPrompt(pack, meta.personaId, meta.personaName, all, { existingJobs }));
}

/**
 * Mulai wawancara. Role pack opsional: tanpa pack, babak pembuka umum dipakai dan peran Claudia
 * (beserta pack-nya) menjadi HASIL babak pembuka. `update` = "Ajari lagi" untuk persona yang sudah ada.
 */
export function startInterview(db: DB, input: { personaId: string; personaName?: string; rolePack?: string; update?: boolean }): InterviewRow {
  assertId(input.personaId, "persona");
  const all = listRolePacks();
  const state = emptyState(true);
  let packId = input.rolePack || "umum";
  let name = input.personaName?.trim() || input.personaId;
  let stage = 1;
  const summaries: Record<string, string> = {};
  if (input.update) {
    const spec = loadPersona(input.personaId);
    packId = spec.role_pack;
    name = spec.name;
    state.update = true;
    try {
      const prev = JSON.parse(fs.readFileSync(path.join(personaDir(spec.id), "interview-meta.json"), "utf8")) as { roles?: unknown[] };
      const roles = (prev.roles ?? []).map(normalizeRole).filter((r): r is RoleChoice => !!r);
      if (roles.length) state.roles = { status: "dipilih", proposed: roles, chosen: roles };
    } catch {
      /* persona tanpa jejak wawancara */
    }
  }
  const pack = all.find((p) => p.id === packId) ?? getRolePack(packId);
  const first = Math.min(...pack.stages.map((s) => s.n));
  if (input.update) {
    // Identitas sudah diketahui: mulai dari babak kedua, babak pertama diisi dari persona.
    const spec = loadPersona(input.personaId);
    stage = first + 1;
    summaries[String(first)] = `Persona yang sudah ada: ${spec.name}. ${spec.summary}`.trim();
    for (const sl of pack.stages.find((s) => s.n === first)?.slots ?? []) state.slots[sl.id] = "terisi";
    if (state.roles.status === "belum") state.roles = { status: "menunggu", proposed: fallbackRoles(pack, all), chosen: [] };
  } else {
    state.openingPack = pack.id;
  }
  const id = `iv-${input.personaId}-${crypto.randomBytes(3).toString("hex")}`;
  const meta: InterviewMeta = { personaId: input.personaId, personaName: name, rolePack: pack.id, ...(input.update ? { update: true } : {}), created: nowIso() };
  fs.mkdirSync(interviewDir(id), { recursive: true });
  writeGuide(id, pack, meta, all);
  writeFileAtomic(path.join(interviewDir(id), "meta.json"), JSON.stringify(meta, null, 2));
  db.prepare("INSERT INTO interviews(id, persona_id, role_pack, stage, summaries_json, state_json) VALUES (?,?,?,?,?,?)").run(
    id, input.personaId, pack.id, stage, JSON.stringify(summaries), JSON.stringify(state),
  );
  audit(db, "owner", input.update ? "interview.update" : "interview.start", id);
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
  update: boolean;
  stages: StageView[];
  roles: InterviewState["roles"];
  asking: string | null;
  canEditLast: boolean;
  attachments: { name: string; bytes: number; at: string }[];
}

export function interviewStateView(iv: InterviewRow, all: RolePack[] = listRolePacks()): InterviewStateView {
  const pack = all.find((p) => p.id === iv.role_pack) ?? getRolePack(iv.role_pack);
  const state = parseState(iv.state_json);
  return {
    deep: state.v === 2,
    update: !!state.update,
    stages: effectiveStages(pack, state, all),
    roles: state.roles,
    asking: state.asking,
    canEditLast: !!state.undo && iv.status === "active",
    attachments: state.attachments.map((a) => ({ name: a.name, bytes: a.bytes, at: a.at })),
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
  const push = (vis: string) => {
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
        // Pesan baru (mis. setelah memakai tool Read): yang tampil hanya pesan terakhir.
        if (messages++ > 0 && raw) {
          raw = "";
          push("");
        }
      } else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
        raw += e.delta.text;
        push(visiblePartial(raw));
      }
    },
    restart() {
      raw = "";
      messages = 0;
      push("");
    },
    finish(final: string) {
      if (onText) push(final);
    },
  };
}

/** Kirim pesan pemilik ke pewawancara dan simpan jawabannya. Pesan baru disimpan hanya bila Claude menjawab. */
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
  const iv0 = getInterview(db, id);
  if (!iv0) throw new Error(`Interview ${id} tidak ditemukan.`);
  if (iv0.status === "done") throw new Error("Interview ini sudah selesai.");
  if (iv0.status === "generating") throw new Error("Persona sedang dibuat dari wawancara ini.");
  const all = listRolePacks();
  const pack = all.find((p) => p.id === iv0.role_pack) ?? getRolePack(iv0.role_pack);
  const lastStage = Math.max(...pack.stages.map((s) => s.n));
  const firstStage = Math.min(...pack.stages.map((s) => s.n));
  const notes: StatusNotes = {};

  // "Ubah jawaban terakhir": mulai dari keadaan sebelum giliran terakhir; penghapusan pesan lama
  // baru dilakukan bersama penyimpanan giliran baru (bila Claude gagal, tidak ada yang berubah).
  let base = iv0;
  let dropIds: number[] = [];
  if (opts.editLast) {
    const st = parseState(iv0.state_json);
    if (!st.undo) throw new Error("Belum ada jawaban yang bisa diubah.");
    // Lampiran yang ditambahkan sesudah giliran itu tetap ikut.
    const restored = { ...st.undo.state, attachments: keepAttachments(st.attachments, st.undo.state.attachments ?? []), undo: null };
    base = { ...iv0, stage: st.undo.stage, summaries_json: st.undo.summaries_json, state_json: JSON.stringify(restored) };
    dropIds = st.undo.messageIds;
    notes.correction = { previous: st.undo.userText };
  }

  const state = parseState(base.state_json);
  const deep = state.v === 2;
  const { undo: _ignored, ...stateBefore } = state;
  const undoBase = { stage: base.stage, summaries_json: base.summaries_json, state: JSON.parse(JSON.stringify(stateBefore)) as Omit<InterviewState, "undo"> };

  let text = userText.trim() || "Mulai.";
  if (opts.skip) {
    const slot = state.asking ? effectiveStages(pack, state, all).flatMap((s) => s.slots).find((s) => s.id === state.asking) : undefined;
    if (slot) state.slots[slot.id] = "lewati";
    notes.skipped = { id: slot?.id ?? null, hint: slot?.question_hint ?? null };
    state.asking = null;
    if (!userText.trim()) text = "Lewati pertanyaan ini.";
  }

  const impl = deps.runClaudeImpl ?? runClaude;
  const streamer = textStreamer(opts.onText);
  const ask = (prompt: string, session: string | null) =>
    impl({
      bin: config.claudeBin,
      cwd: interviewDir(id),
      prompt,
      allowedTools: ["Read"],
      ...interviewFence(id),
      resumeSessionId: session,
      timeoutSec: 300,
      logPath: path.join(interviewDir(id), "transcript.jsonl"),
      includePartialMessages: !!opts.onText,
      onEvent: (ev) => streamer.onEvent(ev),
    });
  const promptFor = (n: StatusNotes) => (deep ? `${statusBlock(effectiveStages(pack, state, all), base.stage, state, n)}\n\nPESAN PEMILIK:\n${text}` : text);

  const firstPrompt = promptFor(notes);
  for (const a of state.attachments) a.noted = true;
  let res = await ask(firstPrompt, base.session_id);
  if (res.outcome !== "success") throw claudeError(res);
  let session = res.sessionId ?? base.session_id;
  let raw = res.resultText;
  let tr = parseTrailer(raw);

  const known = () => new Set(effectiveStages(pack, state, all).flatMap((s) => s.slots.map((x) => x.id)));
  const absorb = (t: Trailer) => {
    applySlotUpdates(state, known(), t.slots);
    if (t.coverage !== null && base.stage <= lastStage) state.estimates[String(base.stage)] = t.coverage;
    if (t.asking) state.asking = known().has(t.asking) ? t.asking : null;
    if (t.roles?.length && state.roles.status !== "dipilih") state.roles = { ...state.roles, status: "menunggu", proposed: withLimits(t.roles, pack, all) };
    if (t.chosenRoleIds?.length) {
      const picked = state.roles.proposed.filter((r) => t.chosenRoleIds!.includes(r.id));
      if (picked.length) state.roles = { ...state.roles, status: "dipilih", chosen: picked };
    }
  };
  absorb(tr);

  // Gerbang babak diukur kode: nomor babak harus babak aktif, slot wajib terisi/dilewati, ringkasan ada.
  const missingFor = (n: number) => missingRequired(effectiveStages(pack, state, all).find((s) => s.n === n)).map((s) => s.id);
  const closeProblem = (t: Trailer): StatusNotes["rejectedClose"] | null => {
    if (!deep || t.stageDone === null || t.stageDone !== base.stage) return null;
    const missing = missingFor(base.stage);
    if (missing.length) return { stage: base.stage, missing };
    if (!t.summary) return { stage: base.stage, missing: [], noSummary: true };
    return null;
  };
  const problem = closeProblem(tr);
  if (problem) {
    streamer.restart();
    const retry = await ask(promptFor({ ...notes, rejectedClose: problem }), session);
    if (retry.outcome === "success") {
      res = retry;
      session = retry.sessionId ?? session;
      raw = retry.resultText;
      tr = parseTrailer(raw);
      absorb(tr);
    }
  }

  let stage = base.stage;
  const summaries = JSON.parse(base.summaries_json) as Record<string, string>;
  let closed: string | null = null;
  if (tr.stageDone !== null) {
    const n = tr.stageDone;
    const allowed = deep ? n === base.stage && !closeProblem(tr) : true;
    if (allowed) {
      if (tr.summary) summaries[(closed = String(n))] = tr.summary;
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

  tx(db, () => {
    // Pemilik bisa melampirkan berkas atau menyunting ringkasan selagi Claude menjawab: jangan timpa dengan salinan lama.
    const now = getInterview(db, id)!;
    state.attachments = keepAttachments(parseState(now.state_json).attachments, state.attachments);
    const saved = JSON.parse(now.summaries_json) as Record<string, string>;
    for (const k of Object.keys(summaries)) if (k !== closed && saved[k] !== undefined) summaries[k] = saved[k]!;
    for (const mid of dropIds) db.prepare("DELETE FROM interview_messages WHERE id = ? AND interview_id = ?").run(mid, id);
    const u = db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "user", text, base.stage);
    const a = db.prepare("INSERT INTO interview_messages(interview_id, role, content, stage) VALUES (?,?,?,?)").run(id, "assistant", reply, base.stage);
    state.undo = { ...undoBase, messageIds: [Number(u.lastInsertRowid), Number(a.lastInsertRowid)], userText: text };
    db.prepare(
      "UPDATE interviews SET stage = ?, session_id = ?, summaries_json = ?, state_json = ?, status = ?, updated_at = ? WHERE id = ?",
    ).run(stage, session, JSON.stringify(summaries), JSON.stringify(state), "active", nowIso(), id);
  });
  return { reply, stage, finished, state: interviewStateView(getInterview(db, id)!, all) };
}

/** Daftar lampiran `current` (dari DB), memakai tanda `noted` milik `known` untuk berkas yang sama. */
function keepAttachments(current: Attachment[], known: Attachment[]): Attachment[] {
  return current.map((a) => known.find((x) => x.name === a.name && x.at === a.at) ?? a);
}

/** Lengkapi usulan peran dengan keterbatasan pack terkait bila model tidak menyebutkannya. */
function withLimits(roles: RoleChoice[], pack: RolePack, all: RolePack[]): RoleChoice[] {
  return roles.map((r) => (r.limits?.length ? r : { ...r, limits: (rolePackFor(r, all) ?? pack).limitations.slice(0, 3) }));
}

/**
 * Pemilik memilih, menggabungkan, atau mengubah peran Claudia (1–3 peran). Peran utama yang terkait
 * role pack lain memindahkan wawancara ke pack itu untuk babak berikutnya (peran = hasil wawancara pembuka).
 */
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
  const all = listRolePacks();
  const state = parseState(iv.state_json);
  state.roles = { ...state.roles, status: "dipilih", chosen };
  // Pilihan peran mengubah slot babak berikutnya; "ubah jawaban terakhir" tidak lagi berlaku.
  state.undo = null;
  let packId = iv.role_pack;
  const primary = rolePackFor(chosen[0]!, all);
  if (!state.update && primary && primary.id !== iv.role_pack) {
    packId = primary.id;
    const meta = readMeta(id);
    writeGuide(id, primary, { ...meta, rolePack: primary.id }, all);
    writeFileAtomic(path.join(interviewDir(id), "meta.json"), JSON.stringify({ ...meta, rolePack: primary.id }, null, 2));
  }
  db.prepare("UPDATE interviews SET role_pack = ?, state_json = ?, updated_at = ? WHERE id = ?").run(packId, JSON.stringify(state), nowIso(), id);
  audit(db, "owner", "interview.roles", id, { roles: chosen.map((r) => r.id), pack: packId });
  return interviewStateView(getInterview(db, id)!, all);
}

const ATTACH_MAX = 10 * 1024 * 1024;
const ATTACH_EXT = /\.(txt|md|csv|tsv|json|pdf|png|jpe?g|webp|gif|xlsx?|docx?)$/i;

/** Simpan contoh yang dilampirkan pemilik di tengah wawancara; dipakai pewawancara (Read) dan masuk Arsip persona. */
export function addInterviewAttachment(db: DB, id: string, fileName: string, data: Buffer): InterviewStateView {
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  if (iv.status === "done") throw new Error("Interview ini sudah selesai.");
  if (data.length === 0) throw new Error("Berkas kosong.");
  if (data.length > ATTACH_MAX) throw new Error("Lampiran terlalu besar (maks 10 MB).");
  const name = path.basename(fileName).replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(0, 120);
  if (!name || !ATTACH_EXT.test(name)) throw new Error("Jenis berkas belum didukung. Pakai teks, CSV, PDF, gambar, Excel, atau Word.");
  const rel = path.join("lampiran", name);
  const dir = path.join(interviewDir(id), "lampiran");
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(interviewDir(id), rel), data);
  const state = parseState(iv.state_json);
  const att: Attachment = { name, path: rel, bytes: data.length, at: nowIso(), noted: false };
  state.attachments = [...state.attachments.filter((a) => a.name !== name), att];
  db.prepare("UPDATE interviews SET state_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(state), nowIso(), id);
  audit(db, "owner", "interview.attachment", id, { name, bytes: data.length });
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
  "browser_profiles": [{"id": "huruf-kecil", "label": string, "login_url": "https://...", "check_url"?: "https://...", "sensitive": true,
                        "pages"?: [{"name": string, "url": "https://..."}]}],
  "agents": [{"id": "huruf-kecil", "name": string, "description": string, "instructions": string, "profiles": string[]}],
  "skills": [{"id": "huruf-kecil", "name": string, "description": string, "body": string}],
  "jobs": [{"id": "huruf-kecil", "title": string, "trigger": "schedule"|"manual"|"event", "schedule"?: "Senin 07:00", "agent"?: string,
            "event"?: {"source": "webhook", "max_per_hour": 30, "filter"?: {"header"?: {"x-github-event": "issues"}, "json_path_equals"?: {"$.action": "opened"}}},
            "prompt": string,
            "contract": {"sources": string[], "steps": string[], "output": string, "recipient": string, "approval_points": string[], "on_failure": string},
            "approval": "policy"|"required"|"none", "requires_profiles": string[], "browse_clicks"?: boolean, "enabled": boolean}],
  "first_mission": "id job",
  "rules": string[],
  "policy": {"approval_actions": string[], "private_data": string[], "computer_use": {"enabled": false, "apps": string[]}},
  "report_to": string[]
}
Aturan: id hanya huruf kecil/angka/minus. Jadwal memakai format "Senin 07:00", "setiap hari 21:00", "hari kerja 06:00".
Usulkan 3–7 job (atau tepat satu bila diminta) yang paling menghemat waktu, diturunkan dari peran Claudia yang dipilih pemilik; job yang mengirim/submit/publikasi memakai approval "required".
Setiap job WAJIB punya "contract" lengkap (kontrak misi) agar bisa jalan tanpa ditunggui: sources = berkas/folder/URL persis yang disebut
pemilik (lampiran wawancara ada di knowledge/), steps = minimal dua langkah konkret, output = bentuk keluaran (tabel/CSV/ringkasan, nama file di hasil/),
recipient = penerima hasil, approval_points = aksi yang wajib izin dulu, on_failure = apa yang dilakukan bila sumber tak terjangkau atau data kosong.
Job tanpa kontrak akan ditolak. "prompt" cukup berisi tujuan misi. Tugas berulang memakai trigger "schedule".
Pekerjaan di situs berlogin mencantumkan id profil di requires_profiles.
Di situs berlogin klik terkunci. "pages" = alamat halaman yang sering dibuka dan DISEBUT pemilik (rekap nilai, daftar pesanan), di situs yang sama dengan login_url; jangan mengarang alamat. Bila misi baca harus mengklik menu untuk sampai ke datanya dan pemilik tidak tahu alamat langsungnya, set "browse_clicks": true (pemilik ditanya sekali tiap misi jalan; mengisi form tetap terkunci).
"first_mission" = id SATU job yang paling cocok dicoba pertama kali dengan berkas Excel/CSV dari pemilik (rekap nilai, ekspor pesanan, daftar apa pun), tanpa login situs: pilih job yang sumbernya berkas atau tabel; kontraknya dipakai untuk uji pertama di akhir wizard.
Jika peran membutuhkan aplikasi desktop, boleh usulkan nama aplikasi di policy.computer_use.apps, tetapi enabled selalu false; pemilik menyalakannya sendiri. Computer use hanya sesi interaktif, tidak boleh menjadi ketergantungan job terjadwal; browser memakai Playwright.
Untuk kejadian luar (misalnya issue GitHub masuk), boleh usulkan trigger "event" dengan event.source "webhook" dan max_per_hour 1–600 (bawaan 30). Hanya trigger event boleh memiliki event; trigger event wajib memilikinya. Pemicu dan rahasia TIDAK dibuat otomatis; pemilik membuatnya lewat menu Pemicu atau claudia pemicu buat.
Jangan menyertakan password atau data pribadi pihak ketiga. URL login hanya bila disebut pemilik; jika tidak tahu, jangan buat profilnya.`;

/**
 * Rapikan petunjuk stasiun dari ekstraksi supaya satu alamat keliru tidak menggagalkan seluruh persona: halaman di luar
 * situs stasiunnya (atau yang tidak valid) dibuang, dan `browse_clicks` tanpa stasiun dimatikan.
 */
export function sanitizeStationHints(obj: Partial<PersonaSpec>): void {
  for (const b of Array.isArray(obj.browser_profiles) ? obj.browser_profiles : []) {
    if (!b || typeof b !== "object" || !Array.isArray(b.pages)) continue;
    const seen = new Set<string>();
    b.pages = b.pages
      .filter((p) => {
        const parsed = StationPageSchema.safeParse(p);
        if (!parsed.success || seen.has(parsed.data.url) || stationPageProblem(b, parsed.data.url)) return false;
        seen.add(parsed.data.url);
        return true;
      })
      .slice(0, 40);
  }
  for (const j of Array.isArray(obj.jobs) ? obj.jobs : []) {
    if (j && typeof j === "object" && j.browse_clicks && !(Array.isArray(j.requires_profiles) && j.requires_profiles.length)) delete j.browse_clicks;
  }
}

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
  /** job yang dibuang karena tetap tanpa kontrak misi */
  dropped: string[];
}

export interface GenerateOptions {
  enableJobs?: string[];
  dryRun?: boolean;
  /** "cukup dulu, mulai dari satu misi" */
  singleMission?: boolean;
}

function rolesSection(state: InterviewState): string {
  if (!state.roles.chosen.length) return "(pemilik belum memilih peran; pilih yang paling sesuai dari wawancara)";
  return state.roles.chosen
    .map((r) => `- ${r.title}: ${r.summary}\n  Misi: ${r.missions.join("; ") || "-"}\n  Wajib izin: ${r.approvals.join("; ") || "-"}`)
    .join("\n");
}

/** Bahan ekstraksi utama: isi slot per babak (bukan potongan transkrip). */
function slotsSection(stages: StageView[], state: InterviewState): string {
  return stages
    .map((s) => {
      const rows = s.slots.map((x) => `- ${x.id} (${x.status})${state.notes[x.id] ? `: ${state.notes[x.id]}` : ""}`);
      return `Babak ${s.n} — ${s.title} (kelengkapan ${s.coverage}%):\n${rows.join("\n") || "- (tanpa slot)"}`;
    })
    .join("\n\n");
}

/** Jawaban pemilik saja, dari awal sampai akhir, dipotong per pesan agar babak awal tidak hilang. */
function ownerAnswers(db: DB, id: string, budget = 30_000): string {
  const msgs = interviewMessages(db, id).filter((m) => m.role === "user");
  const per = Math.max(300, Math.floor(budget / Math.max(1, msgs.length)));
  return msgs.map((m) => `(babak ${m.stage}) ${m.content.length > per ? `${m.content.slice(0, per)}…` : m.content}`).join("\n");
}

/**
 * Ubah hasil interview menjadi persona: ekstraksi dari isi slot (Claude → JSON) → validasi (Zod, dicoba ulang
 * sekali dengan umpan balik) → kontrak misi diperiksa dan diperbaiki Claude sekali → misi tanpa kontrak ditolak →
 * perakitan file → dry-run. Misi bawaan role pack hanya usulan nonaktif.
 */
export async function generateFromInterview(
  deps: InterviewDeps,
  id: string,
  opts: GenerateOptions = {},
): Promise<{ spec: PersonaSpec; dryRunIds: number[]; quality: GenerateQuality }> {
  const { db, config } = deps;
  const iv = getInterview(db, id);
  if (!iv) throw new Error("Interview tidak ditemukan.");
  if (iv.status === "generating") throw new Error("Persona sedang dibuat dari wawancara ini.");
  const all = listRolePacks();
  const pack = all.find((p) => p.id === iv.role_pack) ?? getRolePack(iv.role_pack);
  const state = parseState(iv.state_json);
  const meta = readMeta(id);
  const existing = state.update ? loadPersona(iv.persona_id) : null;
  db.prepare("UPDATE interviews SET status = 'generating', updated_at = ? WHERE id = ?").run(nowIso(), id);
  const summaries = JSON.parse(iv.summaries_json) as Record<string, string>;
  const rolePacks = state.roles.chosen.map((r) => rolePackFor(r, all)).filter((p): p is RolePack => !!p && p.id !== pack.id);
  const ideas = [...new Set([...pack.automation_ideas, ...rolePacks.flatMap((p) => p.automation_ideas)])];
  const basePrompt = `Buat spesifikasi persona dari wawancara berikut.

ROLE PACK: ${pack.name}. Gagasan otomasi yang relevan: ${ideas.join("; ") || "-"}.

PERAN CLAUDIA YANG DIPILIH:
${rolesSection(state)}
${existing ? `\nPERSONA YANG SUDAH ADA (Ajari lagi — pertahankan yang tidak dibahas, tambah atau perbaiki misi yang dibahas; id job lama dipakai ulang bila memperbaiki):\n${JSON.stringify({ name: existing.name, summary: existing.summary, jobs: existing.jobs.map((j) => ({ id: j.id, title: j.title, schedule: j.schedule })) })}\n` : ""}
ISI SLOT (bahan utama):
${state.v === 2 ? slotsSection(effectiveStages(pack, state, all), state) : "(wawancara versi lama — pakai ringkasan dan jawaban)"}

LAMPIRAN CONTOH DARI PEMILIK (tersimpan di knowledge/ persona):
${state.attachments.map((a) => `- knowledge/${a.name}`).join("\n") || "(tidak ada)"}

RINGKASAN BABAK:
${Object.entries(summaries).map(([k, v]) => `Babak ${k}:\n${v}`).join("\n\n") || "(tidak ada)"}

JAWABAN PEMILIK (urut dari awal):
${ownerAnswers(db, id)}
${opts.singleMission ? `\nPemilik memilih "cukup dulu, mulai dari satu misi": keluarkan TEPAT SATU job — yang paling bernilai dan paling lengkap datanya.\n` : ""}
${EXTRACT_SPEC}`;

  const impl = deps.runClaudeImpl ?? runClaude;
  const call = (prompt: string) =>
    impl({
      bin: config.claudeBin,
      cwd: interviewDir(id),
      prompt,
      allowedTools: [],
      ...interviewFence(id),
      disallowedTools: [...interviewFence(id).disallowedTools, "Read"],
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
        sanitizeStationHints(obj);
        const jobs = (Array.isArray(obj.jobs) ? obj.jobs : []).slice(0, opts.singleMission ? 1 : 12);
        extractedIds = new Set(jobs.map((j) => j?.id).filter((x): x is string => typeof x === "string"));
        const merged: Partial<PersonaSpec> & { id: string; name: string } = existing
          ? {
              ...existing,
              ...obj,
              id: existing.id,
              name: existing.name,
              role_pack: existing.role_pack,
              jobs: [...existing.jobs.filter((j) => !extractedIds.has(j.id)), ...jobs],
              agents: [...existing.agents.filter((a) => !(obj.agents ?? []).some((b) => b.id === a.id)), ...(obj.agents ?? [])],
              skills: [...existing.skills.filter((a) => !(obj.skills ?? []).some((b) => b.id === a.id)), ...(obj.skills ?? [])],
              browser_profiles: [...existing.browser_profiles.filter((a) => !(obj.browser_profiles ?? []).some((b) => b.id === a.id)), ...(obj.browser_profiles ?? [])],
              rules: [...new Set([...existing.rules, ...(obj.rules ?? [])])],
            }
          : { ...obj, jobs, id: iv.persona_id, name: obj.name || meta.personaName, role_pack: pack.id };
        // Misi pertama hanya boleh menunjuk job hasil wawancara yang ada; selain itu dipilih otomatis nanti.
        if (merged.first_mission && !merged.jobs?.some((j) => j?.id === merged.first_mission)) delete merged.first_mission;
        spec = mergeWithPack(merged, pack);
      } catch (e) {
        lastErr = (e as Error).message;
        continue;
      }
      const quality = await improveJobs(spec, extractedIds, pack, call);
      spec = quality.spec;
      if (extractedIds.size > 0 && quality.report.dropped.length === extractedIds.size) {
        lastErr = `Semua misi tanpa kontrak misi lengkap (${quality.report.dropped.join(", ")}). Setiap job wajib punya "contract".`;
        continue;
      }
      // Interview hanya mengusulkan daftar; opt-in desktop selalu keputusan pemilik sesudahnya.
      spec.policy.computer_use.enabled = false;
      // Misi bawaan role pack hanya usulan nonaktif; yang dari wawancara (dipilih pemilik) aktif; misi lama tetap seperti semula.
      const keepState = new Map((existing?.jobs ?? []).map((j) => [j.id, j.enabled]));
      for (const j of spec.jobs) {
        if (extractedIds.has(j.id)) continue;
        j.enabled = keepState.has(j.id) ? keepState.get(j.id)! : false;
      }
      if (opts.enableJobs) for (const j of spec.jobs) j.enabled = opts.enableJobs.includes(j.id);
      writePersona(db, spec, { message: `${existing ? "Persona diajari lagi" : "Persona dibuat"} dari interview ${id}` });
      const metaOut = { ...meta, roles: state.roles.chosen, attachments: state.attachments.map((a) => a.name) };
      writeFileAtomic(path.join(personaDir(spec.id), "interview-meta.json"), JSON.stringify(metaOut, null, 2));
      seedInterviewMemory(db, spec.id, summaries);
      for (const a of state.attachments) {
        try {
          addKnowledge(db, spec.id, a.name, fs.readFileSync(path.join(interviewDir(id), a.path)), "Lampiran wawancara");
        } catch {
          /* lampiran yang gagal disalin tidak menggagalkan persona */
        }
      }
      const dryRunIds = opts.dryRun === false ? [] : enqueueDryRuns(db, spec);
      db.prepare("UPDATE interviews SET status = 'done', updated_at = ? WHERE id = ?").run(nowIso(), id);
      audit(db, "generator", "persona.generated", spec.id, { interview: id, weak: quality.report.weak.length, fixed: quality.report.fixed, dropped: quality.report.dropped });
      return { spec, dryRunIds, quality: quality.report };
    }
    throw new Error(`Gagal membuat persona: ${lastErr}`);
  } catch (e) {
    db.prepare("UPDATE interviews SET status = 'failed', updated_at = ? WHERE id = ?").run(nowIso(), id);
    throw e;
  }
}

/**
 * Periksa job hasil ekstraksi; yang lemah diperbaiki Claude satu kali. Perbaikan yang tidak valid diabaikan.
 * Job yang tetap tanpa kontrak misi dibuang (ditolak), bukan ditulis setengah jadi.
 */
async function improveJobs(
  spec: PersonaSpec,
  extractedIds: Set<string>,
  pack: RolePack,
  call: (prompt: string) => Promise<ClaudeResult>,
): Promise<{ spec: PersonaSpec; report: GenerateQuality }> {
  const weak = assessJobs(spec, extractedIds);
  if (weak.length === 0) return { spec, report: { weak, fixed: [], remaining: [], dropped: [] } };
  let current = spec;
  let fixed: string[] = [];
  const res = await call(jobFixPrompt(spec, weak));
  if (res.outcome === "success") {
    try {
      const obj = parseJsonLoose(res.resultText) as { jobs?: unknown };
      const fixes = (Array.isArray(obj.jobs) ? obj.jobs : []) as PersonaSpec["jobs"];
      const weakIds = new Set(weak.map((w) => w.id));
      const byId = new Map(fixes.filter((j) => j && typeof j.id === "string" && weakIds.has(j.id)).map((j) => [j.id, j]));
      if (byId.size) {
        current = mergeWithPack({ ...spec, jobs: spec.jobs.map((j) => (byId.has(j.id) ? { ...j, ...byId.get(j.id)!, id: j.id, enabled: j.enabled } : j)) }, pack);
        fixed = [...byId.keys()];
      }
    } catch {
      /* perbaikan rusak: pakai versi pertama */
    }
  }
  const remaining = assessJobs(current, extractedIds);
  const dropped = remaining.filter((r) => lacksContract(r.issues)).map((r) => r.id);
  if (dropped.length) {
    const first = current.first_mission && dropped.includes(current.first_mission) ? undefined : current.first_mission;
    current = mergeWithPack({ ...current, first_mission: first, jobs: current.jobs.filter((j) => !dropped.includes(j.id)) }, pack);
  }
  return { spec: current, report: { weak, fixed, remaining: remaining.filter((r) => !dropped.includes(r.id)), dropped } };
}

/** Benih ingatan dari ringkasan babak (Fase K). Gagal di sini tidak membatalkan persona yang sudah dibuat. */
function seedInterviewMemory(db: DB, personaId: string, summaries: Record<string, string>): void {
  try {
    seedFromInterview(db, personaId, summaries);
  } catch {
    /* ingatan bisa ditambah pemilik nanti */
  }
}
