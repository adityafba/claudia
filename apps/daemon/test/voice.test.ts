import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, it, expect, vi } from "vitest";
import { initHome, updateConfig, mergeWithPack, getRolePack, writePersona, Worker, speechModelPath, MAX_AUDIO_BYTES, type DB, type Config } from "@claudia/core";
import { handleVoice, readVoiceResponse } from "../src/gateway/voice.js";
let db: DB;
let config: Config;
beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.speech = { engine: "whisper-local", model: "base" };
    c.channels.telegram = { enabled: true, allowlist: ["42"] };
    c.owner.defaultPersona = "dosen";
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  fs.mkdirSync(path.dirname(speechModelPath("base")), { recursive: true });
  fs.writeFileSync(speechModelPath("base"), "model");
});
const deps = () => ({ db, config: () => config, worker: new Worker({ db, config: () => config }) });
describe("pesan suara Telegram", () => {
  it("mengunduh, mengonfirmasi yang terdengar dan memakai persona seperti teks", async () => {
    const download = vi.fn(async () => Buffer.from("audio"));
    const transcriber = vi.fn(async () => ({ text: "Rekap tugas Senin", durationSec: 2, engine: "whisper-local" as const }));
    const reply = vi.fn(async () => {});
    await handleVoice(deps(), "telegram", "42", { mime: "audio/ogg", download }, reply, transcriber);
    expect(reply.mock.calls[0]?.[0]).toBe("🎙️ Terdengar: «Rekap tugas Senin»");
    expect(reply.mock.calls[1]?.[0]).toMatch(/Sedang dikerjakan/);
    expect(db.prepare("SELECT persona_id, prompt FROM runs WHERE chat_ref='telegram:42' ORDER BY id DESC LIMIT 1").get()).toMatchObject({ persona_id: "dosen", prompt: "Rekap tugas Senin" });
    expect(download).toHaveBeenCalledOnce(); expect(transcriber).toHaveBeenCalledOnce();
  });
  it("mengabaikan pengirim di luar allowlist sebelum mengunduh", async () => {
    const download = vi.fn(); const reply = vi.fn(); const transcriber = vi.fn();
    await handleVoice(deps(), "telegram", "tidak-diizinkan", { mime: "audio/ogg", download }, reply, transcriber);
    expect(download).not.toHaveBeenCalled(); expect(reply).not.toHaveBeenCalled(); expect(transcriber).not.toHaveBeenCalled();
  });
  it("memberi petunjuk saat suara mati dan memblokir pesan terlalu besar", async () => {
    const download = vi.fn(); const reply = vi.fn(async () => {});
    config.speech.engine = "off";
    await handleVoice(deps(), "telegram", "42", { mime: "audio/ogg", download }, reply);
    expect(reply.mock.calls[0]?.[0]).toContain("Pengaturan → Suara");
    config.speech.engine = "whisper-local";
    await handleVoice(deps(), "telegram", "42", { mime: "audio/ogg", size: MAX_AUDIO_BYTES + 1, download }, reply);
    expect(download).not.toHaveBeenCalled();
  });
  it("menghormati pencabutan allowlist selama unduhan", async () => {
    const transcriber = vi.fn(); const reply = vi.fn();
    await handleVoice(deps(), "telegram", "42", { mime: "audio/ogg", download: async () => { config.channels.telegram.allowlist = []; return Buffer.from("audio"); } }, reply, transcriber);
    expect(transcriber).not.toHaveBeenCalled(); expect(reply).not.toHaveBeenCalled();
  });
  it("membatasi unduhan walau ukuran tidak diumumkan server", async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(MAX_AUDIO_BYTES + 1)); controller.close(); } });
    await expect(readVoiceResponse(new Response(stream))).rejects.toMatchObject({ statusCode: 413 });
  });
});
