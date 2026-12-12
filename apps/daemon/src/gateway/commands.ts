import {
  type DB, type Config, enqueueRun, listRuns, listApprovals, decideApproval, listPersonaIds, loadPersona,
  STATUS_LABEL, kvGet, PAUSE_KEY, nowIso, audit, describeCron, jobRunPrompt, addMemory, forgetMatching, guessMemoryKind, editCustomerDraft,
} from "@claudia/core";
import type { Worker } from "@claudia/core";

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

export const HELP = [
  "Perintah Claudia:",
  "/status — ringkasan hari ini",
  "/persona — lihat persona; /persona <id> — ganti persona aktif",
  "/jobs — daftar misi persona aktif",
  "/run <misi> — jalankan misi sekarang",
  "/approve <id> [catatan] — setujui; /reject <id> [catatan] — tolak",
  "/ubah <id> <balasan baru> — ubah draf pelanggan sebelum disetujui",
  "/stop <nomor> — hentikan misi berjalan",
  "/baru — mulai percakapan baru (lupakan konteks obrolan)",
  "ingat: <hal> — ingat untuk persona aktif; ingat semua: <hal> — untuk semua persona",
  "lupakan: <hal> — hapus ingatan tentang hal itu",
  "Pesan biasa akan dikerjakan oleh persona aktif.",
].join("\n");

/** Proses satu pesan. Mengembalikan teks balasan segera (hasil run menyusul lewat notifier). */
export function handleMessage(deps: ChatDeps, channel: string, sender: string, text: string): string {
  const { db } = deps;
  const t = text.trim();
  if (!t) return "Pesan kosong.";
  const remembered = memoryCommand(deps, channel, sender, t);
  if (remembered !== null) return remembered;
  const [cmdRaw, ...rest] = t.split(/\s+/);
  const cmd = cmdRaw!.toLowerCase().replace(/@\w+$/, "");
  const arg = rest.join(" ").trim();

  switch (cmd) {
    case "/ubah": {
      const match = arg.match(/^#?(\d+)\s+([\s\S]+)$/);
      if (!match) return "Format: /ubah <nomor keputusan> <balasan baru>";
      try {
        editCustomerDraft(db, Number(match[1]), match[2]!);
        return `Draf #${match[1]} diperbarui: ${match[2]}\nPeriksa lalu balas /approve ${match[1]} atau /reject ${match[1]}.`;
      } catch (e) {
        return `Gagal: ${(e as Error).message}`;
      }
    }
    case "/start":
    case "/help":
    case "/bantuan":
      return HELP;
    case "/status": {
      const paused = kvGet(db, PAUSE_KEY);
      const pend = listApprovals(db, "pending", 10);
      const recent = listRuns(db, { limit: 5 });
      return [
        paused ? `⚠️ Otomasi dijeda: ${paused}` : "✅ Otomasi berjalan.",
        `Persona aktif: ${personaForSender(deps, channel, sender) ?? "(belum ada)"}`,
        `Keputusan menunggu: ${pend.length}${pend.length ? " — " + pend.map((a) => `#${a.id} ${a.action}`).join("; ") : ""}`,
        "Misi terakhir:",
        ...recent.map((r) => `#${r.id} ${r.job_id ?? r.source} — ${STATUS_LABEL[r.status]}`),
      ].join("\n");
    }
    case "/persona": {
      const ids = listPersonaIds();
      if (!arg) {
        const cur = personaForSender(deps, channel, sender);
        return `Persona: ${ids.map((i) => (i === cur ? `*${i}*` : i)).join(", ") || "(belum ada)"}\nGanti: /persona <id>`;
      }
      if (!ids.includes(arg)) return `Persona "${arg}" tidak ada. Pilihan: ${ids.join(", ")}`;
      setPersona(deps, channel, sender, arg);
      return `Persona aktif sekarang: ${arg}. Percakapan dimulai baru.`;
    }
    case "/baru": {
      db.prepare("UPDATE chats SET session_id = NULL WHERE channel = ? AND sender = ?").run(channel, sender);
      return "Oke, percakapan baru dimulai.";
    }
    case "/jobs": {
      const pid = personaForSender(deps, channel, sender);
      if (!pid) return "Belum ada persona.";
      const spec = loadPersona(pid);
      const rows = db.prepare("SELECT id, cron, enabled FROM jobs WHERE persona_id = ?").all(pid) as { id: string; cron: string | null; enabled: number }[];
      return (
        `Otomasi ${spec.name}:\n` +
        rows.map((r) => `• ${r.id} — ${r.cron ? describeCron(r.cron) : "manual"}${r.enabled ? "" : " (nonaktif)"}`).join("\n")
      );
    }
    case "/run": {
      const pid = personaForSender(deps, channel, sender);
      if (!pid) return "Belum ada persona.";
      const spec = loadPersona(pid);
      const job = spec.jobs.find((j) => j.id === arg);
      if (!job) return `Misi "${arg}" tidak ada. Lihat /jobs.`;
      const r = enqueueRun(db, {
        personaId: pid,
        jobId: job.id,
        source: "chat",
        prompt: jobRunPrompt(job),
        priority: 80,
        chatRef: `${channel}:${sender}`,
        maxRetries: deps.config().runs.maxRetries,
      });
      return `⏳ Misi ${job.id} diantre (#${r.id}).`;
    }
    case "/approve":
    case "/setuju":
    case "/reject":
    case "/tolak": {
      const m = arg.match(/^#?(\d+)\s*(.*)$/s);
      if (!m) return "Format: /approve <id> [catatan]";
      const decision = cmd === "/approve" || cmd === "/setuju" ? "approved" : "rejected";
      try {
        const r = decideApproval(db, Number(m[1]), decision, `${channel}:${sender}`, m[2] || undefined);
        return decision === "approved"
          ? `✅ Keputusan #${m[1]} disetujui.${r.resumeRunId ? ` Dikerjakan sebagai misi #${r.resumeRunId}.` : ""}`
          : `🚫 Keputusan #${m[1]} ditolak.`;
      } catch (e) {
        return `Gagal: ${(e as Error).message}`;
      }
    }
    case "/stop": {
      const id = Number(arg.replace("#", ""));
      if (!id) return "Format: /stop <nomor misi>";
      return deps.worker.cancel(id) ? `Misi #${id} dihentikan.` : `Misi #${id} tidak bisa dihentikan.`;
    }
  }

  if (cmd.startsWith("/")) return `Perintah tidak dikenal.\n\n${HELP}`;

  const pid = personaForSender(deps, channel, sender);
  if (!pid) return "Belum ada persona. Buka web UI Claudia untuk interview dulu.";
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
  return `⏳ Sedang dikerjakan (#${run.id}, persona ${pid})…`;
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
  if (!all && !pid) return "Belum ada persona. Pakai \"ingat semua: …\" atau buat persona dulu di web UI.";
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
      return all ? `🧠 Diingat untuk semua persona: ${body}` : `🧠 Diingat untuk persona ${pid}: ${body}`;
    }
    const n = forgetMatching(deps.db, body, { personaId: all ? null : pid, actor });
    return n ? `🧹 ${n} ingatan tentang "${body}" dilupakan.` : `Tidak ada ingatan yang cocok dengan "${body}".`;
  } catch (e) {
    return `Gagal: ${(e as Error).message}`;
  }
}
