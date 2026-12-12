import { transcribe, requireSpeech, MAX_AUDIO_BYTES, SpeechError, clip } from "@claudia/core";
import { handleMessage, type ChatDeps } from "./commands.js";

/** Shared voice path; authorization is checked before downloading and again before processing. */
export async function handleVoice(deps: ChatDeps, channel: "telegram" | "whatsapp", sender: string, voice: {
  mime: string; size?: number; duration?: number; download(): Promise<Buffer>;
}, reply: (text: string) => Promise<unknown>, transcribeImpl = transcribe): Promise<void> {
  const allowed = () => deps.config().channels[channel].enabled && deps.config().channels[channel].allowlist.includes(sender);
  if (!allowed()) return;
  try {
    requireSpeech(deps.config());
    if ((voice.size ?? 0) > MAX_AUDIO_BYTES || (voice.duration ?? 0) > 600) throw new SpeechError(413, "Pesan suara maksimal 25 MB dan 10 menit.");
    const buffer = await voice.download();
    if (!allowed()) return;
    const { text } = await transcribeImpl(buffer, voice.mime, { lang: "id", config: deps.config() });
    if (!allowed()) return;
    await reply(clip(`🎙️ Terdengar: «${text}»`));
    const normalized = channel === "whatsapp"
      ? text.replace(/^(setuju|ya)\s+#?(\d+)/i, "/approve $2").replace(/^(tolak|tidak)\s+#?(\d+)/i, "/reject $2") : text;
    await reply(clip(handleMessage(deps, channel, sender, normalized)));
  } catch (e) {
    if (allowed()) await reply(e instanceof SpeechError ? e.message : "Pesan suara belum dapat dibaca. Coba lagi atau kirim teks.");
  }
}

/** Bound remote downloads even when the upstream omits/understates Content-Length. */
export async function readVoiceResponse(response: Response): Promise<Buffer> {
  if (!response.ok || !response.body) throw new SpeechError(502, "Pesan suara belum dapat diunduh. Coba lagi.");
  if (Number(response.headers.get("content-length")) > MAX_AUDIO_BYTES) { await response.body.cancel(); throw new SpeechError(413, "Ukuran suara maksimal 25 MB."); }
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_AUDIO_BYTES) throw new SpeechError(413, "Ukuran suara maksimal 25 MB.");
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); }
}
