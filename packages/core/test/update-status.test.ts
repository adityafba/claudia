import { describe, it, expect, vi } from "vitest";
import { loadConfig, openDb, applyUpdate, updateStatus, checkAndStore, getUpdateState, setUpdateState, pnpmVersionFrom, UpdateError } from "../src/index.js";
import { useUpdateFixture, g, fakeDeps, type Fixture } from "./helpers/update-fixture.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let fx: Fixture;
useUpdateFixture((f) => (fx = f));

describe("status, penyimpanan hasil, dan state", () => {
  it("checkAndStore menulis cache + config.update; updateStatus membacanya tanpa jaringan", async () => {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const db = openDb();
    const r = await checkAndStore(db, { appDir: fx.app, channel: "stable" });
    expect(r.available).toBe(true);
    const cfg = loadConfig();
    expect(cfg.update.available).toBe("0.1.1");
    expect(cfg.update.lastCheckedAt).toBe(r.checkedAt);
    const st = await updateStatus(db, cfg, { appDir: fx.app });
    expect(st).toMatchObject({ available: true, channel: "stable", autoCheck: true, autoInstall: false, canRollback: false });
    expect(st.latest?.version).toBe("0.1.1");
    expect(st.notes).toEqual(["Perbaiki A"]);
    expect(st.state.state).toBe("idle");
    db.close();
  });

  it("gagal periksa menyimpan galat tetapi tidak merusak hasil lama", async () => {
    const db = openDb();
    g(fx.app, "remote", "remove", "origin");
    await expect(checkAndStore(db, { appDir: fx.app, channel: "stable" })).rejects.toBeInstanceOf(UpdateError);
    const st = await updateStatus(db, loadConfig(), { appDir: fx.app });
    expect(st.checkError).toContain("Sumber pembaruan belum diatur");
    expect(st.source.configured).toBe(false);
    db.close();
  });

  it("hasil periksa dari versi lain dianggap basi (sesudah pembaruan tidak lagi 'tersedia')", async () => {
    fx.release("0.1.1", "A", "v0.1.1");
    const db = openDb();
    await checkAndStore(db, { appDir: fx.app, channel: "stable" });
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
    const st = await updateStatus(db, loadConfig(), { appDir: fx.app });
    expect(st.available).toBe(false);
    expect(st.canRollback).toBe(true);
    expect(st.previous?.version).toBe("0.1.0");
    db.close();
  });

  it("state 'applying' dari proses yang sudah mati terbaca gagal", () => {
    const db = openDb();
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: 2_147_483_000, at: new Date(Date.now() - 60_000).toISOString() });
    expect(getUpdateState(db)).toMatchObject({ state: "failed" });
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: process.pid });
    expect(getUpdateState(db).state).toBe("applying");
    db.close();
  });

  it("pnpmVersionFrom membaca packageManager", () => {
    expect(pnpmVersionFrom(fx.work)).toBe("10.28.0");
    expect(pnpmVersionFrom(fx.root)).toBeNull();
  });
});
