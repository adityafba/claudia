import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { openDb, kvGet, kvSet, paths, applyUpdate, rollback, readPrevious } from "../src/index.js";
import { useUpdateFixture, fakeDeps, pkgVersion, type Fixture } from "./helpers/update-fixture.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let fx: Fixture;
useUpdateFixture((f) => (fx = f));

describe("rollback", () => {
  async function updated() {
    fx.release("0.1.1", "Perbaiki A", "v0.1.1");
    const db = openDb();
    kvSet(db, "marker", "sebelum");
    db.close();
    await applyUpdate({ appDir: fx.app, channel: "stable", deps: fakeDeps(fx.app) });
  }

  it("mengembalikan folder lama; database tidak dipulihkan bila skema sama", async () => {
    await updated();
    const db = openDb();
    kvSet(db, "marker", "sesudah");
    db.close();
    const deps = fakeDeps(fx.app);
    const r = await rollback({ appDir: fx.app, deps });
    expect(r.to.version).toBe("0.1.0");
    expect(r.dbRestored).toBe(false);
    expect(pkgVersion(fx.app)).toBe("0.1.0");
    expect(fs.existsSync(`${fx.app}.prev`)).toBe(false);
    expect(fs.existsSync(`${fx.app}.bad`)).toBe(false);
    expect(readPrevious()).toBeNull();
    expect(deps.calls).toEqual(["restart"]);
    const d2 = openDb();
    expect(kvGet(d2, "marker")).toBe("sesudah");
    d2.close();
    await expect(rollback({ appDir: fx.app, deps })).rejects.toMatchObject({ code: "nothing-to-rollback" });
  });

  it("restoreDb=yes memulihkan cadangan database pra-pembaruan (dan menyimpan salinan sebelum rollback)", async () => {
    await updated();
    const db = openDb();
    kvSet(db, "marker", "sesudah");
    db.close();
    const deps = fakeDeps(fx.app);
    const r = await rollback({ appDir: fx.app, restoreDb: "yes", deps });
    expect(r.dbRestored).toBe(true);
    expect(deps.calls).toEqual(["stop", "start"]);
    const d2 = openDb();
    expect(kvGet(d2, "marker")).toBe("sebelum");
    d2.close();
    expect(fs.existsSync(`${paths().db}.before-rollback`)).toBe(true);
  });

  it("restoreDb=auto memulihkan bila skema berubah sejak sebelum pembaruan", async () => {
    await updated();
    const meta = readPrevious()!;
    fs.writeFileSync(path.join(fx.home, ".previous-version"), JSON.stringify({ ...meta, schemaBefore: 0 }));
    const r = await rollback({ appDir: fx.app, deps: fakeDeps(fx.app) });
    expect(r.dbRestored).toBe(true);
  });
});
