import {
  type DB, type Config, enqueueRun, listRuns, listApprovals, listPersonaIds, loadPersona,
  kvGet, PAUSE_KEY, nowIso, audit, describeCron, jobRunPrompt, addMemory, forgetMatching, guessMemoryKind, editCustomerDraft,
  BANTUAN, P, K, STATUS_CHAT, statusTeks, namaPeran, judulMisi, judulRun, energiSekarang,
} from "@claudia/core";
import type { Worker } from "@claudia/core";
import { askApprove, confirmApprove, rejectFromChat, pendingList, prepareAgainFromChat } from "./keputusan.js";
import { photoCommand } from "./foto.js";

/**
 * Logika chat yang sama untuk semua kanal (Telegram, WhatsApp).
 * Kanal hanya bertugas menerima teks dan mengirim balasan.
 */
export interface ChatDeps {
  db: DB;
  config: () => Config;
  worker: Worker;
}

export function personaForSender(deps: ChatDeps, channel: string, sender: string): string | undefined {
  const row = deps.db.prepare("SELECT persona_id FROM chats WHERE channel = ? AND sender = ?").get(channel, sender) as
    | { persona_id: string | null }
    | undefined;
  const ids = listPersonaIds();
  if (row?.persona_id && ids.includes(row.persona_id)) return row.persona_id;
  const def = deps.config().owner.defaultPersona;
  if (def && ids.includes(def)) return def;
  return ids[0];
}

function setPersona(deps: ChatDeps, channel: string, sender: string, personaId: string): void {
  deps.db
    .prepare(
      `INSERT INTO chats(channel, sender, persona_id, session_id, updated_at) VALUES (?,?,?,NULL,?)
       ON CONFLICT(channel, sender) DO UPDATE SET persona_id = excluded.persona_id, session_id = NULL, updated_at = excluded.updated_at`,
    )
    .run(channel, sender, personaId, nowIso());
}

/** Bantuan chat (satu sumber: pesan.ts). */
export const HELP = BANTUAN;

/**
 * Balasan teks gaya WhatsApp menjadi perintah: "setuju 12", "tolak 12 alasan", "ya 483920" (kode konfirmasi),
 * "siapkan 12", "simpan 3", "kerjakan 3". Berlaku di semua kanal supaya petunjuk di kartu sama.
 */
export function normalizeChatText(text: string): string {
  const t = text.trim();
  return t
    .replace(/^ya\s+(\d{6})\s*$/i, "/ya $1")
    .replace(/^ya\s+#?(\d{1,5})\s*$/i, "/setuju $1")
    .replace(/^setuju\s+#?(\d+)/i, "/setuju $1")
    .replace(/^(tolak|tidak)\s+#?(\d+)/i, "/tolak $2")
    .replace(/^(siapkan|simpan|kerjakan)\s+#?(\d+)\s*$/i, "/$1 $2");
}

/** Perintah lama tetap jalan, tetapi tidak ditampilkan di bantuan. */
const ALIASES: Record<string, string> = {
  "/start": "/bantuan", "/help": "/bantuan",
  "/jobs": "/misi",
  "/run": "/jalankan",
  "/approve": "/setuju",
  "/reject": "/tolak", "/tidak": "/tolak",
  "/persona": "/peran",
  "/stop": "/hentikan",
};

/** Proses satu pesan. Mengembalikan teks balasan segera (hasil misi menyusul lewat notifier). */
export function handleMessage(deps: ChatDeps, channel: string, sender: string, text: string): string {
  const { db } = deps;
  const t = normalizeChatText(text);
  if (!t) return P.kosong;
  const remembered = memoryCommand(deps, channel, sender, t);
  if (remembered !== null) return remembered;
  const [cmdRaw, ...rest] = t.split(/\s+/);
  const raw = cmdRaw!.toLowerCase().replace(/@\w+$/, "");
  const cmd = ALIASES[raw] ?? raw;
  const arg = rest.join(" ").trim();

  switch (cmd) {
    case "/ubah": {
      const match = arg.match(/^#?(\d+)\s+([\s\S]+)$/);
      if (!match) return P.formatUbah;
      try {
        editCustomerDraft(db, Number(match[1]), match[2]!);
        return P.drafDiubah(match[1]!, match[2]!);
      } catch (e) {
        return P.gagal((e as Error).message);
      }
    }
    case "/bantuan":
      return HELP;
    case "/status": {
      const pid = personaForSender(deps, channel, sender);
      return statusTeks({
        dijeda: kvGet(db, PAUSE_KEY) ?? null,
        peran: pid ? namaPeran(db, pid) : null,
        menunggu: listApprovals(db, "pending", 10).map((a) => ({ id: a.id, action: a.action })),
        terakhir: listRuns(db, { limit: 5 }).map((r) => ({ judul: judulRun(db, r), status: STATUS_CHAT[r.status] ?? r.status })),
        energi: energiSekarang(db, deps.config()),
      });
    }
    case "/peran": {
      const ids = listPersonaIds();
      const cur = personaForSender(deps, channel, sender);
      const label = (id: string) => (id === cur ? `*${namaPeran(db, id)}*` : namaPeran(db, id));
      if (!arg) return P.peranDaftar(ids.map(label));
      const want = arg.toLowerCase();
      const hit = ids.find((id) => id === want || namaPeran(db, id).toLowerCase() === want);
      if (!hit) return P.peranTidakAda(arg, ids.map((id) => namaPeran(db, id)));
      setPersona(deps, channel, sender, hit);
      return P.peranAktif(namaPeran(db, hit));
    }
    case "/baru": {
      db.prepare("UPDATE chats SET session_id = NULL WHERE channel = ? AND sender = ?").run(channel, sender);
      return P.obrolanBaru;
    }
    case "/misi": {
      const pid = personaForSender(deps, channel, sender);
      if (!pid) return P.belumAdaPeran;
      const rows = db.prepare("SELECT id, cron, enabled FROM jobs WHERE persona_id = ? ORDER BY id").all(pid) as { id: string; cron: string | null; enabled: number }[];
      return P.misiDaftar(
        namaPeran(db, pid),
        rows.map((r) => P.misiBaris(r.id, judulMisi(pid, r.id), r.cron ? describeCron(r.cron) : "dijalankan saat diminta", !!r.enabled)),
      );
    }
    case "/jalankan": {
      const pid = personaForSender(deps, channel, sender);
      if (!pid) return P.belumAdaPeran;
      if (!arg) return P.formatJalankan;
      const spec = loadPersona(pid);
      const want = arg.toLowerCase();
      const job = spec.jobs.find((j) => j.id === want || j.title.trim().toLowerCase() === want);
      if (!job) return P.misiTidakAda(arg);
      enqueueRun(db, {
        personaId: pid,
        jobId: job.id,
        source: "chat",
        prompt: jobRunPrompt(job),
        priority: 80,
        chatRef: `${channel}:${sender}`,
        maxRetries: deps.config().runs.maxRetries,
      });
      return P.misiDiantre(job.title || job.id);
    }
    case "/keputusan":
      return pendingList(deps);
    case "/setuju": {
      const m = arg.match(/^#?(\d+)\s*([\s\S]*)$/);
      if (!m) return K.formatSetuju;
      return askApprove(deps, channel, sender, Number(m[1]), m[2]?.trim() || undefined, { typed: true }).text;
    }
    case "/ya": {
      if (!/^\d{6}$/.test(arg)) return K.kodeSalah;
      return confirmApprove(deps, channel, sender, arg);
    }
    case "/tolak": {
      const m = arg.match(/^#?(\d+)\s*([\s\S]*)$/);
      if (!m) return K.formatSetuju.replace("/setuju", "/tolak");
      return rejectFromChat(deps, channel, sender, Number(m[1]), m[2]?.trim() || undefined);
    }
    case "/siapkan": {
      const id = Number(arg.replace("#", ""));
      if (!Number.isInteger(id) || id <= 0) return K.formatSiapkan;
      return prepareAgainFromChat(deps, channel, sender, id);
    }
    case "/simpan":
    case "/kerjakan":
      return photoCommand(deps, channel, sender, cmd === "/simpan" ? "simpan" : "kerjakan", arg);
    case "/hentikan": {
      const id = Number(arg.replace("#", ""));
      if (!id) return P.formatHentikan;
      return deps.worker.cancel(id) ? P.dihentikan(id) : P.tidakBisaDihentikan(id);
    }
  }

  if (cmd.startsWith("/")) return P.tidakDikenal(HELP);

  const pid = personaForSender(deps, channel, sender);
  if (!pid) return P.belumAdaPeran;
  const chat = db.prepare("SELECT session_id, updated_at FROM chats WHERE channel = ? AND sender = ?").get(channel, sender) as
    | { session_id: string | null; updated_at: string }
    | undefined;
  if (!chat) setPersona(deps, channel, sender, pid);
  // Lanjutkan sesi Claude yang sama hanya bila obrolan masih hangat; lewat dari itu mulai baru + ringkasan ingatan (ADR-13).
  let resume = chat?.session_id ?? null;
  if (resume && Date.now() - Date.parse(chat!.updated_at) > deps.config().memory.chatResumeHours * 3_600_000) {
    resume = null;
    db.prepare("UPDATE chats SET session_id = NULL WHERE channel = ? AND sender = ?").run(channel, sender);
  }
  const run = enqueueRun(db, {
    personaId: pid,
    source: "chat",
    prompt: t,
    priority: 80,
    chatRef: `${channel}:${sender}`,
    resumeSessionId: resume,
    maxRetries: 1,
  });
  audit(db, `${channel}:${sender}`, "chat.message", String(run.id));
  return P.sedangDikerjakan(namaPeran(db, pid));
}

const MEMORY_SLASH = /^\/(ingat|lupakan)(?:@\w+)?\s+(semua\s+)?(?:tentang\s+)?([\s\S]+)$/i;
const MEMORY_TEXT = /^(ingat|lupakan)(\s+semua)?(?:\s+tentang)?\s*:\s*([\s\S]+)$/i;

/**
 * "ingat: …" / "ingat semua: …" / "lupakan: …" (juga /ingat, /lupakan). Teks biasa wajib memakai titik dua supaya
 * kalimat seperti "ingat besok ada rapat?" tetap dikerjakan persona. null = bukan perintah ingatan.
 */
export function memoryCommand(deps: ChatDeps, channel: string, sender: string, text: string): string | null {
  const m = text.match(MEMORY_SLASH) ?? text.match(MEMORY_TEXT);
  if (!m) return null;
  const verb = m[1]!.toLowerCase();
  const all = !!m[2];
  const body = m[3]!.trim();
  const actor = `${channel}:${sender}`;
  const pid = personaForSender(deps, channel, sender);
  if (!all && !pid) return P.ingatButuhPeran;
  try {
    if (verb === "ingat") {
      addMemory(deps.db, {
        scope: all ? "owner" : "persona",
        personaId: all ? null : pid,
        kind: guessMemoryKind(body),
        text: body,
        source: "pemilik",
        pinned: true,
        actor,
      });
      return all ? P.ingatSemua(body) : P.ingatPeran(namaPeran(deps.db, pid!), body);
    }
    const n = forgetMatching(deps.db, body, { personaId: all ? null : pid, actor });
    return n ? P.dilupakan(n, body) : P.tidakAdaIngatan(body);
  } catch (e) {
    return P.gagal((e as Error).message);
  }
}
