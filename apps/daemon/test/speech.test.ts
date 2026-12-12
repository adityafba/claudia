import fs from "node:fs";
import path from "node:path";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { initHome, updateConfig, Worker, Scheduler, speechModelPath, MAX_AUDIO_BYTES, kvGet, type DB, type Config, type SpeechDownload } from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";
let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
const transcriber = vi.fn(async () => ({ text: "Rekap tugas tiap Senin pagi", durationSec: 2, engine: "whisper-local" as const }));
const download = vi.fn(async (name: string, progress?: (p: SpeechDownload) => void) => {
  progress?.({ name: name as "base", state: "done", received: 10, total: 10 });
});
beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.speech = { engine: "whisper-local", model: "base" }; });
  fs.mkdirSync(path.dirname(speechModelPath("base")), { recursive: true });
  fs.writeFileSync(speechModelPath("base"), "model");
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test", speechDeps: { transcribe: transcriber, download } });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});
afterAll(async () => { await app.close(); });
describe("API suara", () => {
  it("menerima audio biner dan mengembalikan draf teks", async () => {
    const response = await app.inject({ method: "POST", url: "/api/transcribe", headers: { ...auth, "content-type": "audio/webm;codecs=opus" }, payload: Buffer.from([0, 1, 255]) });
    expect(response.statusCode).toBe(200);
    expect(response.json().text).toBe("Rekap tugas tiap Senin pagi");
    expect(transcriber.mock.calls[0]?.[0]).toEqual(Buffer.from([0, 1, 255]));
  });
  it("menolak ukuran 413, MIME 415, dan akses tanpa token 401", async () => {
    const request = { method: "POST" as const, url: "/api/transcribe", headers: { ...auth, "content-type": "audio/wav" }, payload: Buffer.alloc(MAX_AUDIO_BYTES + 1) };
    expect((await app.inject(request)).statusCode).toBe(413);
    expect((await app.inject({ ...request, headers: { ...auth, "content-type": "text/plain" }, payload: "x" })).statusCode).toBe(415);
    expect((await app.inject({ ...request, headers: { "content-type": "audio/wav" }, payload: Buffer.from("x") })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/speech/status" })).statusCode).toBe(401);
  });
  it("mengembalikan 409 bila suara dimatikan atau model dihapus", async () => {
    updateConfig((c) => { c.speech.engine = "off"; });
    const request = { method: "POST" as const, url: "/api/transcribe", headers: { ...auth, "content-type": "audio/ogg" }, payload: Buffer.from("x") };
    expect((await app.inject(request)).statusCode).toBe(409);
    updateConfig((c) => { c.speech.engine = "whisper-local"; });
    fs.rmSync(speechModelPath("base"));
    expect((await app.inject(request)).statusCode).toBe(409);
    fs.writeFileSync(speechModelPath("base"), "model");
  });
  it("status tidak mengunduh; unduhan memerlukan perintah dan progres tersimpan di kv", async () => {
    const status = (await app.inject({ url: "/api/speech/status", headers: auth })).json();
    expect(status).toMatchObject({ engine: "whisper-local", model: "base", present: true, size: 5 });
    expect(download).not.toHaveBeenCalled();
    expect((await app.inject({ method: "POST", url: "/api/speech/model", headers: auth, payload: { name: "../base" } })).statusCode).toBe(400);
    expect(download).not.toHaveBeenCalled();
    expect((await app.inject({ method: "POST", url: "/api/speech/model", headers: auth, payload: { name: "base" } })).statusCode).toBe(202);
    expect(download).toHaveBeenCalledOnce();
    expect(JSON.parse(kvGet(db, "speech.download")!)).toMatchObject({ state: "done", name: "base" });
  });
  it("memvalidasi dan menyimpan pengaturan tanpa mengungkap rahasia", async () => {
    const response = await app.inject({ method: "PUT", url: "/api/speech", headers: auth, payload: { engine: "off", model: "small" } });
    expect(response.statusCode).toBe(200);
    const status = (await app.inject({ url: "/api/speech/status", headers: auth })).json();
    expect(status.engine).toBe("off"); expect(status.model).toBe("small");
    expect(JSON.stringify(status)).not.toContain(cfg.apiToken);
    expect((await app.inject({ method: "PUT", url: "/api/speech", headers: auth, payload: { engine: "cloud", model: "small" } })).statusCode).toBe(400);
  });
  it("menghapus model yang dipilih beserta unduhan parsial tanpa body", async () => {
    fs.writeFileSync(speechModelPath("small"), "model");
    fs.writeFileSync(`${speechModelPath("small")}.part`, "partial");
    expect((await app.inject({ method: "DELETE", url: "/api/speech/model", headers: auth })).statusCode).toBe(200);
    expect(fs.existsSync(speechModelPath("small"))).toBe(false);
    expect(fs.existsSync(`${speechModelPath("small")}.part`)).toBe(false);
    expect((await app.inject({ method: "DELETE", url: "/api/speech/model", headers: auth, payload: { name: "../base" } })).statusCode).toBe(400);
  });
});
