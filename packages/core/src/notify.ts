import { logger } from "./log.js";

export interface ApprovalNotice {
  id: number;
  personaId: string;
  action: string;
  summary: string;
  preview?: string;
  expiresAt: string;
}

/** Satu kanal pemberitahuan (Telegram, WhatsApp, dll). */
export interface Channel {
  readonly name: string;
  /** kirim ke pemilik (semua penerima di allowlist kanal ini) */
  notifyOwner(text: string): Promise<void>;
  /** balas ke percakapan tertentu; chatRef = "<channel>:<sender>" */
  reply(sender: string, text: string): Promise<void>;
  approval(notice: ApprovalNotice): Promise<void>;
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
  async owner(text: string): Promise<void> {
    if (channels.size === 0) logger().info({ text }, "pemberitahuan (tanpa kanal chat)");
    await Promise.all([...channels.values()].map((c) => safe(c.name, () => c.notifyOwner(text))));
  },
  async reply(chatRef: string, text: string): Promise<void> {
    const idx = chatRef.indexOf(":");
    const name = chatRef.slice(0, idx);
    const sender = chatRef.slice(idx + 1);
    const c = channels.get(name);
    if (!c) {
      logger().warn({ chatRef }, "kanal untuk balasan tidak aktif");
      return;
    }
    await safe(name, () => c.reply(sender, text));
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
