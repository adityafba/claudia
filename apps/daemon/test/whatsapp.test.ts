import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, events, kvGet, setLogger, activeChannels, Worker, Scheduler, type ClaudiaEvent, type Config, type DB,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";
import { qrMatrix, qrPngDataUrl } from "../src/gateway/qr.js";
import { startWhatsApp, whatsAppAuthDir, whatsAppView } from "../src/gateway/whatsapp.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
let config: () => Config;
let worker: Worker;
let stop: (() => Promise<void>) | undefined;
let off: () => void;
let seen: ClaudiaEvent[];
let logged = "";
const syncChannels = vi.fn(async () => undefined);
const QR = "2@KODE-RAHASIA-UJI,abc,def,ghi";

/** Tiruan Baileys berbentuk CommonJS lama saat di-import(): `default` = objek modul, bukan fungsi. */
function fakeBaileys() {
  const sockets: { ev: EventEmitter; logout: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> }[] = [];
  const state = { creds: {} as { me?: { id: string } } };
  const make = () => {
    const sock = { ev: new EventEmitter(), logout: vi.fn(async () => {}), end: vi.fn(), sendMessage: vi.fn(async () => {}) };
    sockets.push(sock);
    return sock;
  };
  const saveCreds = vi.fn(async () => {
    fs.mkdirSync(whatsAppAuthDir(), { recursive: true });
    fs.writeFileSync(path.join(whatsAppAuthDir(), "creds.json"), JSON.stringify(state.creds));
  });
  const update = (u: Record<string, unknown>, at = sockets.length - 1) => sockets[at]!.ev.emit("connection.update", u);
  const close = (statusCode: number) => update({ connection: "close", lastDisconnect: { error: { output: { statusCode } } } });
  const pair = () => {
    state.creds.me = { id: "628000@s.whatsapp.net" };
    sockets.at(-1)!.ev.emit("creds.update");
    update({ connection: "open" });
  };
  return {
    sockets, state, saveCreds, update, close, pair,
    load: async () => ({
      default: { default: make },
      makeWASocket: make,
      useMultiFileAuthState: async () => ({ state, saveCreds }),
      DisconnectReason: { loggedOut: 401, timedOut: 408, restartRequired: 515 },
    }),
  };
}

async function start(fake = fakeBaileys()) {
  updateConfig((c) => { c.channels.whatsapp.enabled = true; });
  stop = await startWhatsApp({ db, config, worker }, fake.load);
  return fake;
}
const get = async () => (await app.inject({ url: "/api/channels/whatsapp/qr", headers: auth })).json();
const post = async (url: string) => (await app.inject({ method: "POST", url, headers: auth, payload: {} })).json();

beforeAll(() => {
  // tangkap semua yang dicatat, di level mana pun
  const record = (...args: unknown[]) => void (logged += JSON.stringify(args));
  const logger = { trace: record, debug: record, info: record, warn: record, error: record, fatal: record, child: () => logger };
  setLogger(logger as never);
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  config = liveConfig(cfg);
  worker = new Worker({ db, config });
  app = buildServer({ db, config, worker, scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test", syncChannels });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});
beforeEach(() => {
  seen = [];
  off = events.on((e) => { if (e.type === "channel.whatsapp") seen.push(e); });
  syncChannels.mockClear();
  updateConfig((c) => { c.channels.whatsapp.enabled = false; });
  db.prepare("DELETE FROM kv WHERE key = 'whatsapp.state'").run();
  fs.rmSync(whatsAppAuthDir(), { recursive: true, force: true });
});
afterEach(async () => {
  vi.useRealTimers();
  await stop?.();
  stop = undefined;
  off();
});

describe("GET /api/channels/whatsapp/qr", () => {
  it("wajib token", async () => {
    for (const [method, url] of [["GET", "qr"], ["POST", "connect"], ["POST", "logout"]] as const) {
      const res = await app.inject({ method, url: `/api/channels/whatsapp/${url}`, payload: method === "POST" ? {} : undefined });
      expect(res.statusCode).toBe(401);
    }
  });

  it("mati bila kanal nonaktif atau belum berjalan, dan tidak boleh di-cache", async () => {
    const res = await app.inject({ url: "/api/channels/whatsapp/qr", headers: auth });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toMatchObject({ status: "mati", paired: false });
    updateConfig((c) => { c.channels.whatsapp.enabled = true; });
    expect((await get()).status).toBe("mati");
    expect(await startWhatsApp({ db, config: () => ({ ...config(), channels: { ...config().channels, whatsapp: { enabled: false, allowlist: [] } } }), worker }, fakeBaileys().load)).toBeTypeOf("function");
  });

  it("kode QR → menunggu-scan dengan PNG, lalu tersambung tanpa QR; tiap perubahan memancarkan event tanpa isi kode", async () => {
    const fake = await start();
    expect(fs.statSync(whatsAppAuthDir()).mode & 0o777).toBe(0o700);
    seen.length = 0;
    const before = Date.now();
    fake.update({ qr: QR });
    const first = await get();
    expect(first).toMatchObject({ status: "menunggu-scan", paired: false, qrDataUrl: qrPngDataUrl(QR) });
    expect(Date.parse(first.expiresAt) - before).toBeGreaterThan(55_000);
    fake.update({ qr: `${QR}-2` });
    const second = await get();
    expect(second.qrDataUrl).toBe(qrPngDataUrl(`${QR}-2`));
    expect(Date.parse(second.expiresAt) - before).toBeLessThan(25_000);
    fake.pair();
    const connected = await get();
    expect(connected).toMatchObject({ status: "tersambung", paired: true });
    expect(connected.qrDataUrl).toBeUndefined();
    expect(seen.map((e) => e.data)).toEqual([{ status: "menunggu-scan" }, { status: "menunggu-scan" }, { status: "tersambung" }]);
    expect(kvGet(db, "whatsapp.state")).not.toContain("KODE-RAHASIA");
    expect(logged).toContain("WhatsApp terhubung");
    expect(logged).not.toContain("KODE-RAHASIA");
    expect(activeChannels()).toContain("whatsapp");
  });

  it("kode kedaluwarsa tidak dikirim lagi", async () => {
    const fake = await start();
    fake.update({ qr: QR });
    const view = whatsAppView(db, true, Date.now() + 61_000);
    expect(view).toMatchObject({ status: "menunggu-scan", message: "Menunggu kode baru…" });
    expect(view.qrDataUrl).toBeUndefined();
  });

  it("paket belum terpasang → galat dengan petunjuk", async () => {
    updateConfig((c) => { c.channels.whatsapp.enabled = true; });
    stop = await startWhatsApp({ db, config, worker }, async () => { throw new Error("ERR_MODULE_NOT_FOUND"); });
    expect(await get()).toMatchObject({ status: "galat", message: expect.stringContaining("claudia channel whatsapp-install") });
  });

  it("juga jalan dengan modul ESM (default = fungsi pembuat sambungan)", async () => {
    updateConfig((c) => { c.channels.whatsapp.enabled = true; });
    const fake = fakeBaileys();
    const load = async () => {
      const { makeWASocket, ...rest } = await fake.load();
      return { ...rest, default: makeWASocket };
    };
    stop = await startWhatsApp({ db, config, worker }, load);
    expect(fake.sockets).toHaveLength(1);
  });

  it("sesi tersimpan tidak terbaca → galat, bukan macet di Menyiapkan", async () => {
    updateConfig((c) => { c.channels.whatsapp.enabled = true; });
    const fake = fakeBaileys();
    const load = async () => ({ ...(await fake.load()), useMultiFileAuthState: async () => { throw new Error("rusak"); } });
    await expect(startWhatsApp({ db, config, worker }, load)).rejects.toThrow("rusak");
    expect(await get()).toMatchObject({ status: "galat", message: expect.stringContaining("gagal dimulai") });
  });

  it("kode habis sebelum pernah tertaut → berhenti mencoba; restart setelah scan → menyambung lagi", async () => {
    vi.useFakeTimers();
    const fake = await start();
    fake.close(408);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.sockets).toHaveLength(1);
    expect(await get()).toMatchObject({ status: "galat", message: expect.stringContaining("habis waktu") });
    await stop!();

    const again = await start();
    again.update({ isNewLogin: true });
    again.close(515);
    expect((await get()).status).toBe("menunggu-scan");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(again.sockets).toHaveLength(2);
  });

  it("sambungan putus dicoba lagi, tetapi tidak setelah kanal dihentikan", async () => {
    vi.useFakeTimers();
    const fake = await start();
    fake.close(428);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.sockets).toHaveLength(2);
    fake.close(428);
    await stop!();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.sockets).toHaveLength(2);
  });

  it("diputus dari HP → sesi dibuang dan tidak ditulis ulang", async () => {
    const fake = await start();
    fake.pair();
    fake.close(401);
    expect(fs.existsSync(whatsAppAuthDir())).toBe(false);
    fake.sockets[0]!.ev.emit("creds.update");
    expect(fs.existsSync(whatsAppAuthDir())).toBe(false);
    expect(await get()).toMatchObject({ status: "galat", paired: false });
  });
});

describe("sambungkan dan putuskan", () => {
  it("Sambungkan mengaktifkan kanal dan memulai sambungan sekarang juga", async () => {
    const res = await post("/api/channels/whatsapp/connect");
    expect(res.status).toBe("menunggu-scan");
    expect(config().channels.whatsapp.enabled).toBe(true);
    expect(syncChannels).toHaveBeenCalledOnce();
    expect(kvGet(db, "channels.restart")).toBeTruthy();
  });

  it("Putuskan melepas perangkat, mematikan kanal, dan menghapus folder sesi", async () => {
    const fake = await start();
    fake.pair();
    expect(fs.existsSync(path.join(whatsAppAuthDir(), "creds.json"))).toBe(true);
    expect(await post("/api/channels/whatsapp/logout")).toEqual({ ok: true, unlinked: true });
    expect(fake.sockets[0]!.logout).toHaveBeenCalledOnce();
    expect(syncChannels).toHaveBeenCalledOnce();
    expect(config().channels.whatsapp.enabled).toBe(false);
    expect(fs.existsSync(whatsAppAuthDir())).toBe(false);
    fake.sockets[0]!.ev.emit("creds.update");
    expect(fs.existsSync(whatsAppAuthDir())).toBe(false);
    expect(await get()).toMatchObject({ status: "mati", paired: false });
  });

  it("memberi tahu bila perangkat di HP tidak bisa dilepas", async () => {
    const fake = await start();
    fake.pair();
    fake.sockets[0]!.logout.mockRejectedValueOnce(new Error("Connection Closed"));
    expect(await post("/api/channels/whatsapp/logout")).toEqual({ ok: true, unlinked: false });
    expect(fs.existsSync(whatsAppAuthDir())).toBe(false);
  });
});

/** Sidik jari keluaran yang sudah dibaca benar oleh pembaca QR macOS (CIDetector), versi 1–40. */
describe("pembuat QR", () => {
  it("keluaran tidak berubah", () => {
    const hash = (text: string) => crypto.createHash("sha256").update(JSON.stringify(qrMatrix(text))).digest("hex").slice(0, 16);
    expect([hash("Claudia"), hash("x".repeat(240)), hash("y".repeat(1200))]).toEqual(["c95974178478380a", "9c7d68d8c49a63cc", "655d0817827f7c64"]);
    expect(() => qrPngDataUrl("z".repeat(3000))).toThrow("terlalu panjang");
  });
});
