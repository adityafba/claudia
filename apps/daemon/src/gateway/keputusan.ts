import crypto from "node:crypto";
import {
  getApproval, decideApproval, listApprovals, prepareAgain, muatDiChat, tautanKeputusan, waktuKira, namaPeran, judulRun,
  K, P, type ApprovalRow,
} from "@claudia/core";
import type { ChatDeps } from "./commands.js";

/**
 * Keputusan dari chat (E4). Menyetujui SELALU dua langkah: langkah pertama hanya membuat kode konfirmasi
 * berumur pendek yang terikat pada chat dan nomor keputusan; baru kode itu (tombol "Ya, setujui" di Telegram atau
 * balasan "ya <kode>") yang memanggil decideApproval. Penegakannya di sini, bukan di tampilan tombol.
 * Keputusan yang isinya tidak muat utuh di satu pesan tidak bisa disetujui dari chat sama sekali.
 */

export const CONFIRM_TTL_MS = 2 * 60_000;

interface Pending {
  approvalId: number;
  chat: string;
  note?: string;
  expiresAt: number;
}

const pending = new Map<string, Pending>();

function purge(now: number): void {
  for (const [token, p] of pending) if (p.expiresAt <= now) pending.delete(token);
}

/** Kode 6 angka (mudah diketik di HP), sekali pakai, berlaku CONFIRM_TTL_MS, satu kode aktif per chat+keputusan. */
export function issueConfirm(chat: string, approvalId: number, note?: string, now = Date.now()): string {
  purge(now);
  dropConfirm(chat, approvalId);
  let token: string;
  do token = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  while (pending.has(token));
  pending.set(token, { approvalId, chat, note, expiresAt: now + CONFIRM_TTL_MS });
  return token;
}

/** Ambil (dan hanguskan) kode. null bila tidak ada, sudah lewat, milik chat lain, atau untuk keputusan lain. */
export function takeConfirm(chat: string, token: string, approvalId?: number, now = Date.now()): Pending | null {
  const p = pending.get(token);
  if (!p || p.chat !== chat || (approvalId !== undefined && p.approvalId !== approvalId)) return null;
  pending.delete(token);
  return p.expiresAt > now ? p : null;
}

export function dropConfirm(chat: string, approvalId: number): void {
  for (const [token, p] of pending) if (p.chat === chat && p.approvalId === approvalId) pending.delete(token);
}

/** Keputusan boleh disetujui dari chat bila seluruh isinya terlihat di chat. */
export function chatApprovable(a: Pick<ApprovalRow, "action" | "summary" | "preview_json">): boolean {
  try {
    // Draf pelanggan dipecah ke beberapa pesan (customerApprovalParts), jadi selalu terlihat utuh.
    if (JSON.parse(a.preview_json ?? "null")?.tool === "customer_reply") return true;
  } catch {
    /* pratinjau bukan JSON */
  }
  return muatDiChat({ action: a.action, summary: a.summary, preview: a.preview_json ?? undefined });
}

export type AskResult = { ok: true; token: string; approval: ApprovalRow; text: string } | { ok: false; text: string };

/** Langkah pertama "setujui": periksa keputusan, lalu terbitkan kode konfirmasi. */
export function askApprove(deps: ChatDeps, channel: string, sender: string, id: number, note?: string, o: { typed?: boolean } = {}): AskResult {
  const a = getApproval(deps.db, id);
  if (!a) return { ok: false, text: K.tidakAda(id) };
  if (a.status === "expired" || (a.status === "pending" && Date.parse(a.expires_at) <= Date.now())) return { ok: false, text: K.hangus(id) };
  if (a.status !== "pending") return { ok: false, text: K.sudahDijawab(id) };
  if (!chatApprovable(a)) return { ok: false, text: K.terlaluPanjang(id, tautanKeputusan(deps.config().daily.webUrl, id)) };
  const token = issueConfirm(`${channel}:${sender}`, id, note);
  return { ok: true, token, approval: a, text: o.typed ? K.yakinKetik(id, a.action, token) : K.yakin(id, a.action) };
}

/** Langkah kedua: kode harus cocok, belum lewat, dan dari chat yang sama. */
export function confirmApprove(deps: ChatDeps, channel: string, sender: string, token: string, approvalId?: number): string {
  const p = takeConfirm(`${channel}:${sender}`, token.trim(), approvalId);
  if (!p) return K.kodeSalah;
  const a = getApproval(deps.db, p.approvalId);
  if (!a) return K.tidakAda(p.approvalId);
  if (!chatApprovable(a)) return K.terlaluPanjang(a.id, tautanKeputusan(deps.config().daily.webUrl, a.id));
  try {
    decideApproval(deps.db, a.id, "approved", `${channel}:${sender}`, p.note);
    return K.disetujui(a.id);
  } catch (e) {
    return P.gagal((e as Error).message);
  }
}

export function rejectFromChat(deps: ChatDeps, channel: string, sender: string, id: number, note?: string): string {
  dropConfirm(`${channel}:${sender}`, id);
  try {
    decideApproval(deps.db, id, "rejected", `${channel}:${sender}`, note);
    return K.ditolak(id);
  } catch (e) {
    return P.gagal((e as Error).message);
  }
}

export function pendingList(deps: ChatDeps): string {
  const tz = deps.config().timezone;
  return K.daftar(
    listApprovals(deps.db, "pending", 20)
      .reverse()
      .map((a) => ({ id: a.id, action: a.action, peran: namaPeran(deps.db, a.persona_id), hangus: waktuKira(new Date(a.expires_at), tz) })),
  );
}

/** "Siapkan lagi" untuk keputusan yang hangus (D3): misi baru fase normal, tidak pernah mengulang run fase approved. */
export function prepareAgainFromChat(deps: ChatDeps, channel: string, sender: string, id: number): string {
  const r = prepareAgain(deps.db, id, { by: `${channel}:${sender}`, chatRef: `${channel}:${sender}`, maxRetries: deps.config().runs.maxRetries });
  if (r.ok) return K.disiapkan(judulRun(deps.db, r.run));
  if (r.reason === "belum-hangus") return K.belumHangus(id);
  if (r.reason === "sudah") return K.sudahDisiapkan(id);
  if (r.reason === "pelanggan") return K.tidakBisaDisiapkan(id);
  return K.tidakAda(id);
}
