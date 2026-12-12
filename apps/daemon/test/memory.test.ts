import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, transition, listMemories, addMemory, nowIso,
  Worker, Scheduler, type Config, type DB,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { handleMessage } from "../src/gateway/commands.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
const here = path.dirname(fileURLToPath(import.meta.url));

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; c.memory.chatResumeHours = 6; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});
afterAll(async () => { await app.close(); });

describe("API ingatan", () => {
  it("wajib token; validasi masukan dalam Bahasa Indonesia", async () => {
    expect((await app.inject({ url: "/api/memories" })).statusCode).toBe(401);
    const bad = await app.inject({ method: "POST", url: "/api/memories", headers: auth, payload: { scope: "pemilik", text: "x" } });
    expect(bad.statusCode).toBe(400);
    const secret = await app.inject({ method: "POST", url: "/api/memories", headers: auth, payload: { scope: "owner", text: "password email: kopi123" } });
    expect(secret.statusCode).toBe(400);
    expect(secret.json().error).toMatch(/tidak boleh berisi password/);
    expect((await app.inject({ method: "POST", url: "/api/memories", headers: auth, payload: { scope: "persona", personaId: "hilang", text: "Hal penting" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: "/api/memories/9999", headers: auth, payload: { pinned: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: "/api/memories/9999", headers: auth })).statusCode).toBe(404);
  });

  it("tambah → daftar → ubah → sematkan → lupakan → ekspor", async () => {
    const add = await app.inject({ method: "POST", url: "/api/memories", headers: auth, payload: { scope: "persona", personaId: "dosen", kind: "preferensi", text: "Rekap nilai dalam tabel", pinned: false } });
    expect(add.statusCode).toBe(201);
    const m = add.json();
    expect(m).toMatchObject({ scope: "persona", persona_id: "dosen", kind: "preferensi", pinned: false, source: "pemilik" });
    const list = (await app.inject({ url: "/api/memories?persona=dosen&includeOwner=1", headers: auth })).json();
    expect(list.memories.map((x: { id: number }) => x.id)).toContain(m.id);
    const search = (await app.inject({ url: `/api/memories?q=${encodeURIComponent("tabel")}`, headers: auth })).json();
    expect(search.memories[0].id).toBe(m.id);
    const patched = await app.inject({ method: "PATCH", url: `/api/memories/${m.id}`, headers: auth, payload: { text: "Rekap nilai selalu dalam tabel", pinned: true } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ text: "Rekap nilai selalu dalam tabel", pinned: true });
    expect((await app.inject({ method: "PATCH", url: `/api/memories/${m.id}`, headers: auth, payload: { kind: "jejak" } })).statusCode).toBe(400);
    const stats = (await app.inject({ url: "/api/memories/stats", headers: auth })).json();
    expect(stats.pinned).toBeGreaterThanOrEqual(1);
    const ex = await app.inject({ url: "/api/memories/export", headers: auth });
    expect(ex.headers["content-disposition"]).toMatch(/attachment; filename="ingatan-claudia-/);
    expect(ex.json().memories.map((x: { id: number }) => x.id)).toContain(m.id);
    expect((await app.inject({ method: "DELETE", url: `/api/memories/${m.id}`, headers: auth })).json()).toEqual({ ok: true });
    expect((await app.inject({ url: "/api/memories?persona=dosen", headers: auth })).json().memories.map((x: { id: number }) => x.id)).not.toContain(m.id);
    const withForgotten = (await app.inject({ url: "/api/memories?persona=dosen&includeForgotten=1", headers: auth })).json();
    const auditRow = withForgotten.memories.find((x: { id: number }) => x.id === m.id);
    expect(auditRow).toBeTruthy();
    expect(auditRow.text).toBe("");
    expect(auditRow.forgotten_at).toBeTruthy();
  });

  it("lupakan semua tentang X (pratinjau dryRun lalu hapus)", async () => {
    for (const text of ["Ibu Rina koordinator prodi", "Rapat dengan Ibu Rina tiap Jumat"]) {
      await app.inject({ method: "POST", url: "/api/memories", headers: auth, payload: { scope: "owner", text } });
    }
    expect((await app.inject({ method: "POST", url: "/api/memories/forget", headers: auth, payload: { about: "x" } })).statusCode).toBe(400);
    const preview = (await app.inject({ method: "POST", url: "/api/memories/forget", headers: auth, payload: { about: "Ibu Rina", dryRun: true } })).json();
    expect(preview.count).toBe(2);
    expect(preview.preview).toHaveLength(2);
    expect((await app.inject({ method: "POST", url: "/api/memories/forget", headers: auth, payload: { about: "Ibu Rina" } })).json()).toEqual({ count: 2 });
  });
});

describe("chat: ingat / lupakan / jendela sesi", () => {
  const deps = () => ({ db, config: () => cfg, worker: new Worker({ db, config: () => cfg }) });

  it("ingat: (persona aktif) dan ingat semua: (pemilik); kalimat biasa tetap dikerjakan persona", () => {
    expect(handleMessage(deps(), "telegram", "7", "ingat: kelas B pindah ke ruang 301")).toMatch(/Diingat untuk persona dosen/);
    expect(handleMessage(deps(), "telegram", "7", "Ingat semua: saya tidak bisa dihubungi hari Minggu")).toMatch(/semua persona/);
    expect(handleMessage(deps(), "telegram", "7", "/ingat bobot UAS 40%")).toMatch(/Diingat/);
    const mine = listMemories(db, { personaId: "dosen", includeOwner: true });
    expect(mine.find((m) => m.text === "kelas B pindah ke ruang 301")).toMatchObject({ scope: "persona", pinned: 1, source: "pemilik" });
    expect(mine.find((m) => m.text.startsWith("saya tidak bisa"))).toMatchObject({ scope: "owner", kind: "fakta" });
    expect(handleMessage(deps(), "telegram", "7", "ingat: PIN saya 123456")).toMatch(/^Gagal: .*PIN/);
    const queued = handleMessage(deps(), "telegram", "7", "ingat besok ada rapat?");
    expect(queued).toMatch(/Sedang dikerjakan/);
  });

  it("lupakan: menghapus ingatan yang cocok", () => {
    expect(handleMessage(deps(), "telegram", "7", "lupakan: ruang 301")).toBe('🧹 1 ingatan tentang "ruang 301" dilupakan.');
    expect(handleMessage(deps(), "telegram", "7", "lupakan: tidak ada yang cocok")).toMatch(/Tidak ada ingatan/);
  });

  it("sesi chat dilanjutkan dalam jendela, dimulai baru bila sudah lama", () => {
    db.prepare("UPDATE chats SET session_id = 's-lama', updated_at = ? WHERE channel = 'telegram' AND sender = '7'").run(nowIso());
    handleMessage(deps(), "telegram", "7", "lanjut ya");
    const warm = db.prepare("SELECT resume_session_id FROM runs WHERE chat_ref = 'telegram:7' ORDER BY id DESC LIMIT 1").get() as { resume_session_id: string | null };
    expect(warm.resume_session_id).toBe("s-lama");
    const old = new Date(Date.now() - 7 * 3_600_000).toISOString();
    db.prepare("UPDATE chats SET session_id = 's-lama', updated_at = ? WHERE channel = 'telegram' AND sender = '7'").run(old);
    handleMessage(deps(), "telegram", "7", "halo lagi");
    const cold = db.prepare("SELECT resume_session_id FROM runs WHERE chat_ref = 'telegram:7' ORDER BY id DESC LIMIT 1").get() as { resume_session_id: string | null };
    expect(cold.resume_session_id).toBeNull();
    expect((db.prepare("SELECT session_id FROM chats WHERE channel = 'telegram' AND sender = '7'").get() as { session_id: string | null }).session_id).toBeNull();
    db.prepare("UPDATE runs SET status = 'canceled' WHERE chat_ref = 'telegram:7' AND status = 'queued'").run();
  });
});

describe("rute internal ingatan (dipakai server MCP)", () => {
  it("persona dari run berjalan; agent ke pemilik = usulan; dry-run ditolak", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x" });
    expect((await app.inject({ method: "POST", url: "/internal/memory/add", headers: auth, payload: { runId: run.id, text: "Hal baru" } })).statusCode).toBe(409);
    transition(db, run.id, "running");
    const p = (await app.inject({ method: "POST", url: "/internal/memory/add", headers: auth, payload: { runId: run.id, text: "Kelas C dibatalkan minggu ini", kind: "keputusan" } })).json();
    expect(p.status).toBe("aktif");
    const o = (await app.inject({ method: "POST", url: "/internal/memory/add", headers: auth, payload: { runId: run.id, text: "Pemilik lebih suka ringkasan pagi", scope: "pemilik" } })).json();
    expect(o.status).toBe("usulan");
    const s = (await app.inject({ method: "POST", url: "/internal/memory/search", headers: auth, payload: { runId: run.id, query: "kelas C" } })).json();
    expect(s.results[0].text).toBe("Kelas C dibatalkan minggu ini");
    // usulan pemilik belum ikut pencarian agent
    const s2 = (await app.inject({ method: "POST", url: "/internal/memory/search", headers: auth, payload: { runId: run.id, query: "ringkasan pagi" } })).json();
    expect(s2.results).toEqual([]);
    const secret = await app.inject({ method: "POST", url: "/internal/memory/add", headers: auth, payload: { runId: run.id, text: "token: ghp_abcdefghijklmnopqrstuvwxyz0123456789" } });
    expect(secret.statusCode).toBe(400);
    const dry = enqueueRun(db, { personaId: "dosen", source: "manual", phase: "dry", prompt: "x" });
    transition(db, dry.id, "running");
    expect((await app.inject({ method: "POST", url: "/internal/memory/add", headers: auth, payload: { runId: dry.id, text: "Tidak boleh" } })).statusCode).toBe(403);
    transition(db, run.id, "canceled");
    transition(db, dry.id, "canceled");
  });

  it("server MCP claudia: memory_add dan memory_search lewat stdio", async () => {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const port = (app.server.address() as AddressInfo).port;
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x" });
    transition(db, run.id, "running");
    addMemory(db, { scope: "owner", kind: "preferensi", text: "Bahasa laporan: Indonesia formal", source: "pemilik" });
    const mcp = spawn(process.execPath, [path.resolve(here, "..", "..", "..", "packages", "mcp", "dist", "main.js")], {
      env: { ...process.env, CLAUDIA_API: `http://127.0.0.1:${port}`, CLAUDIA_TOKEN: cfg.apiToken, CLAUDIA_RUN_ID: String(run.id), CLAUDIA_PERSONA: "dosen" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    const pending = new Map<number, (v: { result?: Record<string, unknown>; error?: unknown }) => void>();
    readline.createInterface({ input: mcp.stdout! }).on("line", (line) => {
      const msg = JSON.parse(line) as { id?: number };
      if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    });
    let next = 1;
    const rpc = (method: string, params: unknown) =>
      new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolve) => {
        const id = next++;
        pending.set(id, resolve);
        mcp.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    try {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "uji", version: "1" } });
      mcp.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      const tools = (await rpc("tools/list", {})).result!.tools as { name: string }[];
      expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["memory_search", "memory_add", "search_knowledge"]));
      const text = (r: { result?: Record<string, unknown> }) => (r.result!.content as { text: string }[])[0]!.text;
      expect(text(await rpc("tools/call", { name: "memory_add", arguments: { text: "Mahasiswa bimbingan: 8 orang", kind: "fakta" } }))).toMatch(/tersimpan/);
      expect(text(await rpc("tools/call", { name: "memory_add", arguments: { text: "Pemilik pensiun 2030", scope: "pemilik" } }))).toMatch(/usulan/);
      const found = text(await rpc("tools/call", { name: "memory_search", arguments: { query: "bimbingan laporan" } }));
      expect(found).toContain("Mahasiswa bimbingan: 8 orang");
      expect(found).toContain("Bahasa laporan: Indonesia formal");
      const refused = await rpc("tools/call", { name: "memory_add", arguments: { text: "password SIAKAD: abc12345" } });
      expect(refused.result!.isError).toBe(true);
    } finally {
      mcp.kill();
      transition(db, run.id, "canceled");
    }
  });
});
