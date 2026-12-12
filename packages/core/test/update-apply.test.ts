import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { openDb, paths, applyUpdate, getUpdateState, readPrevious, UpdateError, currentRelease, type TrialResult } from "../src/index.js";
import { useUpdateFixture, g, okTrial, fakeDeps, pkgVersion, type Fixture } from "./helpers/update-fixture.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let fx: Fixture;
useUpdateFixture((f) => (fx = f));

describe("applyUpdate: tukar folder", () => {
  it("memasang versi baru di sandingan, menukar, menyimpan satu versi sebelumnya", async () => {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const deps = fakeDeps(fx.app);
    const steps: string[] = [];
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps, onProgress: (m) => steps.push(m) });
    expect(r.status).toBe("updated");
    expect(r.healthVerified).toBe(true);
    expect(pkgVersion(fx.app)).toBe("0.1.1");
    expect(fs.readFileSync(path.join(fx.app, "built.txt"), "utf8")).toBe("ok"); // dibangun di sandingan lalu ikut tertukar
    expect(pkgVersion(`${fx.app}.prev`)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(deps.calls).toEqual(["restart"]);
    const meta = readPrevious()!;
    expect(meta.version).toBe("0.1.0");
    expect(meta.toVersion).toBe("0.1.1");
    expect(fs.existsSync(meta.dbBackup!)).toBe(true);
    expect(steps.join("|")).toContain("Menguji versi baru");
    expect(g(fx.app, "status", "--porcelain")).toBe("?? built.txt"); // tidak ada perubahan selain hasil bangun
    const db = openDb();
    expect(getUpdateState(db)).toMatchObject({ state: "done" });
    db.close();
    expect(fs.readFileSync(path.join(paths().logs, "update.log"), "utf8")).toContain("selesai: v0.1.1");
    // pembaruan kedua mengganti app.prev (tepat satu versi sebelumnya)
    fx.release("0.1.2", "Perbaiki B", "v0.1.2");
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
    expect(pkgVersion(`${fx.app}.prev`)).toBe("0.1.1");
    expect(readPrevious()!.version).toBe("0.1.1");
  });

  it("sudah terbaru: tidak menyentuh apa pun dan tidak memulai ulang", async () => {
    const deps = fakeDeps(fx.app);
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps });
    expect(r.status).toBe("uptodate");
    expect(deps.calls).toEqual([]);
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
  });

  it("verifikasi /api/health gagal: tukar balik otomatis ke versi lama dan mulai ulang lagi", async () => {
    fx.release("0.1.1", "Rusak", "v0.1.1");
    const old = (await currentRelease(fx.app)).commit.slice(0, 7);
    const deps = fakeDeps(fx.app, { health: async () => ({ ok: true, commit: old }) }); // daemon baru tidak pernah naik
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "health", message: expect.stringContaining("kembali ke versi lama") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.failed`)).toBe(false);
    expect(readPrevious()).toBeNull();
    expect(deps.calls).toEqual(["restart", "restart"]);
    const db = openDb();
    expect(getUpdateState(db)).toMatchObject({ state: "failed" });
    db.close();
  });

  it("health tidak menjawab sama sekali: tukar balik", async () => {
    fx.release("0.1.1", "Mati", "v0.1.1");
    let n = 0;
    const deps = fakeDeps(fx.app, { health: async () => (++n <= 1000 ? null : null) });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toBeInstanceOf(UpdateError);
    expect(pkgVersion(fx.app)).toBe("0.1.0");
  });

  it("build gagal: versi lama tak tersentuh, sandingan dibersihkan, layanan tidak dimulai ulang", async () => {
    fx.release("0.1.1", "Tak bisa dibangun", "v0.1.1");
    const deps = fakeDeps(fx.app, {
      buildSteps: async () => [{ label: "Membangun", cmd: process.execPath, args: ["-e", "console.error('BOOM tsc'); process.exit(3)"], timeoutMs: 20_000 }],
    });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "build", message: expect.stringContaining("BOOM tsc") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(deps.calls).toEqual([]);
  });

  it("uji coba (migrasi/doctor/dry-run) gagal: versi lama tetap", async () => {
    fx.release("0.1.1", "Migrasi rusak", "v0.1.1");
    const bad: TrialResult = { ...okTrial, ok: false, doctor: { ok: 1, warn: 0, fail: 1, failed: ["Database"] } };
    const deps = fakeDeps(fx.app, { selfTest: async () => bad });
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps })).rejects.toMatchObject({ code: "smoke", message: expect.stringContaining("Database") });
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.next`)).toBe(false);
    expect(deps.calls).toEqual([]);
  });

  it("layanan tidak terpasang: tetap tertukar, verifikasi dilewati dengan peringatan", async () => {
    fx.release("0.1.1", "Tanpa launchd", "v0.1.1");
    const deps = fakeDeps(fx.app);
    deps.services = { ...deps.services!, restart: async () => ({ restarted: false, note: "Layanan belum terpasang." }) };
    const r = await applyUpdate({ appDir: fx.app, channel: "stable", deps });
    expect(r.healthVerified).toBe(false);
    expect(r.warnings).toContain("Layanan belum terpasang.");
    expect(pkgVersion(fx.app)).toBe("0.1.1");
  });

  it("dua pembaruan bersamaan ditolak oleh kunci", async () => {
    fx.release("0.1.1", "A", "v0.1.1");
    fs.writeFileSync(path.join(fx.home, ".update.lock"), String(process.ppid)); // proses lain yang hidup
    await expect(applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) })).rejects.toMatchObject({ code: "busy" });
  });
});
