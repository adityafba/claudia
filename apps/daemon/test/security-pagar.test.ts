import fs from "node:fs";
import { describe, it, expect, beforeAll } from "vitest";
import { writePersona, loadPersona, personaDir, paths, gitHistory, isEncryptedArchive, type DB } from "@claudia/core";
import { securityFixture, type SecurityFixture } from "./helpers/security.js";

// Bagian dari tes pagar keamanan daemon (lihat security.test.ts), dipisah supaya berjalan paralel.
let db: DB;
let call: SecurityFixture["call"];

beforeAll(() => {
  ({ db, call } = securityFixture());
});

describe("pagar lewat API", () => {
  it("kembalikan versi hanya menerima commit dari riwayat persona", async () => {
    writePersona(db, { ...loadPersona("dosen"), summary: "versi dua" });
    const history = gitHistory(personaDir("dosen"), 10);
    const bad = await call("POST", "/api/personas/dosen/restore", { hash: "deadbeef" });
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    expect(bad.json().error ?? bad.json().message).toContain("Versi itu tidak ada di riwayat persona ini.");
    expect((await call("POST", "/api/personas/dosen/restore", { hash: history.at(-1)!.hash })).json()).toEqual({ ok: true });
    expect(loadPersona("dosen").summary).not.toBe("versi dua");
  });

  it("cadangan lewat API: sandi mengunci arsip dan tidak tercatat di mana pun", async () => {
    const sandi = "gado-gado-pedas-77";
    const r = (await call("POST", "/api/backup", { sandi })).json();
    expect(r).toMatchObject({ encrypted: true, copies: [] });
    expect(isEncryptedArchive(r.file)).toBe(true);
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_log").all())).not.toContain(sandi);
    expect(fs.readFileSync(paths().config, "utf8")).not.toContain(sandi);
    expect((await call("POST", "/api/backup", { sandi: "pendek" })).statusCode).toBe(400);
    expect((await call("POST", "/api/backup", { sandi, keLokasiKedua: true })).statusCode).toBeGreaterThanOrEqual(400);
    const plain = (await call("POST", "/api/backup", {})).json();
    expect(plain.encrypted).toBe(false);
  });

  it("lokasi kedua cadangan harus alamat folder lengkap", async () => {
    expect((await call("PUT", "/api/settings", { backupSecondDir: "cadangan" })).statusCode).toBe(400);
    expect((await call("PUT", "/api/settings", { backupSecondDir: "/Volumes/Cadangan/Claudia" })).statusCode).toBe(200);
    expect((await call("GET", "/api/settings")).json().backup).toEqual({ secondDir: "/Volumes/Cadangan/Claudia" });
    await call("PUT", "/api/settings", { backupSecondDir: "" });
  });
});
