import fs from "node:fs";
import path from "node:path";
import http, { type IncomingMessage } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, writePersona, mergeWithPack, enqueueRun, transition, events, paths, Worker, Scheduler,
  type Config, type DB,
} from "@claudia/core";
import { buildServer } from "../src/server.js";

interface Frame { event: string; data: Record<string, unknown> }
interface Client { response: IncomingMessage; frames: Frame[]; ended: Promise<void>; close: () => void }
let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let base: string;
const clients = new Set<Client>();
const baseline = events.listenerCount();

async function connect(url: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const request = http.get(`${base}${url}`, { headers: { authorization: `Bearer ${cfg.apiToken}` } }, (response) => {
      const frames: Frame[] = [];
      let pending = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        pending += chunk;
        let end: number;
        while ((end = pending.indexOf("\n\n")) >= 0) {
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          const [event, data] = frame.split("\n");
          frames.push({ event: event.slice(7), data: JSON.parse(data.slice(6)) });
        }
      });
      const client = {
        response, frames,
        ended: new Promise<void>((done) => response.once("end", done)),
        close: () => { response.destroy(); request.destroy(); },
      };
      clients.add(client);
      resolve(client);
    });
    request.on("error", reject);
  });
}

const line = (text: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } }) + "\n";
function run(log = true) {
  const row = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "uji SSE" });
  const logPath = path.join(paths().runs, `${row.id}.jsonl`);
  transition(db, row.id, "running", log ? { log_path: logPath } : {});
  return { id: row.id, logPath };
}
async function hasFrame(client: Client, event: string, data?: Record<string, unknown>) {
  await vi.waitFor(() => expect(client.frames).toContainEqual({ event, data: data ?? expect.any(Object) }));
}

beforeAll(async () => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }));
  const config = () => cfg;
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" }, { heartbeatMs: 20, pollMs: 25 });
  base = await app.listen({ host: "127.0.0.1", port: 0 });
});
afterEach(async () => {
  for (const client of clients) client.close();
  clients.clear();
  await vi.waitFor(() => expect(events.listenerCount()).toBe(baseline));
});
afterAll(async () => { await app.close(); db.close(); });

describe("SSE semua event", () => {
  it("menolak token kosong dan salah sebelum membuka stream", async () => {
    for (const url of ["/api/events", "/api/runs/1/stream"]) {
      for (const headers of [{}, { authorization: "Bearer salah" }]) {
        const response = await fetch(`${base}${url}`, { headers });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: "Token tidak valid." });
      }
    }
  });
  it("mengirim heartbeat awal, berkala, dan event core dengan JSON yang tepat", async () => {
    const client = await connect("/api/events");
    expect(client.response.headers).toMatchObject({
      "content-type": "text/event-stream", "cache-control": "no-cache, no-transform",
      connection: "keep-alive", "x-accel-buffering": "no",
    });
    await hasFrame(client, "heartbeat");
    const row = run();
    transition(db, row.id, "succeeded");
    await hasFrame(client, "run.started", { id: row.id, personaId: "dosen", jobId: null, stationIds: [], source: "manual", phase: "normal", title: "uji SSE" });
    await hasFrame(client, "run.finished", { id: row.id, status: "succeeded", personaId: "dosen" });
    const evRun = enqueueRun(db, { personaId: "dosen", source: "event", prompt: "kejadian" });
    transition(db, evRun.id, "running");
    transition(db, evRun.id, "succeeded");
    await hasFrame(client, "run.started", { id: evRun.id, personaId: "dosen", jobId: null, stationIds: [], source: "event", phase: "normal", title: "kejadian" });
    await vi.waitFor(() => expect(client.frames.filter((f) => f.event === "heartbeat").length).toBeGreaterThan(1));
    expect(Number.isNaN(Date.parse(String(client.frames[0].data.now)))).toBe(false);
  });
  it("melepas listener setelah 100 koneksi buka-tutup", async () => {
    for (let i = 0; i < 100; i++) {
      const client = await connect("/api/events");
      client.close();
    }
    await vi.waitFor(() => expect(events.listenerCount()).toBe(baseline));
  });
});

describe("SSE satu run", () => {
  it("mengembalikan 404 JSON untuk run yang tidak ada atau id tidak valid", async () => {
    for (const id of ["999999", "bukan-id"]) {
      const response = await fetch(`${base}/api/runs/${id}/stream`, { headers: { authorization: `Bearer ${cfg.apiToken}` } });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Run tidak ditemukan." });
    }
  });
  it("mengirim backlog, tambahan log, sisa terakhir, lalu finished dan menutup stream", async () => {
    const row = run();
    fs.writeFileSync(row.logPath, line("Langkah awal") + "baris rusak\n");
    const client = await connect(`/api/runs/${row.id}/stream`);
    await hasFrame(client, "step", { kind: "teks", text: "Langkah awal" });
    fs.appendFileSync(row.logPath, line("Langkah baru"));
    await hasFrame(client, "step", { kind: "teks", text: "Langkah baru" });
    fs.appendFileSync(row.logPath, line("Langkah terakhir"));
    transition(db, row.id, "succeeded");
    await client.ended;
    expect(client.frames.filter((f) => f.event !== "heartbeat")).toEqual([
      { event: "step", data: { kind: "teks", text: "Langkah awal" } },
      { event: "step", data: { kind: "teks", text: "Langkah baru" } },
      { event: "step", data: { kind: "teks", text: "Langkah terakhir" } },
      { event: "finished", data: { id: row.id, status: "succeeded", personaId: "dosen" } },
    ]);
  });
  it("menunggu file yang belum ada dan log_path yang belum tersimpan", async () => {
    const row = run(false);
    const client = await connect(`/api/runs/${row.id}/stream`);
    await hasFrame(client, "heartbeat");
    fs.writeFileSync(row.logPath, line("Log baru dibuat"));
    await hasFrame(client, "step", { kind: "teks", text: "Log baru dibuat" });
    const finalPath = path.join(paths().runs, `khusus-${row.id}.jsonl`);
    fs.writeFileSync(finalPath, line("Lokasi log berubah"));
    transition(db, row.id, "succeeded", { log_path: finalPath });
    await client.ended;
    await hasFrame(client, "step", { kind: "teks", text: "Lokasi log berubah" });
  });
  it("menahan baris dan karakter UTF-8 parsial serta tidak menggandakan run.step", async () => {
    const row = run();
    fs.writeFileSync(row.logPath, "");
    const client = await connect(`/api/runs/${row.id}/stream`);
    const content = Buffer.from(line("Hasil 🌟 lengkap"));
    const split = content.indexOf(Buffer.from("🌟")) + 2;
    fs.appendFileSync(row.logPath, content.subarray(0, split));
    // Tunggu beberapa poll menggunakan heartbeat sebagai tanda koneksi masih hidup.
    await vi.waitFor(() => expect(client.frames.filter((f) => f.event === "heartbeat").length).toBeGreaterThan(3));
    expect(client.frames.some((f) => f.event === "step")).toBe(false);
    fs.appendFileSync(row.logPath, content.subarray(split));
    events.emit({ type: "run.step", data: { id: row.id, kind: "teks", text: "Hasil 🌟 lengkap" } });
    await hasFrame(client, "step", { kind: "teks", text: "Hasil 🌟 lengkap" });
    transition(db, row.id, "succeeded");
    await client.ended;
    expect(client.frames.filter((f) => f.event === "step")).toHaveLength(1);
  });
  it("mengirim backlog run terminal dan langsung menutup koneksi", async () => {
    const row = run();
    fs.writeFileSync(row.logPath, line("Sudah selesai").trimEnd());
    transition(db, row.id, "failed");
    const client = await connect(`/api/runs/${row.id}/stream`);
    await client.ended;
    expect(client.frames.slice(1)).toEqual([
      { event: "step", data: { kind: "teks", text: "Sudah selesai" } },
      { event: "finished", data: { id: row.id, status: "failed", personaId: "dosen" } },
    ]);
  });
  it("mengabaikan event run lain dan melepas listener saat klien putus", async () => {
    const row = run();
    const client = await connect(`/api/runs/${row.id}/stream`);
    const other = run();
    transition(db, other.id, "succeeded");
    await vi.waitFor(() => expect(client.frames.filter((f) => f.event === "heartbeat").length).toBeGreaterThan(2));
    expect(client.frames.every((f) => f.event === "heartbeat")).toBe(true);
    client.close();
    await vi.waitFor(() => expect(events.listenerCount()).toBe(baseline));
  });
  it("menutup stream aktif ketika server dihentikan", async () => {
    const row = run();
    const client = await connect(`/api/runs/${row.id}/stream`);
    const global = await connect("/api/events");
    await app.close();
    await Promise.all([client.ended, global.ended]);
    expect(events.listenerCount()).toBe(baseline);
  });
});
