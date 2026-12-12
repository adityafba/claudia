import fs from "node:fs";
import path from "node:path";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { kvGet, openDb, setUpdateState, getUpdateState, paths } from "@claudia/core";
import { updateFixture, type UpdateFixture } from "./helpers/update.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let f: UpdateFixture;
beforeAll(() => { f = updateFixture(); });
afterAll(() => f.cleanup());

describe("API pembaruan: pasang dan kembalikan versi", () => {
  it("POST /api/update/apply: 202, proses terlepas dijalankan, state applying di kv; kedua kali 409", async () => {
    const { db, get, send, spawned } = f;
    const r = await send("POST", "/api/update/apply");
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ state: "applying" });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.cmd).toBe(process.execPath);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "update", "--ya"]);
    expect(spawned[0]!.env.CLAUDIA_HOME).toBe(paths().home);
    const s = (await get("/api/update")).json();
    expect(s.state).toMatchObject({ state: "applying", action: "update" });
    expect(JSON.parse(kvGet(db, "update.state")!).state).toBe("applying");

    const again = await send("POST", "/api/update/apply");
    expect(again.statusCode).toBe(409);
    expect((await send("POST", "/api/update/check")).statusCode).toBe(409);
    expect(spawned).toHaveLength(1);

    // proses terlepas selesai (ditulisnya sendiri ke kv); UI yang polling melihat 'done'
    setUpdateState(db, { state: "done", message: "Claudia diperbarui ke v0.1.1.", action: "update" });
    expect((await get("/api/update")).json().state).toMatchObject({ state: "done", message: expect.stringContaining("v0.1.1") });
  });

  it("apply dengan skipDryRun meneruskan --tanpa-uji-kering", async () => {
    const { db, get, send, spawned } = f;
    spawned.length = 0;
    const r = await send("POST", "/api/update/apply", { skipDryRun: true });
    expect(r.statusCode).toBe(202);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "update", "--ya", "--tanpa-uji-kering"]);
    setUpdateState(db, { state: "failed", message: "Build gagal. Versi lama tetap.", action: "update" });
    expect((await get("/api/update")).json().state).toMatchObject({ state: "failed", message: "Build gagal. Versi lama tetap." });
  });

  it("state 'applying' dari proses mati terbaca gagal supaya UI tidak macet", async () => {
    const { db, get, send } = f;
    setUpdateState(db, { state: "applying", message: "Membangun…", pid: 2_147_483_000, at: new Date(Date.now() - 120_000).toISOString() });
    expect((await get("/api/update")).json().state.state).toBe("failed");
    expect(getUpdateState(db).state).toBe("failed");
    expect((await send("POST", "/api/update/apply")).statusCode).toBe(202); // bisa dicoba lagi
    setUpdateState(db, { state: "idle", message: "" });
  });

  it("rollback: 409 tanpa versi sebelumnya; 202 dengan app.prev + metadata", async () => {
    const { appDir, get, send, spawned } = f;
    spawned.length = 0;
    expect((await send("POST", "/api/update/rollback")).statusCode).toBe(409);
    fs.mkdirSync(`${appDir}.prev`);
    fs.writeFileSync(
      path.join(paths().home, ".previous-version"),
      JSON.stringify({ version: "0.1.0", commit: "a".repeat(40), toVersion: "0.1.1", toCommit: "b".repeat(40), dbBackup: null, schemaBefore: 1, schemaAfter: 1, at: new Date().toISOString() }),
    );
    const s = (await get("/api/update")).json();
    expect(s).toMatchObject({ canRollback: true, previous: { version: "0.1.0" } });
    const r = await send("POST", "/api/update/rollback", { restoreDb: "yes" });
    expect(r.statusCode).toBe(202);
    expect(spawned[0]!.args).toEqual(["/app/apps/cli/dist/main.js", "rollback", "--ya", "--db"]);
    expect((await get("/api/update")).json().state).toMatchObject({ state: "applying", action: "rollback" });
    expect((await send("POST", "/api/update/rollback", { restoreDb: "mungkin" })).statusCode).toBe(400);
  });

  it("db/config tetap utuh: tidak ada rahasia di respons", async () => {
    const text = (await f.get("/api/update")).body;
    expect(text).not.toContain(f.config.apiToken);
    openDb().close();
  });
});
