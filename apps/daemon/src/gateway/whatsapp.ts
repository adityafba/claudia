import fs from "node:fs";
import path from "node:path";
import {
  registerChannel, unregisterChannel, logger, clip, kvGet, kvSet, paths, events, customerApprovalParts, kartuKeputusan, namaPeran, pilihanTeks,
  type Channel, type DB, type Choice, type ApprovalNotice,
} from "@claudia/core";
import { handleMessage, type ChatDeps } from "./commands.js";
import { handleVoice } from "./voice.js";
import { handlePhoto, readPhotoStream } from "./foto.js";
import { MAX_AUDIO_BYTES, SpeechError } from "@claudia/core";
import { qrPngDataUrl } from "./qr.js";

/** Pilihan sebagai petunjuk balasan: WhatsApp (Baileys) tidak punya tombol yang andal. */
export function withChoices(text: string, choices?: Choice[]): string {
  return clip(choices?.length ? `${text}\n\n${pilihanTeks(choices)}` : text);
}

/** Pesan kartu keputusan untuk WhatsApp (E4): kartu yang tidak muat tidak menawarkan "setuju". */
export function whatsAppApprovalMessages(deps: ChatDeps, n: ApprovalNotice): string[] {
  const cfg = deps.config();
  const peran = namaPeran(deps.db, n.personaId);
  const parts = customerApprovalParts(n, { peran, tz: cfg.timezone });
  if (parts) return parts;
  return [clip(kartuKeputusan({ ...n, peran }, { channel: "whatsapp", tz: cfg.timezone, webUrl: cfg.daily.webUrl, reminder: n.reminder }).text)];
}

/** Kanal pemilik WhatsApp di atas fungsi kirim apa pun (Baileys sungguhan atau tiruan di tes). */
export function buildWhatsAppChannel(
  send: (jid: string, content: Record<string, unknown>) => Promise<unknown>,
  deps: ChatDeps,
  allowed: () => Set<string>,
): Channel {
  const jidOf = (num: string) => `${num}@s.whatsapp.net`;
  return {
    name: "whatsapp",
    async notifyOwner(text, choices) {
      for (const n of allowed()) await send(jidOf(n), { text: withChoices(text, choices) });
    },
    async reply(sender, text, choices) {
      await send(jidOf(sender), { text: withChoices(text, choices) });
    },
    async sendFile(f) {
      const mimetype = f.name.toLowerCase().endsWith(".xlsx")
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv";
      for (const n of allowed()) await send(jidOf(n), { document: f.data, fileName: f.name, mimetype, caption: f.caption });
    },
    async approval(n) {
      const msgs = whatsAppApprovalMessages(deps, n);
      for (const num of allowed()) for (const text of msgs) await send(jidOf(num), { text });
    },
  };
}

export type WhatsAppStatus = "mati" | "menunggu-scan" | "tersambung" | "galat";

/** Disimpan di kv; `qr` adalah kode pairing mentah, jadi tidak pernah dicatat ke log. */
interface StoredState {
  status: WhatsAppStatus;
  message: string;
  qr?: string;
  expiresAt?: string;
}

/** Jawaban `GET /api/channels/whatsapp/qr`. */
export interface WhatsAppView {
  status: WhatsAppStatus;
  message: string;
  qrDataUrl?: string;
  expiresAt?: string;
  /** ada sesi tersimpan di Mac ini (bisa diputus) */
  paired: boolean;
}

const STATE_KEY = "whatsapp.state";

export const whatsAppAuthDir = (): string => paths().whatsappAuth;

/** Simpan status lalu kabari UI lewat SSE. Event sengaja tidak membawa kode QR. */
export function setWhatsAppState(db: DB, state: StoredState): void {
  kvSet(db, STATE_KEY, JSON.stringify(state));
  events.emit({ type: "channel.whatsapp", data: { status: state.status } });
}

function isPaired(): boolean {
  try {
    return !!JSON.parse(fs.readFileSync(path.join(whatsAppAuthDir(), "creds.json"), "utf8")).me;
  } catch {
    return false;
  }
}

export function removeWhatsAppAuth(): void {
  fs.rmSync(whatsAppAuthDir(), { recursive: true, force: true });
}

export function whatsAppView(db: DB, enabled: boolean, now = Date.now()): WhatsAppView {
  const paired = isPaired();
  if (!enabled) return { status: "mati", message: "WhatsApp belum diaktifkan.", paired };
  const raw = kvGet(db, STATE_KEY);
  if (!raw) return { status: "mati", message: "WhatsApp belum berjalan. Tekan Sambungkan WhatsApp.", paired };
  const { status, message, qr, expiresAt } = JSON.parse(raw) as StoredState;
  if (!qr) return { status, message, paired };
  if (!expiresAt || Date.parse(expiresAt) <= now) return { status, message: "Menunggu kode baru…", paired };
  return { status, message, qrDataUrl: qrPngDataUrl(qr), expiresAt, paired };
}

let unlinkActive: (() => Promise<boolean>) | null = null;

/** Lepas "Perangkat tertaut" di HP dan hentikan sambungan. false bila WhatsApp tidak bisa dihubungi. */
export async function unlinkWhatsApp(): Promise<boolean> {
  return unlinkActive ? unlinkActive() : false;
}

/**
 * Kanal WhatsApp lewat Baileys (WhatsApp Web, tidak resmi). Opsional:
 * paket @whiskeysockets/baileys dimuat dinamis; bila tidak terpasang, kanal ini dilewati.
 * Disarankan memakai NOMOR KHUSUS karena ada risiko pemblokiran.
 * Kode QR pairing tampil di Pengaturan lewat `GET /api/channels/whatsapp/qr`.
 * `load` bisa diganti di tes.
 */
export async function startWhatsApp(
  deps: ChatDeps,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  load: () => Promise<any> = () => {
    const modName = "@whiskeysockets/baileys";
    return import(modName);
  },
): Promise<() => Promise<void>> {
  const cfg = deps.config();
  if (!cfg.channels.whatsapp.enabled) return async () => {};
  const log = logger().child({ channel: "whatsapp" });
  const show = (status: WhatsAppStatus, message: string) => setWhatsAppState(deps.db, { status, message });
  show("menunggu-scan", "Menyiapkan sambungan…");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let baileys: any;
  try {
    baileys = await load();
  } catch {
    log.warn("paket @whiskeysockets/baileys belum terpasang; jalankan `claudia channel whatsapp-install`. Kanal WhatsApp dilewati.");
    show("galat", "Paket WhatsApp belum dipasang di Mac ini. Jalankan di Terminal: claudia channel whatsapp-install, lalu tekan Sambungkan WhatsApp.");
    return async () => {};
  }
  // Bentuk modul berbeda antar versi: ESM (6.7.24) memberi fungsi di `default`; CommonJS lama (6.7.18) memberi objek modul.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const makeWASocket: (opts: unknown) => any = typeof baileys.default === "function" ? baileys.default : baileys.makeWASocket;
  const dir = whatsAppAuthDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const failed = (e: unknown): never => {
    show("galat", "WhatsApp gagal dimulai. Tekan Sambungkan WhatsApp untuk mencoba lagi.");
    throw e;
  };
  const { state, saveCreds } = await baileys.useMultiFileAuthState(dir).catch(failed);
  let stopped = false;
  let discarded = false; // sesi dibuang: jangan tulis ulang kredensial
  let retry: NodeJS.Timeout | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sock: any;
  const allowed = () => new Set(deps.config().channels.whatsapp.allowlist);
  const halt = () => {
    stopped = true;
    clearTimeout(retry);
  };

  const connect = () => {
    if (stopped) return;
    let codes = 0;
    // level "warn": log debug Baileys bisa memuat isi stanza pairing
    sock = makeWASocket({ auth: state, printQRInTerminal: false, browser: ["Claudia", "Chrome", "1.0"], logger: log.child({}, { level: "warn" }) });
    sock.ev.on("creds.update", () => {
      if (!discarded) void saveCreds();
    });
    sock.ev.on("connection.update", (u: any) => {
      if (stopped) return;
      if (u.qr) {
        // Baileys memberi kode pertama 60 detik, lalu berganti tiap 20 detik.
        const expiresAt = new Date(Date.now() + (codes++ === 0 ? 60_000 : 20_000)).toISOString();
        setWhatsAppState(deps.db, { status: "menunggu-scan", message: "Menunggu dipindai dari HP.", qr: u.qr, expiresAt });
        if (codes === 1) log.info("WhatsApp menunggu kode QR dipindai");
      }
      if (u.isNewLogin) show("menunggu-scan", "Kode terpindai. Menyelesaikan penyambungan…");
      if (u.connection === "open") {
        show("tersambung", "WhatsApp tersambung.");
        log.info("WhatsApp terhubung");
      }
      if (u.connection === "close") {
        const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const reason = baileys.DisconnectReason;
        if (code === reason.loggedOut) {
          // Sesi sudah tidak berlaku; dibuang agar penyambungan berikutnya mendapat kode baru.
          halt();
          discarded = true;
          removeWhatsAppAuth();
          show("galat", "Sambungan diputus dari HP. Tekan Sambungkan WhatsApp untuk kode baru.");
        } else if (code === reason.timedOut && !state.creds?.me) {
          halt();
          show("galat", "Kode sudah habis waktu. Tekan Sambungkan WhatsApp untuk kode baru.");
        } else if (code === reason.restartRequired) {
          // normal tepat setelah kode dipindai
          show("menunggu-scan", "Menyelesaikan penyambungan…");
          retry = setTimeout(connect, 1_000);
        } else {
          show("galat", "Sambungan ke WhatsApp terputus. Mencoba lagi…");
          retry = setTimeout(connect, 5_000);
        }
      }
    });
    sock.ev.on("messages.upsert", async ({ messages }: { messages: any[] }) => {
      for (const m of messages) {
        if (m.key.fromMe || !m.key.remoteJid?.endsWith("@s.whatsapp.net")) continue;
        const sender = m.key.remoteJid.split("@")[0]!;
        if (!allowed().has(sender)) {
          log.warn({ sender: `••••${sender.slice(-4)}` }, "pesan dari nomor tidak diizinkan diabaikan");
          continue;
        }
        const audio = m.message?.audioMessage;
        if (audio) {
          await handleVoice(deps, "whatsapp", sender, {
            mime: audio.mimetype ?? "audio/ogg", size: Number(audio.fileLength ?? 0), duration: audio.seconds,
            download: async () => {
              const stream = await baileys.downloadContentFromMessage(audio, "audio");
              const chunks: Buffer[] = [];
              let size = 0;
              const timer = setTimeout(() => stream.destroy(new Error("Unduhan suara melewati batas waktu.")), 60_000);
              try {
                for await (const chunk of stream) {
                  size += chunk.length;
                  if (size > MAX_AUDIO_BYTES) throw new SpeechError(413, "Ukuran suara maksimal 25 MB.");
                  chunks.push(Buffer.from(chunk));
                }
                return Buffer.concat(chunks);
              } finally { clearTimeout(timer); stream.destroy(); }
            },
          }, (text) => sock.sendMessage(m.key.remoteJid, { text }));
          continue;
        }
        const image = m.message?.imageMessage;
        if (image) {
          await handlePhoto(deps, "whatsapp", sender, {
            mime: image.mimetype ?? "image/jpeg", size: Number(image.fileLength ?? 0), caption: image.caption ?? undefined,
            download: async () => readPhotoStream(await baileys.downloadContentFromMessage(image, "image")),
          }, (text, choices) => sock.sendMessage(m.key.remoteJid, { text: withChoices(text, choices) }));
          continue;
        }
        const text = m.message?.conversation ?? m.message?.extendedTextMessage?.text ?? "";
        if (!text) continue;
        // Balasan teks "setuju 12", "ya 483920", "tolak 12 alasan", "siapkan 12" diubah jadi perintah di handleMessage.
        const reply = handleMessage(deps, "whatsapp", sender, text);
        await sock.sendMessage(m.key.remoteJid, { text: clip(reply) });
      }
    });
  };
  try {
    connect();
  } catch (e) {
    failed(e);
  }

  const channel = buildWhatsAppChannel((jid, content) => sock.sendMessage(jid, content), deps, allowed);
  registerChannel(channel);
  unlinkActive = async () => {
    halt();
    discarded = true;
    try {
      // Tanpa batas waktu, logout bisa menggantung saat internet mati.
      await Promise.race([
        sock.logout(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("batas waktu")), 5_000).unref()),
      ]);
      return true;
    } catch {
      return false;
    }
  };
  return async () => {
    halt();
    unlinkActive = null;
    unregisterChannel("whatsapp");
    sock?.end(undefined);
    show("mati", "WhatsApp dihentikan.");
  };
}
