import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { paths } from "./paths.js";
import { loadConfig, type Config } from "./config.js";

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 600;
export const SPEECH_MODELS = ["base", "small", "large-v3-turbo"] as const;
export type SpeechModel = typeof SPEECH_MODELS[number];
export const SPEECH_MODEL_SIZES: Record<SpeechModel, string> = { base: "150 MB", small: "470 MB", "large-v3-turbo": "1,6 GB" };
export const SPEECH_HINT = "Aktifkan suara dan unduh model di Pengaturan → Suara terlebih dahulu.";
const MIME_EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3", "audio/wav": "wav" };

export class SpeechError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}
export function audioMime(mime: string): string {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  if (!MIME_EXT[base]) throw new SpeechError(415, "Format suara belum didukung. Gunakan webm, ogg, mp4, mp3, atau wav.");
  return base;
}
export function speechModelName(name: string): SpeechModel {
  if (!(SPEECH_MODELS as readonly string[]).includes(name)) throw new SpeechError(400, "Model suara tidak valid.");
  return name as SpeechModel;
}
export function speechModelPath(name: string): string { return path.join(paths().home, "models", `ggml-${speechModelName(name)}.bin`); }
export function speechModelStatus(name: string) {
  const model = speechModelName(name);
  try {
    const stat = fs.statSync(speechModelPath(model));
    return { name: model, present: stat.isFile() && stat.size > 0, size: stat.size, downloadSize: SPEECH_MODEL_SIZES[model] };
  } catch { return { name: model, present: false, size: 0, downloadSize: SPEECH_MODEL_SIZES[model] }; }
}
export function requireSpeech(config: Config): void {
  if (config.speech.engine === "off" || !speechModelStatus(config.speech.model).present) throw new SpeechError(409, SPEECH_HINT);
}

/** Injectable process runner. Never passes audio, paths, or model names to a shell. */
export type SpeechSpawn = (bin: string, args: string[], options: { timeoutMs: number; cwd: string; shell: false }) => Promise<void>;
export const spawnSpeech: SpeechSpawn = (bin, args, options) => new Promise((resolve, reject) => {
  const child = spawn(bin, args, { cwd: options.cwd, shell: false, stdio: "ignore", timeout: options.timeoutMs, killSignal: "SIGKILL" });
  child.once("error", () => reject(new SpeechError(503, `${bin} belum tersedia atau tidak dapat dijalankan. Periksa Pemeriksaan sistem.`)));
  child.once("close", (code) => code === 0 ? resolve() : reject(new SpeechError(422, "Suara belum dapat dibaca atau pemrosesan melewati batas waktu. Coba rekaman lebih pendek.")));
});

/** ffmpeg writes RIFF PCM; read the data chunk rather than relying on a fixed 44-byte header. */
function wavSeconds(file: string): number {
  const wav = fs.readFileSync(file);
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new SpeechError(422, "Rekaman suara tidak dapat dibaca.");
  for (let pos = 12; pos + 8 <= wav.length;) {
    const size = wav.readUInt32LE(pos + 4);
    if (wav.toString("ascii", pos, pos + 4) === "data") return Math.min(size, wav.length - pos - 8) / 32000;
    pos += 8 + size + size % 2;
  }
  throw new SpeechError(422, "Rekaman suara kosong atau rusak.");
}

export interface Transcription { text: string; durationSec: number; engine: "whisper-local" }
export async function transcribe(audioBuffer: Buffer, mime: string, options: {
  lang: "id"; config?: Config; spawnImpl?: SpeechSpawn;
} = { lang: "id" }): Promise<Transcription> {
  if (audioBuffer.length > MAX_AUDIO_BYTES) throw new SpeechError(413, "Ukuran suara maksimal 25 MB.");
  if (!audioBuffer.length) throw new SpeechError(422, "Rekaman suara kosong.");
  const ext = MIME_EXT[audioMime(mime)]!;
  const config = options.config ?? loadConfig();
  requireSpeech(config);
  const tmp = path.join(paths().home, "tmp");
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(path.join(tmp, "speech-"));
  fs.chmodSync(dir, 0o700);
  const run = options.spawnImpl ?? spawnSpeech;
  try {
    const input = path.join(dir, `input.${ext}`);
    const wav = path.join(dir, "audio.wav");
    const output = path.join(dir, "transcript");
    for (const file of [input, wav, `${output}.txt`]) fs.writeFileSync(file, file === input ? audioBuffer : "", { mode: 0o600 });
    await run("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vn", "-t", "601", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], { cwd: dir, timeoutMs: 60_000, shell: false });
    const durationSec = wavSeconds(wav);
    if (durationSec > MAX_AUDIO_SECONDS) throw new SpeechError(413, "Durasi suara maksimal 10 menit.");
    if (!durationSec) throw new SpeechError(422, "Rekaman suara kosong.");
    await run("whisper-cli", ["-m", speechModelPath(config.speech.model), "-l", "id", "-nt", "-otxt", "-of", output, "-f", wav], { cwd: dir, timeoutMs: 10 * 60_000, shell: false });
    const text = fs.readFileSync(`${output}.txt`, "utf8").trim();
    if (!text) throw new SpeechError(422, "Belum terdengar ucapan. Coba berbicara lebih dekat ke mikrofon.");
    return { text, durationSec, engine: "whisper-local" };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Official URL documented by whisper.cpp's models/download-ggml-model.sh. */
export function speechModelUrl(name: string): string { return `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${speechModelName(name)}.bin`; }
export interface SpeechDownload { name: SpeechModel; state: "downloading" | "checking" | "done" | "error"; received: number; total: number; error?: string }
const downloads = new Set<string>();
export async function downloadSpeechModel(name: string, onProgress: (p: SpeechDownload) => void = () => {}, fetchImpl = fetch): Promise<void> {
  const model = speechModelName(name);
  const dest = speechModelPath(model);
  if (downloads.has(dest)) throw new SpeechError(409, "Model ini sedang diunduh.");
  downloads.add(dest);
  const part = `${dest}.part`;
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    const signal = AbortSignal.timeout(30 * 60_000);
    // Hugging Face publishes LFS SHA-256 + size on the initial redirect, before the CDN.
    const head = await fetchImpl(speechModelUrl(model), { method: "HEAD", redirect: "manual", signal });
    if (head.status !== 302 && head.status !== 307 && !head.ok) throw new Error("Informasi model tidak dapat diambil.");
    const total = Number(head.headers.get("x-linked-size") ?? head.headers.get("content-length"));
    const sha = (head.headers.get("x-linked-etag") ?? head.headers.get("etag") ?? "").replaceAll('"', "");
    if (!Number.isSafeInteger(total) || total < 1 || !/^[a-f0-9]{64}$/i.test(sha)) throw new Error("Ukuran dan sidik jari model belum dapat diverifikasi. Coba lagi nanti.");
    let received = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (received > total) { fs.rmSync(part); received = 0; }
    const notify = (state: SpeechDownload["state"]) => onProgress({ name: model, state, received, total });
    notify("downloading");
    if (received < total) {
      const res = await fetchImpl(speechModelUrl(model), { headers: received ? { Range: `bytes=${received}-` } : {}, signal });
      if (!res.ok || !res.body) throw new Error("Unduhan model belum berhasil. Coba lagi untuk melanjutkan.");
      if (res.status === 206) {
        if (res.headers.get("content-range") !== `bytes ${received}-${total - 1}/${total}`) throw new Error("Bagian unduhan model tidak sesuai. Coba lagi.");
      } else if (res.status === 200) received = 0;
      else throw new Error("Balasan unduhan model tidak valid.");
      const file = await fs.promises.open(part, received ? "a" : "w", 0o600);
      const reader = res.body.getReader();
      let lastNotify = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (received + value.length > total) throw new Error("Ukuran unduhan model tidak sesuai.");
          let offset = 0;
          while (offset < value.length) { const r = await file.write(value, offset, value.length - offset); offset += r.bytesWritten; }
          received += value.length;
          if (Date.now() - lastNotify > 250) { notify("downloading"); lastNotify = Date.now(); }
        }
      } finally { await reader.cancel().catch(() => {}); await file.close(); }
    }
    if (received !== total) throw new Error("Unduhan terputus. Coba lagi untuk melanjutkan.");
    notify("checking");
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(part)) hash.update(chunk);
    if (hash.digest("hex") !== sha.toLowerCase()) { fs.rmSync(part, { force: true }); throw new Error("Pemeriksaan model gagal. Unduh ulang model."); }
    fs.chmodSync(part, 0o600);
    fs.renameSync(part, dest);
    notify("done");
  } catch (e) {
    // Never expose remote URLs, signed CDN query strings, or filesystem paths in UI errors.
    onProgress({ name: model, state: "error", received: fs.existsSync(part) ? fs.statSync(part).size : 0, total: 0, error: "Unduhan belum berhasil. Coba unduh lagi untuk melanjutkan." });
    throw new SpeechError(502, e instanceof SpeechError ? e.message : "Unduhan model belum berhasil. Coba lagi untuk melanjutkan.");
  } finally { downloads.delete(dest); }
}

export function deleteSpeechModel(name: string): void {
  const file = speechModelPath(name);
  if (downloads.has(file)) throw new SpeechError(409, "Tunggu unduhan selesai sebelum menghapus model.");
  for (const target of [file, `${file}.part`]) fs.rmSync(target, { force: true });
}
