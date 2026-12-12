import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultConfig } from "../src/config.js";
import { paths } from "../src/paths.js";
import { transcribe, speechModelPath, speechModelName, speechModelUrl, downloadSpeechModel, deleteSpeechModel, MAX_AUDIO_BYTES, type SpeechSpawn } from "../src/speech.js";

const cfg = defaultConfig();
cfg.speech = { engine: "whisper-local", model: "base" };
function wav(seconds: number) {
  const bytes = Buffer.alloc(44 + seconds * 32000);
  bytes.write("RIFF"); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVE", 8);
  bytes.write("fmt ", 12); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}
beforeEach(() => {
  fs.mkdirSync(path.dirname(speechModelPath("base")), { recursive: true });
  fs.writeFileSync(speechModelPath("base"), "model");
});
describe("transkripsi lokal", () => {
  it("menggunakan argumen array tanpa shell, berkas privat, lalu membersihkan semuanya", async () => {
    const run = vi.fn<SpeechSpawn>(async (bin, args, opts) => {
      expect(opts.shell).toBe(false); expect(opts.timeoutMs).toBeGreaterThan(0);
      expect(fs.statSync(opts.cwd).mode & 0o777).toBe(0o700);
      for (const file of fs.readdirSync(opts.cwd)) expect(fs.statSync(path.join(opts.cwd, file)).mode & 0o777).toBe(0o600);
      if (bin === "ffmpeg") {
        expect(args).toContain("16000"); expect(args).toContain("1");
        fs.writeFileSync(args.at(-1)!, wav(2));
      } else {
        expect(bin).toBe("whisper-cli"); expect(args.slice(0, 6)).toEqual(["-m", speechModelPath("base"), "-l", "id", "-nt", "-otxt"]);
        fs.writeFileSync(`${args[args.indexOf("-of") + 1]}.txt`, " Rekap tugas tiap Senin pagi\n");
      }
    });
    expect(await transcribe(Buffer.from("audio"), "audio/webm;codecs=opus", { lang: "id", config: cfg, spawnImpl: run })).toEqual({ text: "Rekap tugas tiap Senin pagi", durationSec: 2, engine: "whisper-local" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(fs.readdirSync(path.join(paths().home, "tmp"))).toEqual([]);
  });
  it.each(["ffmpeg", "whisper-cli"])("menghapus berkas saat %s gagal", async (fail) => {
    const run: SpeechSpawn = async (bin, args) => {
      if (bin === fail) throw new Error("proses gagal");
      fs.writeFileSync(args.at(-1)!, wav(1));
    };
    await expect(transcribe(Buffer.from("x"), "audio/ogg", { lang: "id", config: cfg, spawnImpl: run })).rejects.toThrow("proses gagal");
    expect(fs.readdirSync(path.join(paths().home, "tmp"))).toEqual([]);
  });
  it("menolak ukuran, format, suara nonaktif dan model yang tidak ada sebelum spawn", async () => {
    const run = vi.fn<SpeechSpawn>();
    const opts = { lang: "id" as const, config: cfg, spawnImpl: run };
    await expect(transcribe(Buffer.alloc(MAX_AUDIO_BYTES + 1), "audio/wav", opts)).rejects.toMatchObject({ statusCode: 413 });
    await expect(transcribe(Buffer.from("x"), "text/plain", opts)).rejects.toMatchObject({ statusCode: 415 });
    await expect(transcribe(Buffer.from("x"), "audio/wav", { ...opts, config: defaultConfig() })).rejects.toMatchObject({ statusCode: 409 });
    fs.rmSync(speechModelPath("base"));
    await expect(transcribe(Buffer.from("x"), "audio/wav", opts)).rejects.toMatchObject({ statusCode: 409 });
    expect(run).not.toHaveBeenCalled();
  });
  it("menolak durasi lebih dari 10 menit tanpa menjalankan whisper", async () => {
    const run = vi.fn<SpeechSpawn>(async (_bin, args) => { fs.writeFileSync(args.at(-1)!, wav(601)); });
    await expect(transcribe(Buffer.from("x"), "audio/mp4", { lang: "id", config: cfg, spawnImpl: run })).rejects.toMatchObject({ statusCode: 413 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(path.join(paths().home, "tmp"))).toEqual([]);
  });
  it("memvalidasi nama model sebelum menyentuh disk atau jaringan", async () => {
    for (const name of ["../base", "base.en", "small; rm -rf", ""]) {
      expect(() => speechModelName(name)).toThrow();
      expect(() => deleteSpeechModel(name)).toThrow();
      await expect(downloadSpeechModel(name)).rejects.toThrow();
    }
    expect(speechModelUrl("small")).toBe("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin");
  });
});

describe("unduhan model", () => {
  const data = Buffer.from("model resmi untuk tes");
  const sha = createHash("sha256").update(data).digest("hex");
  const head = () => new Response(null, { status: 302, headers: { "x-linked-size": String(data.length), "x-linked-etag": `"${sha}"` } });
  it("melanjutkan .part dengan Range dan memeriksa ukuran serta SHA sebelum rename", async () => {
    const part = `${speechModelPath("small")}.part`;
    fs.writeFileSync(part, data.subarray(0, 4));
    const get = vi.fn<typeof fetch>(async (_url, opts) => opts?.method === "HEAD" ? head() : new Response(data.subarray(4), {
      status: 206, headers: { "content-range": `bytes 4-${data.length - 1}/${data.length}` },
    }));
    const progress = vi.fn();
    await downloadSpeechModel("small", progress, get);
    expect(get.mock.calls[1]![1]?.headers).toEqual({ Range: "bytes=4-" });
    expect(fs.readFileSync(speechModelPath("small"))).toEqual(data);
    expect(fs.existsSync(part)).toBe(false);
    expect(progress.mock.lastCall?.[0].state).toBe("done");
    deleteSpeechModel("small");
  });
  it("memulai ulang bila server mengabaikan Range", async () => {
    fs.writeFileSync(`${speechModelPath("small")}.part`, data.subarray(0, 4));
    await downloadSpeechModel("small", undefined, async (_url, opts) => opts?.method === "HEAD" ? head() : new Response(data));
    expect(fs.readFileSync(speechModelPath("small"))).toEqual(data);
    deleteSpeechModel("small");
  });
  it("menolak checksum palsu dan tidak menerbitkan model rusak", async () => {
    deleteSpeechModel("small");
    await expect(downloadSpeechModel("small", undefined, async (_url, opts) => opts?.method === "HEAD" ? head() : new Response(Buffer.alloc(data.length)))).rejects.toThrow();
    expect(fs.existsSync(speechModelPath("small"))).toBe(false);
    expect(fs.existsSync(`${speechModelPath("small")}.part`)).toBe(false);
  });
  it("menyimpan bagian yang sudah diunduh bila jaringan terputus", async () => {
    deleteSpeechModel("small");
    await expect(downloadSpeechModel("small", undefined, async (_url, opts) => opts?.method === "HEAD" ? head() : new Response(data.subarray(0, 4)))).rejects.toThrow();
    expect(fs.readFileSync(`${speechModelPath("small")}.part`)).toEqual(data.subarray(0, 4));
    expect(fs.existsSync(speechModelPath("small"))).toBe(false);
    deleteSpeechModel("small");
  });
});
