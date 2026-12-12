import fs from "node:fs";
import path from "node:path";
import { registerChannel, unregisterChannel, logger, clip, kvSet, paths, type Channel } from "@claudia/core";
import { handleMessage, type ChatDeps } from "./commands.js";
import { handleVoice } from "./voice.js";
import { MAX_AUDIO_BYTES, SpeechError } from "@claudia/core";

/**
 * Kanal WhatsApp lewat Baileys (WhatsApp Web, tidak resmi). Opsional:
 * paket @whiskeysockets/baileys dimuat dinamis; bila tidak terpasang, kanal ini dilewati.
 * Disarankan memakai NOMOR KHUSUS karena ada risiko pemblokiran.
 * Kode QR pairing disimpan ke kv "whatsapp.qr" agar bisa ditampilkan di web UI.
 */
export async function startWhatsApp(deps: ChatDeps): Promise<() => Promise<void>> {
  const cfg = deps.config();
  if (!cfg.channels.whatsapp.enabled) return async () => {};
  const log = logger().child({ channel: "whatsapp" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let baileys: any;
  const modName = "@whiskeysockets/baileys";
  try {
    baileys = await import(modName);
  } catch {
    log.warn("paket @whiskeysockets/baileys belum terpasang; jalankan `claudia channel whatsapp-install`. Kanal WhatsApp dilewati.");
    kvSet(deps.db, "whatsapp.status", "paket belum terpasang");
    return async () => {};
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const makeWASocket: (opts: unknown) => any = baileys.default ?? baileys.makeWASocket;
  // Sesi WhatsApp setara kunci akun: foldernya hanya untuk pemilik (0700), juga bila sudah ada dari versi lama.
  const authDir = paths().whatsappAuth;
  fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(authDir, 0o700);
  const { state, saveCreds } = await baileys.useMultiFileAuthState(authDir);
  let stopped = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sock: any;
  const allowed = () => new Set(deps.config().channels.whatsapp.allowlist);
  const jidOf = (num: string) => `${num}@s.whatsapp.net`;

  const connect = () => {
    sock = makeWASocket({ auth: state, printQRInTerminal: false, browser: ["Claudia", "Chrome", "1.0"] });
    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", (u: any) => {
      if (u.qr) {
        kvSet(deps.db, "whatsapp.qr", u.qr);
        log.info("WhatsApp meminta pindai QR; tampilan QR belum ada (docs/07-roadmap-tiket.md A6)");
      }
      if (u.connection === "open") {
        kvSet(deps.db, "whatsapp.qr", "");
        kvSet(deps.db, "whatsapp.status", "terhubung");
        log.info("WhatsApp terhubung");
      }
      if (u.connection === "close" && !stopped) {
        const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const loggedOut = code === baileys.DisconnectReason.loggedOut;
        kvSet(deps.db, "whatsapp.status", loggedOut ? "keluar — scan QR ulang" : "terputus, menyambung ulang");
        if (!loggedOut) setTimeout(connect, 5_000);
      }
    });
    sock.ev.on("messages.upsert", async ({ messages }: { messages: any[] }) => {
      for (const m of messages) {
        if (m.key.fromMe || !m.key.remoteJid?.endsWith("@s.whatsapp.net")) continue;
        const sender = m.key.remoteJid.split("@")[0]!;
        if (!allowed().has(sender)) {
          log.warn({ sender }, "pesan dari nomor tidak diizinkan diabaikan");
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
        const text = m.message?.conversation ?? m.message?.extendedTextMessage?.text ?? "";
        if (!text) continue;
        // Approval lewat balasan teks: "setuju 12" / "tolak 12 alasan"
        const normalized = text.replace(/^(setuju|ya)\s+#?(\d+)/i, "/approve $2").replace(/^(tolak|tidak)\s+#?(\d+)/i, "/reject $2");
        const reply = handleMessage(deps, "whatsapp", sender, normalized);
        await sock.sendMessage(m.key.remoteJid, { text: clip(reply) });
      }
    });
  };
  connect();

  const channel: Channel = {
    name: "whatsapp",
    async notifyOwner(text) {
      for (const n of allowed()) await sock.sendMessage(jidOf(n), { text: clip(text) });
    },
    async reply(sender, text) {
      await sock.sendMessage(jidOf(sender), { text: clip(text) });
    },
    async approval(n) {
      const body = [
        `🔐 Keputusan #${n.id} — persona ${n.personaId}`,
        `Aksi: ${n.action}`,
        "",
        n.summary,
        n.preview ? `\nPratinjau:\n${n.preview}` : "",
        "",
        `Balas "setuju ${n.id}" atau "tolak ${n.id} <alasan>".`,
      ].join("\n");
      for (const num of allowed()) await sock.sendMessage(jidOf(num), { text: clip(body) });
    },
  };
  registerChannel(channel);
  return async () => {
    stopped = true;
    unregisterChannel("whatsapp");
    sock?.end(undefined);
  };
}
