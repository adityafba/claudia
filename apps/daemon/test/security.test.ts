import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, loadPersona, personaDir, paths, gitHistory,
  Worker, Scheduler, searchKnowledge, reindexAll, isEncryptedArchive, PRIVACY_NOTICE,
  type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

const json = { "content-type": "application/json" };
const call = (method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, body?: unknown) =>
  app.inject({ method, url, headers: { ...auth, ...(body === undefined ? {} : json) }, payload: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

describe("Arsip: tanda \"jangan kirim ke AI\"", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const names = async () => ((await call("GET", "/api/knowledge/dosen")).json() as { name: string; private: boolean }[]).map((d) => `${d.name}:${d.private}`);
  const internal = async (query: string) =>
    ((await call("POST", "/internal/knowledge/search", { persona: "dosen", query })).json() as { results: { title: string }[] }).results.map((r) => r.title);

  it("dokumen bertanda tidak diindeks, tidak tercantum di INDEX.md, dan tidak keluar dari pencarian agent", async () => {
    const dir = path.join(personaDir("dosen"), "knowledge");
    expect((await call("POST", "/api/knowledge/dosen", { name: "silabus.md", base64: b64("Silabus algoritma semester ganjil") })).json()).toMatchObject({ indexed: true, private: false });
    const hidden = (await call("POST", "/api/knowledge/dosen", { name: "nilai-rahasia.md", base64: b64("Nilai Budi Santoso algoritma 45"), private: true })).json();
    expect(hidden).toMatchObject({ indexed: false, private: true });
    expect(hidden.path).toBe(path.join(dir, "pribadi", "nilai-rahasia.md"));
    expect(fs.statSync(hidden.path).mode & 0o777).toBe(0o600);
    expect(await names()).toEqual(["nilai-rahasia.md:true", "silabus.md:false"]);
    expect(fs.readFileSync(path.join(dir, "INDEX.md"), "utf8")).not.toContain("nilai-rahasia");
    // Tool MCP search_knowledge memanggil rute ini; pencarian pemilik di Arsip memakai indeks yang sama.
    expect(await internal("algoritma")).toEqual(["silabus.md"]);
    expect(await internal("Budi Santoso")).toEqual([]);
    expect(((await call("GET", "/api/knowledge/dosen/search?q=Budi")).json() as { results: unknown[] }).results).toEqual([]);
    // Bangun ulang indeks (doctor --fix, restore) tidak boleh memasukkannya kembali.
    reindexAll(db, ["dosen"]);
    expect(searchKnowledge(db, "dosen", "Budi Santoso")).toEqual([]);
  });

  it("tanda bisa dipasang dan dilepas pada dokumen yang sudah ada", async () => {
    const dir = path.join(personaDir("dosen"), "knowledge");
    expect((await call("PATCH", "/api/knowledge/dosen/silabus.md", { private: true })).json()).toEqual({ private: true, indexed: false });
    expect(fs.existsSync(path.join(dir, "silabus.md"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "pribadi", "silabus.md"))).toBe(true);
    expect(fs.readFileSync(path.join(dir, "INDEX.md"), "utf8")).not.toContain("silabus.md");
    expect(await internal("algoritma")).toEqual([]);

    expect((await call("PATCH", "/api/knowledge/dosen/nilai-rahasia.md", { private: false })).json()).toEqual({ private: false, indexed: true });
    expect(await internal("Budi Santoso")).toEqual(["nilai-rahasia.md"]);
    expect(fs.readFileSync(path.join(dir, "INDEX.md"), "utf8")).toContain("nilai-rahasia.md");
    expect(await names()).toEqual(["nilai-rahasia.md:false", "silabus.md:true"]);
    expect((await call("PATCH", "/api/knowledge/dosen/tidak-ada.md", { private: true })).statusCode).toBeGreaterThanOrEqual(400);

    // Unggah ulang dengan tanda: salinan terbuka dibuang, tidak ada dua versi.
    await call("POST", "/api/knowledge/dosen", { name: "nilai-rahasia.md", base64: b64("Nilai Budi Santoso 50"), private: true });
    expect(fs.existsSync(path.join(dir, "nilai-rahasia.md"))).toBe(false);
    expect(await internal("Budi Santoso")).toEqual([]);

    for (const n of ["silabus.md", "nilai-rahasia.md"]) await call("DELETE", `/api/knowledge/dosen/${n}`, {});
    expect(await names()).toEqual([]);
    expect(fs.readdirSync(path.join(dir, "pribadi"))).toEqual([]);
  });

  it("Arsip bersama memakai tanda yang sama", async () => {
    const r = (await call("POST", "/api/knowledge/shared", { name: "ktp.txt", base64: b64("NIK 3201 milik pemilik"), private: true })).json();
    expect(r.path).toBe(path.join(paths().sharedKnowledge, "pribadi", "ktp.txt"));
    expect(await internal("NIK")).toEqual([]);
    await call("DELETE", "/api/knowledge/shared/ktp.txt", {});
  });
});

describe("penjelasan privasi", () => {
  it("jujur menyebut apa yang dikirim ke Anthropic, dan tidak mengklaim semua data tetap di Mac", async () => {
    const r = (await call("GET", "/api/privacy")).json();
    expect(r.acknowledgedAt).toBeNull();
    expect(r.notice).toEqual(JSON.parse(JSON.stringify(PRIVACY_NOTICE)));
    const text = JSON.stringify(r.notice);
    expect(text).toContain("Anthropic");
    expect(r.notice.sent.items.length).toBeGreaterThanOrEqual(4);
    expect(r.notice.limits.items.join(" ")).toContain("bukan jaminan");
    expect(text).toContain("Jangan kirim ke AI");
    expect(text).not.toMatch(/semua data (tetap|tersimpan|hanya)/i);
    expect(text).not.toMatch(/tidak (pernah )?(ada )?(data )?(yang )?(dikirim|keluar)/i);
    // Istilah teknis tidak muncul di layar utama (invarian 10).
    expect(text).not.toMatch(/\bBash\b|\bMCP\b|WebFetch|token API/);
  });

  it("\"Saya mengerti\" dicatat sekali dan waktunya tidak berubah", async () => {
    const first = (await call("POST", "/api/privacy/ack", {})).json().acknowledgedAt as string;
    expect(Date.parse(first)).not.toBeNaN();
    expect((await call("POST", "/api/privacy/ack", {})).json().acknowledgedAt).toBe(first);
    expect((await call("GET", "/api/privacy")).json().acknowledgedAt).toBe(first);
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'privacy.acknowledged'").get() as { n: number }).n).toBe(1);
  });

  it("menyebut persona yang boleh menjalankan perintah", async () => {
    writePersona(db, mergeWithPack({ id: "dev", name: "Pengembang" }, getRolePack("developer")));
    expect((await call("GET", "/api/privacy")).json().commandPersonas).toEqual(["Pengembang"]);
  });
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
