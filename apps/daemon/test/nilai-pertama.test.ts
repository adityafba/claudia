import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, transition, claimNextRun, executeRun,
  readSheets, outputPath, registerChannel, unregisterChannel, loadConfig, Worker, Scheduler, type Config, type DB, type OwnerFile,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, "..", "..", "..", "packages", "core", "test", "fixtures", "rekap-nilai-openpyxl.xlsx");
const sent: { text: string[]; files: OwnerFile[] } = { text: [], files: [] };

beforeAll(async () => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Bu Rina" }, getRolePack("dosen")));
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
  // Daemon sungguhan mendengarkan port supaya server MCP dan Claude palsu bisa memanggil /internal/table/*.
  await app.listen({ host: "127.0.0.1", port: 0 });
  const port = (app.server.address() as AddressInfo).port;
  cfg = updateConfig((c) => { c.apiPort = port; });
  registerChannel({ name: "uji-q", notifyOwner: async (t) => void sent.text.push(t), reply: async () => {}, approval: async () => {}, sendFile: async (f) => void sent.files.push(f) });
});
afterAll(async () => {
  unregisterChannel("uji-q");
  await app.close();
});

const b64 = (file: string) => fs.readFileSync(file).toString("base64");

describe("API uji pertama dengan berkas", () => {
  it("info misi pertama, contoh, dan stasiun; wajib token; persona tak dikenal 404", async () => {
    expect((await app.inject({ url: "/api/personas/dosen/first-mission" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/personas/hilang/first-mission", headers: auth })).statusCode).toBe(404);
    const info = (await app.inject({ url: "/api/personas/dosen/first-mission", headers: auth })).json();
    expect(info.samples).toEqual([expect.objectContaining({ id: "rekap-nilai", label: expect.any(String) })]);
    expect(info.mission).toEqual(expect.objectContaining({ id: expect.any(String) }));
    expect(info.stations).toEqual([]);
  });

  it("menolak masukan yang salah dengan pesan Bahasa Indonesia", async () => {
    const post = (payload: unknown) => app.inject({ method: "POST", url: "/api/personas/dosen/first-mission", headers: auth, payload: payload as object });
    expect((await post({})).json().error).toMatch(/Pilih berkas Excel\/CSV/);
    const xls = await post({ name: "lama.xls", base64: Buffer.from("x").toString("base64") });
    expect(xls.statusCode).toBe(400);
    expect(xls.json().error).toMatch(/simpan sebagai \.xlsx/);
    expect((await post({ sample: "../../etc" })).statusCode).toBe(400);
  });

  it("unggah .xlsx → ringkasan langsung + berkas hasil bisa diunduh; nama jahat ditolak", async () => {
    const r = await app.inject({ method: "POST", url: "/api/personas/dosen/first-mission", headers: auth, payload: { name: "rekap-nilai.xlsx", base64: b64(FIXTURE) } });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.summary).toMatch(/4 baris data/);
    expect(body.profile).toMatchObject({ rows: 4, sheet: "Nilai Kelas" });
    expect(body.outputs).toEqual(["rekap-nilai-ringkasan.xlsx"]);
    const list = (await app.inject({ url: "/api/personas/dosen/results", headers: auth })).json();
    expect(list.files.map((f: { name: string }) => f.name)).toContain("rekap-nilai-ringkasan.xlsx");
    const dl = await app.inject({ url: "/api/personas/dosen/results/rekap-nilai-ringkasan.xlsx", headers: auth });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers["content-type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(dl.headers["content-disposition"]).toMatch(/attachment; filename="rekap-nilai-ringkasan.xlsx"/);
    expect(dl.rawPayload.subarray(0, 2).toString()).toBe("PK");
    for (const bad of ["..%2Fpersona.yaml", "%2E%2E%2F%2E%2E%2Fconfig.json", "persona.yaml"]) {
      expect((await app.inject({ url: `/api/personas/dosen/results/${bad}`, headers: auth })).statusCode, bad).toBe(404);
    }
    const run = (await app.inject({ url: `/api/runs/${body.runId}`, headers: auth })).json();
    expect(run.run).toMatchObject({ source: "file", title: "Uji pertama dengan berkas", status: "queued" });
    expect(run.outputs).toEqual(["rekap-nilai-ringkasan.xlsx"]);
    transition(db, body.runId, "canceled");
  });
});

describe("tool tabel internal (C5)", () => {
  it("baca, hitung, tulis hanya untuk run yang berjalan; dry-run tidak boleh menulis; pagar path", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x" });
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: auth, payload });
    expect((await post("/internal/table/read", { runId: run.id, file: "knowledge/rekap-nilai.xlsx" })).statusCode).toBe(409);
    transition(db, run.id, "running");
    const read = (await post("/internal/table/read", { runId: run.id, file: "knowledge/rekap-nilai.xlsx", limit: 2 })).json();
    expect(read).toMatchObject({ sheet: "Nilai Kelas", total: 4, offset: 0 });
    expect(read.rows).toHaveLength(2);
    const q = (await post("/internal/table/query", { runId: run.id, file: "rekap-nilai.xlsx", query: { groupBy: ["Kelas"], aggregate: [{ fn: "avg", column: "Tugas" }] } })).json();
    expect(q.rows).toEqual([["A", 78.5], ["B", 75]]);
    expect((await post("/internal/table/read", { runId: run.id, file: "../../config.json.csv" })).json().error).toMatch(/Arsip atau folder hasil/);
    expect((await post("/internal/table/query", { runId: run.id, file: "rekap-nilai.xlsx", query: { groupBy: ["Prodi"] } })).json().error).toMatch(/Kolom "Prodi" tidak ada/);
    const w = await post("/internal/table/write", { runId: run.id, name: "../nilai-akhir.xlsx", sheets: [{ name: "Nilai", header: ["Nama", "Akhir"], rows: [["Ana", 84.1]] }] });
    expect(w.json()).toMatchObject({ name: "nilai-akhir.xlsx", path: "hasil/nilai-akhir.xlsx" });
    expect((await readSheets(outputPath("dosen", "nilai-akhir.xlsx")))[0]!.rows).toEqual([["Nama", "Akhir"], ["Ana", 84.1]]);
    expect((await post("/internal/table/write", { runId: run.id, name: "skrip.sh", sheets: [{ name: "x", header: ["a"], rows: [] }] })).statusCode).toBe(400);
    transition(db, run.id, "canceled");
    const dry = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x", phase: "dry" });
    transition(db, dry.id, "running");
    expect((await post("/internal/table/write", { runId: dry.id, name: "x.csv", sheets: [{ name: "x", header: ["a"], rows: [] }] })).statusCode).toBe(403);
    transition(db, dry.id, "canceled");
  });

  it("server MCP claudia: table_read, table_query, table_write lewat stdio", async () => {
    const port = (app.server.address() as AddressInfo).port;
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x" });
    transition(db, run.id, "running");
    const mcp = spawn(process.execPath, [path.resolve(here, "..", "..", "..", "packages", "mcp", "dist", "main.js")], {
      env: { ...process.env, CLAUDIA_API: `http://127.0.0.1:${port}`, CLAUDIA_TOKEN: cfg.apiToken, CLAUDIA_RUN_ID: String(run.id), CLAUDIA_PERSONA: "dosen" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    const pending = new Map<number, (v: { result?: Record<string, unknown> }) => void>();
    readline.createInterface({ input: mcp.stdout! }).on("line", (line) => {
      const msg = JSON.parse(line) as { id?: number };
      if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    });
    let next = 1;
    const rpc = (method: string, params: unknown) =>
      new Promise<{ result?: Record<string, unknown> }>((resolve) => {
        const id = next++;
        pending.set(id, resolve);
        mcp.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    const text = (r: { result?: Record<string, unknown> }) => (r.result!.content as { text: string }[])[0]!.text;
    try {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "uji", version: "1" } });
      mcp.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      const tools = ((await rpc("tools/list", {})).result!.tools as { name: string }[]).map((t) => t.name);
      expect(tools).toEqual(expect.arrayContaining(["table_read", "table_query", "table_write"]));
      expect(text(await rpc("tools/call", { name: "table_read", arguments: { file: "knowledge/rekap-nilai.xlsx", limit: 1 } }))).toMatch(/Lembar "Nilai Kelas"[\s\S]*NIM \| Nama[\s\S]*Masih ada 3 baris: panggil lagi dengan offset 1/);
      const q = text(await rpc("tools/call", { name: "table_query", arguments: {
        file: "rekap-nilai.xlsx",
        derive: [{ as: "Akhir", weights: { Tugas: 0.3, UTS: 0.3, UAS: 0.4 } }],
        columns: ["Nama", "Akhir"], sort: [{ column: "Akhir", dir: "desc" }],
      } }));
      expect(q).toMatch(/Citra Maharani \| 88\.6/);
      expect(q).toMatch(/1 baris tanpa angka lengkap/);
      expect(text(await rpc("tools/call", { name: "table_write", arguments: { name: "akhir.xlsx", sheets: [{ name: "Akhir", header: ["Nama"], rows: [["Ana"]] }] } }))).toMatch(/Tersimpan: hasil\/akhir\.xlsx/);
      const denied = await rpc("tools/call", { name: "table_read", arguments: { file: "knowledge/pribadi/x.csv" } });
      expect(denied.result!.isError).toBe(true);
    } finally {
      mcp.kill();
      transition(db, run.id, "canceled");
    }
  });
});

describe("e2e: contoh role pack → Claude palsu memakai tool tabel → hasil ke layar dan chat", () => {
  it("berjalan tanpa Claude asli dan tanpa situs", async () => {
    sent.text.length = 0;
    sent.files.length = 0;
    const start = (await app.inject({ method: "POST", url: "/api/personas/dosen/first-mission", headers: auth, payload: { sample: "rekap-nilai" } })).json();
    expect(start.summary).toMatch(/12 baris data/);
    const run = claimNextRun(db, 9)!;
    expect(run.id).toBe(start.runId);
    const done = await executeRun({ db, config: loadConfig() }, run);
    expect(done.status).toBe("succeeded");
    expect(done.result_text).toMatch(/Claude palsu, bukan hasil Claude asli[\s\S]*Tabel diperiksa tersimpan di hasil\/hasil-latihan\.xlsx/);
    const detail = (await app.inject({ url: `/api/runs/${run.id}`, headers: auth })).json();
    expect(detail.outputs).toEqual(expect.arrayContaining(["contoh-rekap-nilai-ringkasan.xlsx", "hasil-latihan.xlsx"]));
    for (let i = 0; i < 100 && sent.files.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(sent.files.map((f) => f.name).sort()).toEqual(["contoh-rekap-nilai-ringkasan.xlsx", "hasil-latihan.xlsx"]);
    expect(sent.text.join("\n")).toMatch(/Misi «Uji pertama dengan berkas» \([^)]+\) selesai/);
  });
});
