import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { kvGet, kvSet, maskUrl, setUpdateState } from "@claudia/core";
import { g, updateFixture, type UpdateFixture } from "./helpers/update.js";

// Bagian lain API pembaruan: update-periksa.test.ts (check, settings) dan update-pasang.test.ts (apply, rollback).
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let f: UpdateFixture;
beforeAll(() => { f = updateFixture(); });
afterAll(() => f.cleanup());

describe("API pembaruan: sumber dan autentikasi", () => {
  it("PUT sumber memerlukan token, memvalidasi HTTPS/SSH/path absolut, dan menghapus cache sumber lama", async () => {
    const { app, db, remote, appDir, send } = f;
    expect((await app.inject({ method: "PUT", url: "/api/update/source", payload: { url: remote } })).statusCode).toBe(401);
    for (const url of ["", "repo/relatif", "http://example.com/a.git", "file:///tmp/a.git", "ext::sh -c evil", "--upload-pack=x", "https://", "https://example.com/a\n.git"]) {
      const r = await send("PUT", "/api/update/source", { url });
      expect(r.statusCode, url).toBe(400);
      expect(r.json().error).toMatch(/sumber/i);
    }
    expect((await send("PUT", "/api/update/source", {})).statusCode).toBe(400);
    for (const url of ["https://github.com/pemilik/claudia.git", "ssh://git@github.com/pemilik/claudia.git", "git@github.com:pemilik/claudia.git", remote]) {
      kvSet(db, "update.check", "hasil sumber lama");
      const r = await send("PUT", "/api/update/source", { url: ` ${url} ` });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().source).toEqual({ configured: true, url: maskUrl(url) });
      expect(g(appDir, "remote", "get-url", "origin")).toBe(url);
    }
    setUpdateState(db, { state: "applying", message: "Uji", pid: process.pid });
    expect((await send("PUT", "/api/update/source", { url: remote })).statusCode).toBe(409);
    setUpdateState(db, { state: "idle", message: "" });
    expect(kvGet(db, "update.check")).toBe("");
  });
  it("wajib token; /api/health memuat versi dan commit", async () => {
    const { app } = f;
    expect((await app.inject({ url: "/api/update" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/update/apply", payload: {} })).statusCode).toBe(401);
    const h = (await app.inject({ url: "/api/health" })).json();
    expect(h).toMatchObject({ ok: true, version: "0.1.0", commit: "abc1234" });
  });

  it("tanpa remote origin: status memberi petunjuk, check mengembalikan pesan, apply ditolak", async () => {
    const { appDir, get, send, spawned } = f;
    g(appDir, "remote", "rename", "origin", "asal");
    const s = (await get("/api/update")).json();
    expect(s.source).toMatchObject({ configured: false, url: null });
    expect(s.source.hint).toContain("claudia update --sumber");
    const c = (await send("POST", "/api/update/check")).json();
    expect(c.error).toContain("Sumber pembaruan belum diatur");
    const a = await send("POST", "/api/update/apply");
    expect(a.statusCode).toBe(409);
    expect(a.json().error).toContain("Sumber pembaruan belum diatur");
    expect(spawned).toHaveLength(0);
    g(appDir, "remote", "rename", "asal", "origin");
  });
});
