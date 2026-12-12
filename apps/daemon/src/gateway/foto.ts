import fs from "node:fs";
import path from "node:path";
import {
  personaDir, addKnowledge, enqueueRun, audit, kvGet, kvSet, kvDel, namaPeran, nowIso, F, P, logger, type Choice,
} from "@claudia/core";
import { personaForSender, type ChatDeps } from "./commands.js";

/**
 * Foto dari pemilik lewat chat (E2). Foto disimpan dulu di `<persona>/masuk/` (folder 0700, berkas 0600, tidak ikut
 * git persona), lalu pemilik memilih: simpan ke Arsip, atau kerjakan sekarang sebagai misi obrolan yang membaca
 * foto itu dengan tool Read. Pengaturan `daily.photos` bisa langsung menyimpan ke Arsip atau menolak foto.
 */

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_MB = MAX_PHOTO_BYTES / 1024 / 1024;
const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic" };
const INBOX = "masuk";

interface Stashed {
  personaId: string;
  file: string;
  caption?: string;
  chat: string;
  at: string;
}

const recordKey = (n: number) => `foto.${n}`;

export class PhotoError extends Error {}

export interface IncomingPhoto {
  mime: string;
  size?: number;
  caption?: string;
  download(): Promise<Buffer>;
}

function writePrivate(dir: string, name: string, data: Buffer): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, name);
  fs.writeFileSync(file, data, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

function stamp(): string {
  return nowIso().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
}

function saveToArsip(deps: ChatDeps, personaId: string, data: Buffer, ext: string, caption: string | undefined, actor: string): void {
  const r = addKnowledge(deps.db, personaId, `foto-${stamp()}${ext}`, data, caption);
  fs.chmodSync(r.path, 0o600);
  audit(deps.db, actor, "chat.photo_saved", personaId);
}

/** Terima satu foto. Pengirim diperiksa sebelum mengunduh dan sekali lagi sesudahnya (seperti pesan suara). */
export async function handlePhoto(
  deps: ChatDeps,
  channel: "telegram" | "whatsapp",
  sender: string,
  photo: IncomingPhoto,
  reply: (text: string, choices?: Choice[]) => Promise<unknown>,
): Promise<void> {
  const allowed = () => deps.config().channels[channel].enabled && deps.config().channels[channel].allowlist.includes(sender);
  if (!allowed()) return;
  const mode = deps.config().daily.photos;
  if (mode === "mati") return void (await reply(F.mati));
  const pid = personaForSender(deps, channel, sender);
  if (!pid) return void (await reply(P.belumAdaPeran));
  const ext = EXT[photo.mime.toLowerCase().split(";")[0]!.trim()];
  if (!ext) return void (await reply(F.bukanGambar));
  if ((photo.size ?? 0) > MAX_PHOTO_BYTES) return void (await reply(F.terlaluBesar(MAX_MB)));
  let data: Buffer;
  try {
    data = await photo.download();
  } catch (e) {
    if (!allowed()) return;
    return void (await reply(e instanceof PhotoError ? e.message : F.gagalUnduh));
  }
  if (!allowed()) return;
  if (data.length > MAX_PHOTO_BYTES) return void (await reply(F.terlaluBesar(MAX_MB)));
  const actor = `${channel}:${sender}`;
  if (mode === "arsip") {
    saveToArsip(deps, pid, data, ext, photo.caption, actor);
    return void (await reply(F.disimpan(namaPeran(deps.db, pid))));
  }
  const n = Number(kvGet(deps.db, "foto.seq") ?? 0) + 1;
  kvSet(deps.db, "foto.seq", String(n));
  const file = writePrivate(path.join(personaDir(pid), INBOX), `foto-${stamp()}-${n}${ext}`, data);
  const rec: Stashed = { personaId: pid, file, caption: photo.caption?.slice(0, 2000) || undefined, chat: actor, at: nowIso() };
  kvSet(deps.db, recordKey(n), JSON.stringify(rec));
  audit(deps.db, actor, "chat.photo_received", pid);
  await reply(F.tanya, F.pilihan(n));
}

/** "/simpan <n>" atau "/kerjakan <n>" untuk foto yang menunggu pilihan. Hanya chat pengirim foto yang boleh. */
export function photoCommand(deps: ChatDeps, channel: string, sender: string, verb: "simpan" | "kerjakan", arg: string): string {
  const n = Number(arg.replace("#", "").trim());
  if (!Number.isInteger(n) || n <= 0) return F.formatNomor;
  const raw = kvGet(deps.db, recordKey(n));
  let rec: Stashed | null = null;
  try {
    rec = raw ? (JSON.parse(raw) as Stashed) : null;
  } catch {
    rec = null;
  }
  const actor = `${channel}:${sender}`;
  if (!rec || rec.chat !== actor || !fs.existsSync(rec.file)) return F.tidakAda(n);
  // Berkas harus tetap di dalam folder masuk/ persona itu (nilai kv tidak dipercaya buta).
  if (path.dirname(path.resolve(rec.file)) !== path.join(personaDir(rec.personaId), INBOX)) return F.tidakAda(n);
  kvDel(deps.db, recordKey(n));
  const peran = namaPeran(deps.db, rec.personaId);
  if (verb === "simpan") {
    try {
      saveToArsip(deps, rec.personaId, fs.readFileSync(rec.file), path.extname(rec.file), rec.caption, actor);
      fs.rmSync(rec.file, { force: true });
    } catch (e) {
      logger().warn({ err: (e as Error).message }, "foto gagal disimpan ke Arsip");
      return P.gagal((e as Error).message);
    }
    return F.disimpan(peran);
  }
  const run = enqueueRun(deps.db, {
    personaId: rec.personaId,
    source: "chat",
    prompt: F.prompt(rec.file, rec.caption),
    priority: 80,
    chatRef: actor,
    maxRetries: 1,
  });
  audit(deps.db, actor, "chat.photo_run", String(run.id));
  return F.dikerjakan(peran);
}

/** Unduhan berbatas, juga bila server tidak memberi atau mengecilkan Content-Length. */
export async function readPhotoResponse(response: Response): Promise<Buffer> {
  if (!response.ok || !response.body) throw new PhotoError(F.gagalUnduh);
  if (Number(response.headers.get("content-length")) > MAX_PHOTO_BYTES) {
    await response.body.cancel();
    throw new PhotoError(F.terlaluBesar(MAX_MB));
  }
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PHOTO_BYTES) throw new PhotoError(F.terlaluBesar(MAX_MB));
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Unduhan stream (WhatsApp) berbatas ukuran dan waktu. */
export async function readPhotoStream(stream: AsyncIterable<Uint8Array> & { destroy(e?: Error): void }): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => stream.destroy(new PhotoError(F.gagalUnduh)), 60_000);
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_PHOTO_BYTES) throw new PhotoError(F.terlaluBesar(MAX_MB));
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
    stream.destroy();
  }
}
