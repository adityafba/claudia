/**
 * Keadaan wawancara mendalam (J2): slot informasi per babak, kelengkapan, usulan peran Claudia,
 * dan penanda tersembunyi yang dikirim pewawancara di akhir jawabannya.
 * Semua fungsi di sini murni (tanpa DB/proses) supaya mudah diuji.
 */
import { listRolePacks, type RolePack, type Slot } from "./rolepacks.js";

export type SlotStatus = "terisi" | "kurang" | "lewati";

export interface RoleChoice {
  id: string;
  title: string;
  summary: string;
  missions: string[];
  approvals: string[];
  /** role pack yang slotnya ikut digali bila peran ini dipilih */
  pack?: string | null;
  /** hal yang jujur belum bisa dikerjakan Claudia untuk peran ini */
  limits?: string[];
}

export interface Attachment {
  name: string;
  /** relatif terhadap folder wawancara, mis. "lampiran/rekap.csv" */
  path: string;
  bytes: number;
  at: string;
  /** sudah diberitahukan ke pewawancara */
  noted: boolean;
}

export interface InterviewState {
  /** 2 = wawancara bergaya slot (J2). Wawancara lama tanpa versi tetap memakai alur lama. */
  v?: 2;
  slots: Record<string, SlotStatus>;
  /** isi singkat tiap slot dari pewawancara — bahan utama ekstraksi persona */
  notes: Record<string, string>;
  /** pack babak pembuka (sebelum peran dipilih dan pack berganti) */
  openingPack?: string | null;
  attachments: Attachment[];
  /** wawancara "Ajari lagi" untuk persona yang sudah ada */
  update?: boolean;
  /** perkiraan kelengkapan 0–100 dari pewawancara, per babak */
  estimates: Record<string, number>;
  /** slot yang sedang ditanyakan (untuk tombol "Lewati pertanyaan ini") */
  asking: string | null;
  roles: { status: "belum" | "menunggu" | "dipilih"; proposed: RoleChoice[]; chosen: RoleChoice[] };
  /** keadaan sebelum giliran terakhir, untuk "ubah jawaban terakhir" */
  undo?: UndoSnapshot | null;
}

export interface UndoSnapshot {
  stage: number;
  summaries_json: string;
  state: Omit<InterviewState, "undo">;
  /** id baris interview_messages milik giliran terakhir (pemilik + Claudia) */
  messageIds: number[];
  userText: string;
}

export interface StageView {
  n: number;
  title: string;
  goal: string;
  questions: string[];
  slots: (Slot & { status: SlotStatus })[];
  coverage: number;
}

export function emptyState(v2 = true): InterviewState {
  return { ...(v2 ? { v: 2 as const } : {}), slots: {}, notes: {}, attachments: [], estimates: {}, asking: null, roles: { status: "belum", proposed: [], chosen: [] }, undo: null };
}

export function parseState(json: string | null | undefined): InterviewState {
  let raw: Partial<InterviewState> = {};
  try {
    raw = json ? (JSON.parse(json) as Partial<InterviewState>) : {};
  } catch {
    raw = {};
  }
  const base = emptyState(raw.v === 2);
  return {
    ...base,
    ...raw,
    slots: { ...(raw.slots ?? {}) },
    notes: { ...(raw.notes ?? {}) },
    attachments: [...(raw.attachments ?? [])],
    estimates: { ...(raw.estimates ?? {}) },
    asking: raw.asking ?? null,
    roles: {
      status: raw.roles?.status ?? "belum",
      proposed: raw.roles?.proposed ?? [],
      chosen: raw.roles?.chosen ?? [],
    },
    undo: raw.undo ?? null,
  };
}

/* ---------------- penanda di jawaban pewawancara ---------------- */

const STAGE_DONE_RE = /\[\[BABAK_SELESAI:(\d+)\]\]/;
const SUMMARY_RE = /<ringkasan>([\s\S]*?)<\/ringkasan>/;
const ROLES_RE = /<peran>([\s\S]*?)<\/peran>/;
const SLOT_RE = /\[\[SLOT:([a-z0-9_]+)\s*=\s*(terisi|kurang|lewati)(?:\s*\|\s*([^\]]{1,600}))?\]\]/g;
const COVERAGE_RE = /\[\[CAKUPAN:(\d{1,3})\]\]/;
const ASKING_RE = /\[\[TANYA:([a-z0-9_]+)\]\]/;
const CHOSEN_RE = /\[\[PERAN:([a-z0-9,\- ]+)\]\]/;
const ANY_MARKER_RE = /\[\[(?:BABAK_SELESAI|SLOT|CAKUPAN|TANYA|PERAN):[^\]]*\]\]/g;
const BLOCK_RE = /<(ringkasan|peran)>[\s\S]*?<\/\1>/g;

export interface Trailer {
  stageDone: number | null;
  summary: string | null;
  slots: { id: string; status: SlotStatus; note: string | null }[];
  coverage: number | null;
  asking: string | null;
  roles: RoleChoice[] | null;
  chosenRoleIds: string[] | null;
}

export function parseTrailer(raw: string): Trailer {
  const done = raw.match(STAGE_DONE_RE);
  const sum = raw.match(SUMMARY_RE);
  const cov = raw.match(COVERAGE_RE);
  const ask = raw.match(ASKING_RE);
  const chosen = raw.match(CHOSEN_RE);
  const rolesBlock = raw.match(ROLES_RE);
  return {
    stageDone: done ? Number(done[1]) : null,
    summary: sum ? sum[1]!.trim() : null,
    slots: [...raw.matchAll(SLOT_RE)].map((m) => ({ id: m[1]!, status: m[2] as SlotStatus, note: m[3]?.trim() || null })),
    coverage: cov ? Math.max(0, Math.min(100, Number(cov[1]))) : null,
    asking: ask ? ask[1]! : null,
    roles: rolesBlock ? parseRoles(rolesBlock[1]!) : null,
    chosenRoleIds: chosen ? chosen[1]!.split(",").map((s) => s.trim()).filter(Boolean) : null,
  };
}

/** Hapus semua penanda internal sebelum teks ditampilkan ke pemilik. */
export function cleanForDisplay(text: string): string {
  return text.replace(BLOCK_RE, "").replace(ANY_MARKER_RE, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const PARTIAL_STARTS = ["<ringkasan>", "<peran>", "[["];

/**
 * Teks yang aman ditampilkan selama jawaban masih mengalir: blok lengkap dibuang,
 * blok/penanda yang belum tertutup (atau awalan tag yang terpotong di ujung) disembunyikan.
 */
export function visiblePartial(raw: string): string {
  let t = raw.replace(BLOCK_RE, "").replace(ANY_MARKER_RE, "");
  let cut = t.length;
  for (const start of PARTIAL_STARTS) {
    const i = t.indexOf(start);
    if (i >= 0) cut = Math.min(cut, i);
  }
  t = t.slice(0, cut);
  // Awalan tag yang terpotong di akhir potongan, mis. "<ring" atau "[".
  for (const start of PARTIAL_STARTS) {
    for (let k = Math.min(start.length - 1, t.length); k > 0; k--) {
      if (t.endsWith(start.slice(0, k))) {
        t = t.slice(0, t.length - k);
        break;
      }
    }
  }
  return t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trimEnd().replace(/^\s+/, "");
}

/* ---------------- peran ---------------- */

const ROLE_ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];

/** Rapikan satu peran dari model atau pemilik. Mengembalikan null bila judulnya kosong. */
export function normalizeRole(input: unknown): RoleChoice | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  const title = str(o.title ?? o.judul, 80);
  if (!title) return null;
  const rawId = str(o.id, 41);
  const id = ROLE_ID_RE.test(rawId) ? rawId : slugify(title) || "peran";
  const pack = str(o.pack, 40);
  return {
    id,
    title,
    summary: str(o.summary ?? o.ringkas, 300),
    missions: strList(o.missions ?? o.misi, 6, 200),
    approvals: strList(o.approvals ?? o.izin, 6, 160),
    pack: pack && ROLE_ID_RE.test(pack) ? pack : null,
    limits: strList(o.limits ?? o.keterbatasan, 4, 200),
  };
}

export function parseRoles(json: string): RoleChoice[] {
  let arr: unknown;
  try {
    arr = JSON.parse(json.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, ""));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: RoleChoice[] = [];
  for (const r of arr) {
    const n = normalizeRole(r);
    if (n && !out.some((x) => x.id === n.id)) out.push(n);
  }
  return out.slice(0, 4);
}

/** Usulan cadangan bila pewawancara tidak mengirim `<peran>`: templat dari pack aktif lalu pack lain. */
export function fallbackRoles(pack: RolePack, all: RolePack[] = listRolePacks()): RoleChoice[] {
  const ordered = [pack, ...all.filter((p) => p.id !== pack.id)];
  const out: RoleChoice[] = [];
  for (const p of ordered)
    for (const r of p.roles) {
      if (out.length >= 3) return out;
      out.push({ id: r.id, title: r.title, summary: r.summary, missions: r.missions.slice(0, 3), approvals: r.approvals, pack: p.id, limits: p.limitations });
    }
  return out;
}

/** Pack yang terkait dengan sebuah peran: field `pack`, atau pack pemilik templat dengan id yang sama. */
export function rolePackFor(role: RoleChoice, all: RolePack[]): RolePack | undefined {
  if (role.pack) {
    const p = all.find((x) => x.id === role.pack);
    if (p) return p;
  }
  return all.find((p) => p.roles.some((r) => r.id === role.id));
}

/* ---------------- slot & kelengkapan ---------------- */

/** Babak efektif: slot pack ditambah slot dari pack peran yang dipilih (babak dengan nomor sama). */
export function effectiveStages(pack: RolePack, state: InterviewState, all: RolePack[] = listRolePacks()): StageView[] {
  const extraPacks = state.roles.chosen
    .map((r) => rolePackFor(r, all))
    .filter((p): p is RolePack => !!p && p.id !== pack.id);
  const opening = state.openingPack && state.openingPack !== pack.id ? all.find((p) => p.id === state.openingPack) : undefined;
  const firstN = Math.min(...pack.stages.map((s) => s.n));
  return pack.stages.map((s) => {
    // Babak pembuka sudah digali dengan slot pack pembuka; pack hasil pilihan peran berlaku mulai babak berikutnya.
    const base = opening && s.n === firstN ? (opening.stages.find((x) => x.n === s.n) ?? s) : s;
    const slots: Slot[] = [...base.slots];
    for (const ep of state.openingPack && s.n === firstN ? [] : extraPacks) {
      const same = ep.stages.find((x) => x.n === s.n);
      for (const sl of same?.slots ?? []) if (!slots.some((x) => x.id === sl.id)) slots.push(sl);
    }
    const withStatus = slots.map((sl) => ({ ...sl, status: state.slots[sl.id] ?? ("kurang" as SlotStatus) }));
    return { n: s.n, title: s.title, goal: s.goal, questions: s.questions, slots: withStatus, coverage: coverageOf(withStatus, state.estimates[String(s.n)]) };
  });
}

/** Persentase slot terisi dari slot yang tidak dilewati; tanpa slot memakai perkiraan pewawancara. */
export function coverageOf(slots: { status: SlotStatus }[], estimate?: number): number {
  if (slots.length === 0) return Math.round(estimate ?? 0);
  const counted = slots.filter((s) => s.status !== "lewati");
  if (counted.length === 0) return 100;
  return Math.round((100 * counted.filter((s) => s.status === "terisi").length) / counted.length);
}

export function missingRequired(stage: StageView | undefined): StageView["slots"] {
  return (stage?.slots ?? []).filter((s) => s.required && s.status === "kurang");
}

/** Terapkan pembaruan slot dari penanda; id yang tidak dikenal diabaikan. */
export function applySlotUpdates(state: InterviewState, known: Set<string>, updates: Trailer["slots"]): string[] {
  const applied: string[] = [];
  for (const u of updates) {
    if (!known.has(u.id)) continue;
    state.slots[u.id] = u.status;
    if (u.note) state.notes[u.id] = u.note.slice(0, 600);
    else if (u.status === "lewati") delete state.notes[u.id];
    applied.push(u.id);
  }
  return applied;
}

/* ---------------- blok status per giliran ---------------- */

function roleLine(r: RoleChoice): string {
  const parts = [`${r.title} (id ${r.id})`];
  if (r.summary) parts.push(r.summary);
  if (r.missions.length) parts.push(`misi: ${r.missions.join("; ")}`);
  if (r.approvals.length) parts.push(`wajib izin: ${r.approvals.join("; ")}`);
  if (r.limits?.length) parts.push(`belum bisa: ${r.limits.join("; ")}`);
  return `- ${parts.join(" — ")}`;
}

export interface StatusNotes {
  rejectedClose?: { stage: number; missing: string[]; noSummary?: boolean };
  skipped?: { id: string | null; hint: string | null };
  correction?: { previous: string };
}

/**
 * Blok konteks yang dikirim bersama setiap pesan pemilik. Server — bukan ingatan model — yang memegang
 * babak aktif, slot yang kurang, dan peran yang dipilih.
 */
export function statusBlock(stages: StageView[], stageN: number, state: InterviewState, notes: StatusNotes = {}): string {
  const lastN = Math.max(...stages.map((s) => s.n));
  const cur = stages.find((s) => s.n === stageN);
  const lines: string[] = ["<status>"];
  if (!cur || stageN > lastN) {
    lines.push("Semua babak sudah selesai. Jawab singkat; bila pemilik menambah info, catat dan tetap pakai penanda SLOT.");
  } else {
    lines.push(`Babak aktif: ${cur.n} — ${cur.title} (kelengkapan ${cur.coverage}%). Tujuan: ${cur.goal}`);
    lines.push("Slot babak ini:");
    for (const s of cur.slots) {
      const note = state.notes[s.id];
      lines.push(`- ${s.id} [${s.required ? "wajib" : "opsional"}] ${s.status} — ${s.question_hint}${note ? ` | catatan: ${note.slice(0, 160)}` : ""}`);
    }
    const miss = missingRequired(cur);
    lines.push(
      miss.length
        ? `Babak ini BELUM boleh ditutup. Slot wajib yang masih kurang: ${miss.map((s) => s.id).join(", ")}.`
        : "Semua slot wajib sudah terisi atau dilewati; babak boleh ditutup bila jawabannya sudah jelas.",
    );
  }
  if (state.update) lines.push("Ini wawancara \"Ajari lagi\" untuk persona yang sudah ada: fokus pada misi yang ingin ditambah atau diperbaiki.");
  if (state.roles.status === "dipilih" && state.roles.chosen.length) {
    lines.push("Peran Claudia yang dipilih pemilik (arahkan pertanyaan dan misi ke sini; bila jawaban melenceng, arahkan kembali dengan lembut):");
    for (const r of state.roles.chosen) lines.push(roleLine(r));
  } else if (state.roles.status === "menunggu") {
    lines.push("Usulan peran sudah dikirim dan menunggu pilihan pemilik. Bila pemilik memilih lewat teks, tulis [[PERAN:id,id]].");
    for (const r of state.roles.proposed) lines.push(roleLine(r));
  } else if (stageN > 1) {
    lines.push("Belum ada usulan peran. Usulkan 2–3 peran sekarang dengan blok <peran>.");
  }
  if (notes.rejectedClose?.missing.length)
    lines.push(
      `[Penolakan] Kamu mencoba menutup babak ${notes.rejectedClose.stage}, tetapi slot wajib ini masih kurang: ${notes.rejectedClose.missing.join(", ")}. Jangan tutup babak. Tulis ulang jawabanmu: cerminkan singkat, lalu ajukan SATU pertanyaan untuk slot yang kurang.`,
    );
  else if (notes.rejectedClose?.noSummary)
    lines.push(
      `[Penolakan] Kamu menutup babak ${notes.rejectedClose.stage} tanpa <ringkasan>. Tulis ulang jawabanmu lengkap dengan <ringkasan>...</ringkasan> dan [[BABAK_SELESAI:${notes.rejectedClose.stage}]].`,
    );
  const fresh = state.attachments.filter((a) => !a.noted);
  if (fresh.length)
    lines.push(
      `[Lampiran] Pemilik melampirkan contoh: ${fresh.map((a) => a.path).join(", ")}. Baca dengan tool Read, sebutkan singkat apa isinya, dan pakai untuk mengisi slot sumber data atau bentuk keluaran (sertakan path berkasnya di catatan slot).`,
    );
  if (notes.skipped)
    lines.push(
      `[Lewati] Pemilik memilih melewati pertanyaan${notes.skipped.hint ? ` tentang "${notes.skipped.hint}"` : ""}.${notes.skipped.id ? ` Slot ${notes.skipped.id} sudah ditandai lewati.` : " Tandai slot yang sedang kamu tanyakan dengan =lewati."} Jangan ulangi pertanyaan itu; lanjut ke slot berikutnya.`,
    );
  if (notes.correction)
    lines.push(
      `[Koreksi] Pemilik mengubah jawaban terakhirnya. Abaikan jawaban lama ("${notes.correction.previous.slice(0, 400)}") beserta tanggapanmu atasnya; pakai jawaban baru di bawah.`,
    );
  lines.push("</status>");
  return lines.join("\n");
}
