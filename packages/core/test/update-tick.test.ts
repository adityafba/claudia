import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { loadConfig, updateConfig, openDb, kvSet, enqueueRun, updateTick, prepareTrialHome, updateNoticeText, type CheckResult } from "../src/index.js";
import { useUpdateFixture, seedPersona, type Fixture } from "./helpers/update-fixture.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let fx: Fixture;
useUpdateFixture((f) => (fx = f));

describe("prepareTrialHome", () => {
  it("menyalin data tanpa menyentuh asli, membatalkan run antre, mengalihkan port API", () => {
    const db = openDb();
    seedPersona(db);
    const run = enqueueRun(db, { personaId: "x", source: "manual", prompt: "kerja nyata" });
    const port = loadConfig().apiPort;
    const dir = prepareTrialHome(db);
    expect(dir.startsWith(fx.home)).toBe(true);
    const copy = openDb(path.join(dir, "claudia.db"));
    expect((copy.prepare("SELECT status FROM runs WHERE id = ?").get(run.id) as { status: string }).status).toBe("canceled");
    copy.close();
    expect((db.prepare("SELECT status FROM runs WHERE id = ?").get(run.id) as { status: string }).status).toBe("queued");
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    expect(cfg.apiPort).not.toBe(port);
    expect(fs.statSync(path.join(dir, "config.json")).mode & 0o777).toBe(0o600);
    db.close();
  });
});

describe("updateTick: cek harian, notifikasi sekali per versi, autoInstall", () => {
  const WIB = (hhmm: string, day = "2026-12-12") => new Date(`${day}T${hhmm}:00+07:00`);
  const result = (version: string, notes = ["a", "b", "c"]): CheckResult => ({
    channel: "stable",
    current: { version: "0.1.0", commit: "a".repeat(40) },
    latest: { version, commit: `${version}`.padEnd(40, "b"), ref: `v${version}` },
    available: true,
    notes,
    checkedAt: new Date().toISOString(),
    source: "x",
  });

  function harness(r: () => CheckResult) {
    const db = openDb();
    const sent: string[] = [];
    let applies = 0;
    let checks = 0;
    const deps = {
      db,
      config: () => loadConfig(),
      check: async () => {
        checks++;
        const x = r();
        kvSet(db, "update.check", JSON.stringify(x));
        return x;
      },
      notify: async (t: string) => void sent.push(t),
      apply: () => void applies++,
    };
    return { db, deps, sent, count: () => ({ applies, checks }) };
  }

  it("tidak memeriksa sebelum 03:30 lokal; sekali sehari sesudahnya; notifikasi sekali per versi", async () => {
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("03:00"));
    expect(h.count().checks).toBe(0);
    await updateTick(h.deps, WIB("03:31"));
    await updateTick(h.deps, WIB("03:32"));
    await updateTick(h.deps, WIB("15:00"));
    expect(h.count().checks).toBe(1);
    expect(h.sent).toEqual(["Pembaruan Claudia tersedia: v0.2.1 — 3 perbaikan. Buka Pengaturan → Pembaruan."]);
    await updateTick(h.deps, WIB("03:40", "2026-12-13")); // hari berikutnya, versi sama: cek lagi tetapi tidak notifikasi lagi
    expect(h.count().checks).toBe(2);
    expect(h.sent).toHaveLength(1);
    await updateTick({ ...h.deps, check: async () => result("0.2.2", []) }, WIB("03:40", "2026-12-14"));
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]).toBe("Pembaruan Claudia tersedia: v0.2.2. Buka Pengaturan → Pembaruan.");
    h.db.close();
  });

  it("autoCheck mati: tidak melakukan apa pun", async () => {
    updateConfig((c) => void (c.update.autoCheck = false));
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("04:00"));
    expect(h.count().checks).toBe(0);
    h.db.close();
  });

  it("autoInstall hanya di jam sepi, tanpa run berjalan / menunggu izin, sekali per versi", async () => {
    updateConfig((c) => void (c.update.autoInstall = true));
    const h = harness(() => result("0.2.1"));
    seedPersona(h.db);
    const running = enqueueRun(h.db, { personaId: "x", source: "manual", prompt: "p" });
    h.db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(running.id);
    await updateTick(h.deps, WIB("03:45"));
    expect(h.count().applies).toBe(0); // ada run berjalan
    h.db.prepare("UPDATE runs SET status = 'succeeded' WHERE id = ?").run(running.id);
    await updateTick(h.deps, WIB("03:50"));
    expect(h.count().applies).toBe(1);
    await updateTick(h.deps, WIB("03:55"));
    expect(h.count().applies).toBe(1); // satu percobaan per versi
    h.db.close();
  });

  it("autoInstall tidak jalan di luar jam sepi dan menunggu bila ada approval pending", async () => {
    updateConfig((c) => void (c.update.autoInstall = true));
    const h = harness(() => result("0.2.1"));
    await updateTick(h.deps, WIB("09:00"));
    expect(h.count().applies).toBe(0);
    h.db.close();
    const h2 = harness(() => result("0.2.1"));
    seedPersona(h2.db);
    const run = enqueueRun(h2.db, { personaId: "x", source: "manual", prompt: "p" });
    h2.db.prepare("UPDATE runs SET status = 'waiting_approval' WHERE id = ?").run(run.id);
    await updateTick(h2.deps, WIB("04:00", "2026-12-13"));
    expect(h2.count().applies).toBe(0);
    h2.db.close();
  });

  it("teks pemberitahuan: kanal main memakai commit pendek", () => {
    expect(updateNoticeText({ latest: { version: "0.1.0", commit: "abcdef1234", ref: "main" }, notes: ["x"] })).toBe(
      "Pembaruan Claudia tersedia: main abcdef1 — 1 perbaikan. Buka Pengaturan → Pembaruan.",
    );
  });
});
