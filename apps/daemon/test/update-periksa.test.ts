import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { kvGet, loadConfig } from "@claudia/core";
import { updateFixture, type UpdateFixture } from "./helpers/update.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let f: UpdateFixture;
beforeAll(() => { f = updateFixture(); });
afterAll(() => f.cleanup());

describe("API pembaruan: pemeriksaan dan pengaturan", () => {
  it("GET /api/update: status awal tanpa menyentuh jaringan", async () => {
    const r = await f.get("/api/update");
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s).toMatchObject({
      state: { state: "idle" }, channel: "stable", autoCheck: true, autoInstall: false, available: false, latest: null,
      canRollback: false, previous: null, busy: { running: 0, waitingApproval: 0 },
    });
    expect(s.current.version).toBe("0.1.0");
    expect(s.source).toEqual({ configured: true, url: f.remote });
  });

  it("POST /api/update/check menemukan rilis baru dan GET menyajikan catatan dari cache", async () => {
    f.release("0.1.1", "Perbaiki rekap tugas", "v0.1.1");
    const r = await f.send("POST", "/api/update/check");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ available: true, error: null, latest: { version: "0.1.1", ref: "v0.1.1" }, notes: ["Perbaiki rekap tugas"] });
    expect(kvGet(f.db, "update.check")).toContain("0.1.1");
    expect(loadConfig().update.available).toBe("0.1.1");
    const s = (await f.get("/api/update")).json();
    expect(s.available).toBe(true);
    expect(s.lastCheckedAt).toBeTruthy();
    expect(s.state.state).toBe("idle");
  });

  it("PUT /api/update/settings mengubah kanal dan sakelar; masukan salah ditolak", async () => {
    const r = await f.send("PUT", "/api/update/settings", { channel: "main", autoInstall: true, autoCheck: false });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ channel: "main", autoInstall: true, autoCheck: false, available: false });
    expect(loadConfig().update).toMatchObject({ channel: "main", autoInstall: true, autoCheck: false });
    expect((await f.send("PUT", "/api/update/settings", { channel: "nightly" })).statusCode).toBe(400);
    await f.send("PUT", "/api/update/settings", { channel: "stable", autoInstall: false, autoCheck: true });
  });
});
