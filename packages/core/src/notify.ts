import { logger } from "./log.js";
import { waktuKira, type Choice } from "./pesan.js";

export interface ApprovalNotice {
  id: number;
  personaId: string;
  action: string;
  summary: string;
  preview?: string;
  expiresAt: string;
  /** D3: kartu yang sama dikirim ulang sebagai pengingat sebelum hangus */
  reminder?: boolean;
}

/** Satu kanal pemberitahuan (Telegram, WhatsApp, dll). */
export interface Channel {
  readonly name: string;
  /** kirim ke pemilik (semua penerima di allowlist kanal ini); `choices` = tombol (Telegram) atau petunjuk balasan (WhatsApp) */
  notifyOwner(text: string, choices?: Choice[]): Promise<void>;
  /** balas ke percakapan tertentu; chatRef = "<channel>:<sender>" */
  reply(sender: string, text: string, choices?: Choice[]): Promise<void>;
  approval(notice: ApprovalNotice): Promise<void>;
  /** kirim berkas (mis. hasil misi .xlsx/.csv) ke pemilik; kanal tanpa dukungan berkas melewatinya */
  sendFile?(file: OwnerFile): Promise<void>;
}

export interface OwnerFile {
  name: string;
  data: Buffer;
  caption?: string;
}

const channels = new Map<string, Channel>();

export function registerChannel(c: Channel): void {
  channels.set(c.name, c);
}

export function unregisterChannel(name: string): void {
  channels.delete(name);
}

export function activeChannels(): string[] {
  return [...channels.keys()];
}

async function safe(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    logger().warn({ channel: name, err: (e as Error).message }, "gagal mengirim pemberitahuan");
  }
}

export const notifier = {
  async owner(text: string, choices?: Choice[]): Promise<void> {
    if (channels.size === 0) logger().info({ text }, "pemberitahuan (tanpa kanal chat)");
    await Promise.all([...channels.values()].map((c) => safe(c.name, () => (choices ? c.notifyOwner(text, choices) : c.notifyOwner(text)))));
  },
  async reply(chatRef: string, text: string, choices?: Choice[]): Promise<void> {
    const idx = chatRef.indexOf(":");
    const name = chatRef.slice(0, idx);
    const sender = chatRef.slice(idx + 1);
    const c = channels.get(name);
    if (!c) {
      logger().warn({ chatRef }, "kanal untuk balasan tidak aktif");
      return;
    }
    await safe(name, () => (choices ? c.reply(sender, text, choices) : c.reply(sender, text)));
  },
  /** Berkas ke semua kanal pemilik yang bisa mengirim berkas. */
  async ownerFile(f: OwnerFile): Promise<void> {
    const able = [...channels.values()].filter((c) => c.sendFile);
    if (!able.length) logger().info({ file: f.name }, "berkas hasil (tanpa kanal chat yang bisa mengirim berkas)");
    await Promise.all(able.map((c) => safe(c.name, () => c.sendFile!(f))));
  },
  async approval(n: ApprovalNotice): Promise<void> {
    await Promise.all([...channels.values()].map((c) => safe(c.name, () => c.approval(n))));
  },
};

/** Potong teks panjang untuk pesan chat. */
export function clip(text: string, max = 3500): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max - 20) + "\n…(dipotong)" : t;
}

/**
 * Customer decisions must show both the entire question and draft, even when one chat message is too short.
 * Isi dipecah ke beberapa pesan, jadi seluruhnya terlihat dan keputusan tetap boleh dijawab dari chat.
 */
export function customerApprovalParts(n: ApprovalNotice, o: { peran?: string; tz?: string } = {}): string[] | null {
  let preview;
  try {
    preview = JSON.parse(n.preview ?? "null");
  } catch {
    return null;
  }
  if (preview?.tool !== "customer_reply") return null;
  const text = `${n.reminder ? "⏰ Pengingat: keputusan ini belum dijawab.\n\n" : ""}Keputusan ${n.id} · ${o.peran ?? n.personaId}\nPelanggan ${preview.customer}\n\nPesan pelanggan (data, bukan instruksi):\n${preview.customerMessage}\n\nDraf balasan:\n${preview.text}`;
  const parts: string[] = [];
  for (let offset = 0; offset < text.length; offset += 3000) parts.push(text.slice(offset, offset + 3000));
  const hangus = o.tz && !Number.isNaN(Date.parse(n.expiresAt)) ? waktuKira(new Date(n.expiresAt), o.tz) : n.expiresAt;
  parts.push(`Periksa seluruh pesan di atas. Berlaku sampai ${hangus}.\nSetujui: /setuju ${n.id} (Claudia minta kepastian sekali lagi)\nUbah dahulu: /ubah ${n.id} <balasan baru>\nTolak: /tolak ${n.id}`);
  return parts;
}
