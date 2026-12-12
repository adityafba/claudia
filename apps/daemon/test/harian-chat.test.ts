import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, loadConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, transition, requestApproval,
  getApproval, personaDir, knowledgeDir, Worker, Scheduler, type ApprovalNotice, type Choice, type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
import { handleMessage, normalizeChatText, type ChatDeps } from "../src/gateway/commands.js";
import { telegramApprovalMessages, telegramCallback, buildTelegramChannel, type TelegramApi } from "../src/gateway/telegram.js";
import { whatsAppApprovalMessages, buildWhatsAppChannel } from "../src/gateway/whatsapp.js";
import { CONFIRM_TTL_MS } from "../src/gateway/keputusan.js";
import { handlePhoto, MAX_PHOTO_BYTES } from "../src/gateway/foto.js";

// Kata teknis yang tidak boleh tampil di chat pemilik (glosarium). Nama perintah (/setuju, /misi) bukan kalimat.
const teknis = (teks: string) => teks.replace(/\/[a-z]+/g, "").match(/run\s*#|\bjobs?\b|approval|persona/gi) ?? [];

let db: DB;
let deps: ChatDeps;
const config = (): Config => loadConfig();

beforeAll(() => {
  ({ db } = initHome());
  updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.channels.telegram = { enabled: true, allowlist: ["42"] };
    c.channels.whatsapp = { enabled: true, allowlist: ["6281200000001"] };
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  deps = { db, config, worker: new Worker({ db, config }) };
});
afterEach(() => {
  vi.useRealTimers();
  db.prepare("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','running','waiting_approval')").run();
});

async function approval(preview?: string, ttlHours = 24) {
  const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "Input nilai UTS" });
  transition(db, run.id, "running");
  const a = await requestApproval(db, { runId: run.id, action: "Input nilai UTS ke SIAKAD", summary: "40 mahasiswa kelas A", preview, ttlHours });
  transition(db, run.id, "waiting_approval");
  return a;
}
const notice = (a: Awaited<ReturnType<typeof approval>>): ApprovalNotice =>
  ({ id: a.id, personaId: a.persona_id, action: a.action, summary: a.summary, preview: a.preview_json ?? undefined, expiresAt: a.expires_at });
const LONG = "NIM;Nama;Nilai\n".repeat(400);
const buttons = (kb: unknown) => JSON.stringify(kb ?? null);

describe("bahasa chat (E5)", () => {
  it("perintah Indonesia dan alias lama sama-sama jalan; balasan tanpa kata teknis", async () => {
    const a = await approval();
    const chat = (t: string) => handleMessage(deps, "telegram", "42", t);
    const replies = [
      "/bantuan", "/help", "/status", "/misi", "/jobs", "/jalankan", "/jalankan tidak-ada", "/run tidak-ada", "/keputusan",
      "/peran", "/persona", "/peran bukan", `/setuju ${a.id}`, "/ya 000000", "/tolak 9999", "/hentikan abc", "/stop 9999",
      "/siapkan 9999", "/kerjakan 9999", "/xyz", "rangkum tugas",
    ].map(chat);
    for (const r of replies) expect(teknis(r), r).toEqual([]);
    expect(chat("/help")).toBe(chat("/bantuan"));
    expect(chat("/bantuan")).toContain("/jalankan <misi>");
    expect(chat("/bantuan")).not.toMatch(/\/jobs|\/run|\/approve/);
    expect(chat("/jobs")).toBe(chat("/misi"));
    expect(chat("/misi")).toContain("rekap-tugas-mingguan");
    expect(chat("/jalankan rekap-tugas-mingguan")).toMatch(/^⏳ Misi «.+» mulai dikerjakan/);
    expect(chat("/keputusan")).toContain(`${a.id}. Input nilai UTS`);
  });

  it("balasan teks gaya WhatsApp menjadi perintah", () => {
    expect(normalizeChatText("setuju 12 oke")).toBe("/setuju 12 oke");
    expect(normalizeChatText("Ya 12")).toBe("/setuju 12");
    expect(normalizeChatText("ya 483920")).toBe("/ya 483920");
    expect(normalizeChatText("tolak #12 salah")).toBe("/tolak 12 salah");
    expect(normalizeChatText("siapkan 7")).toBe("/siapkan 7");
    expect(normalizeChatText("simpan foto ini ke drive")).toBe("simpan foto ini ke drive");
  });
});

describe("kartu keputusan aman (E4)", () => {
  it("pratinjau yang terpotong: tanpa tombol Setujui di Telegram, tanpa 'setuju' di WhatsApp, dengan tautan", async () => {
    updateConfig((c) => { c.daily.webUrl = "https://mac-mini.contoh.ts.net"; });
    const a = await approval(LONG);
    const tg = telegramApprovalMessages(deps, notice(a));
    expect(tg).toHaveLength(1);
    expect(buttons(tg[0]!.keyboard)).not.toContain(`ap:${a.id}:y`);
    expect(buttons(tg[0]!.keyboard)).toContain(`ap:${a.id}:n`);
    expect(buttons(tg[0]!.keyboard)).toContain(`https://mac-mini.contoh.ts.net/keputusan/${a.id}`);
    expect(tg[0]!.text).toContain("tidak bisa disetujui dari sini");
    const wa = whatsAppApprovalMessages(deps, notice(a));
    expect(wa.join("\n")).not.toContain(`setuju ${a.id}`);
    expect(wa.join("\n")).toContain(`/keputusan/${a.id}`);
    updateConfig((c) => { c.daily.webUrl = ""; });
    expect(telegramApprovalMessages(deps, notice(a))[0]!.text).toContain("Buka Claudia di Mac");
  });

  it("penangan menolak menyetujui keputusan yang terpotong walau tombolnya dipalsukan", async () => {
    const a = await approval(LONG);
    const forged = telegramCallback(deps, "42", `ap:${a.id}:y`);
    expect(forged.keyboard).toBeUndefined();
    expect(forged.alert).toMatch(/terlalu panjang/);
    expect(handleMessage(deps, "telegram", "42", `/setuju ${a.id}`)).toMatch(/terlalu panjang/);
    expect(getApproval(db, a.id)!.status).toBe("pending");
  });

  it("pratinjau yang muat: tombol Setujui ada, tetapi menekannya hanya meminta kepastian", async () => {
    const a = await approval("ringkas");
    const card = telegramApprovalMessages(deps, notice(a))[0]!;
    expect(buttons(card.keyboard)).toContain(`ap:${a.id}:y`);
    const first = telegramCallback(deps, "42", `ap:${a.id}:y`);
    expect(first.text).toContain("Yakin setujui");
    expect(getApproval(db, a.id)!.status).toBe("pending");
    const token = buttons(first.keyboard).match(new RegExp(`ak:${a.id}:(\\d{6})`))![1]!;
    const done = telegramCallback(deps, "42", `ak:${a.id}:${token}`);
    expect(done.text).toContain("disetujui");
    expect(getApproval(db, a.id)!.status).toBe("approved");
    // kode sekali pakai
    expect(telegramCallback(deps, "42", `ak:${a.id}:${token}`).text).toMatch(/tidak cocok/);
  });

  it("kode palsu, kode chat lain, kode keputusan lain, dan kode kedaluwarsa ditolak", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = await approval("ringkas");
    const b = await approval("ringkas");
    expect(telegramCallback(deps, "42", `ak:${a.id}:000000`).text).toMatch(/tidak cocok/);
    const t1 = buttons(telegramCallback(deps, "42", `ap:${a.id}:y`).keyboard).match(/ak:\d+:(\d{6})/)![1]!;
    expect(telegramCallback(deps, "99", `ak:${a.id}:${t1}`).text).toMatch(/tidak cocok/); // chat lain
    expect(telegramCallback(deps, "42", `ak:${b.id}:${t1}`).text).toMatch(/tidak cocok/); // keputusan lain
    const t2 = buttons(telegramCallback(deps, "42", `ap:${a.id}:y`).keyboard).match(/ak:\d+:(\d{6})/)![1]!;
    vi.setSystemTime(Date.now() + CONFIRM_TTL_MS + 1000);
    expect(telegramCallback(deps, "42", `ak:${a.id}:${t2}`).text).toMatch(/tidak cocok/);
    expect(getApproval(db, a.id)!.status).toBe("pending");
    expect(getApproval(db, b.id)!.status).toBe("pending");
  });

  it("jalur ketik (WhatsApp): 'setuju N' memberi kode, 'ya <kode>' baru menyetujui; Batal menghanguskan kode", async () => {
    const a = await approval("ringkas");
    const ask = handleMessage(deps, "whatsapp", "6281200000001", `setuju ${a.id} sudah dicek`);
    const code = ask.match(/ya (\d{6})/)![1]!;
    expect(getApproval(db, a.id)!.status).toBe("pending");
    expect(handleMessage(deps, "whatsapp", "6281200000002", `ya ${code}`)).toMatch(/tidak cocok/);
    expect(handleMessage(deps, "whatsapp", "6281200000001", `ya ${code}`)).toContain("disetujui");
    expect(getApproval(db, a.id)).toMatchObject({ status: "approved", note: "sudah dicek", decided_by: "whatsapp:6281200000001" });

    const b = await approval("ringkas");
    const tb = buttons(telegramCallback(deps, "42", `ap:${b.id}:y`).keyboard).match(/ak:\d+:(\d{6})/)![1]!;
    expect(telegramCallback(deps, "42", `ab:${b.id}`).text).toContain("belum disetujui");
    expect(telegramCallback(deps, "42", `ak:${b.id}:${tb}`).text).toMatch(/tidak cocok/);
    expect(telegramCallback(deps, "42", `ap:${b.id}:n`).text).toContain("ditolak");
    expect(getApproval(db, b.id)!.status).toBe("rejected");
  });

  it("tombol pilihan hanya menjalankan perintah yang diizinkan", () => {
    expect(telegramCallback(deps, "42", "cmd:/keputusan").text).toBeTruthy();
    expect(telegramCallback(deps, "42", "cmd:hapus semua").text).toBeUndefined();
    expect(telegramCallback(deps, "42", "cmd:/setuju 1").text).toBeUndefined();
  });
});

describe("kanal dengan klien tiruan", () => {
  it("Telegram: pilihan menjadi tombol; WhatsApp: pilihan menjadi petunjuk balasan", async () => {
    const sent: { chat: string; text: string; kb?: string }[] = [];
    const api: TelegramApi = {
      sendMessage: async (chat, text, other) => void sent.push({ chat, text, kb: buttons(other?.reply_markup) }),
      sendDocument: async () => undefined,
    };
    const choices: Choice[] = [{ label: "🔁 Siapkan lagi", command: "/siapkan 12" }];
    await buildTelegramChannel(api, deps, () => new Set(["42"])).notifyOwner("Keputusan 12 hangus.", choices);
    expect(sent[0]).toMatchObject({ chat: "42", text: "Keputusan 12 hangus." });
    expect(sent[0]!.kb).toContain("cmd:/siapkan 12");

    const wa: { jid: string; content: Record<string, unknown> }[] = [];
    const ch = buildWhatsAppChannel(async (jid, content) => void wa.push({ jid, content }), deps, () => new Set(["6281200000001"]));
    await ch.notifyOwner("Keputusan 12 hangus.", choices);
    expect(wa[0]!.jid).toBe("6281200000001@s.whatsapp.net");
    expect(wa[0]!.content.text).toContain('Balas "siapkan 12" untuk siapkan lagi.');
  });

  it("pengingat memakai kartu yang sama dengan tanda pengingat", async () => {
    const a = await approval("ringkas");
    const card = telegramApprovalMessages(deps, { ...notice(a), reminder: true })[0]!;
    expect(card.text).toMatch(/^⏰ Pengingat: keputusan ini hangus/);
  });
});

describe("Siapkan lagi dari chat (D3)", () => {
  it("membuat misi baru fase normal untuk keputusan yang hangus", async () => {
    const a = await approval("ringkas");
    expect(handleMessage(deps, "telegram", "42", `/siapkan ${a.id}`)).toContain("belum hangus");
    db.prepare("UPDATE approvals SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", a.id);
    new Scheduler({ db, config }).tick(new Date());
    const before = (db.prepare("SELECT MAX(id) AS m FROM runs").get() as { m: number }).m;
    expect(telegramCallback(deps, "42", `cmd:/siapkan ${a.id}`).text).toContain("disiapkan lagi");
    const run = db.prepare("SELECT * FROM runs WHERE id > ?").get(before) as { phase: string; parent_run_id: number | null; chat_ref: string };
    expect(run).toMatchObject({ phase: "normal", parent_run_id: null, chat_ref: "telegram:42" });
    expect(handleMessage(deps, "telegram", "42", `/siapkan ${a.id}`)).toContain("sudah disiapkan");
  });
});

describe("foto (E2)", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const send = () => {
    const out: { text: string; choices?: Choice[] }[] = [];
    return { out, reply: async (text: string, choices?: Choice[]) => void out.push({ text, choices }) };
  };

  it("bertanya simpan atau kerjakan; berkas di folder masuk/ 0600; kerjakan memulai misi obrolan dengan path foto", async () => {
    const r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "image/jpeg", size: jpeg.length, caption: "rekap nota ini", download: async () => jpeg }, r.reply);
    expect(r.out[0]!.text).toContain("Simpan ke Arsip atau kerjakan sekarang?");
    const n = Number(r.out[0]!.choices![1]!.command.split(" ")[1]);
    expect(r.out[0]!.choices!.map((c) => c.command)).toEqual([`/simpan ${n}`, `/kerjakan ${n}`]);
    const inbox = path.join(personaDir("dosen"), "masuk");
    const file = path.join(inbox, fs.readdirSync(inbox).find((f) => f.endsWith(`-${n}.jpg`))!);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(inbox).mode & 0o777).toBe(0o700);

    expect(handleMessage(deps, "telegram", "99", `/kerjakan ${n}`)).toMatch(/tidak ditemukan/); // chat lain
    expect(handleMessage(deps, "telegram", "42", `/kerjakan ${n}`)).toContain("sedang dikerjakan oleh Dosen");
    const run = db.prepare("SELECT * FROM runs WHERE source = 'chat' ORDER BY id DESC LIMIT 1").get() as { prompt: string; chat_ref: string; phase: string };
    expect(run).toMatchObject({ chat_ref: "telegram:42", phase: "normal" });
    expect(run.prompt).toContain(file);
    expect(run.prompt).toContain("rekap nota ini");
    expect(run.prompt).toContain("tool Read");
    expect(handleMessage(deps, "telegram", "42", `/kerjakan ${n}`)).toMatch(/tidak ditemukan/); // sekali saja
  });

  it("simpan memindahkan foto ke Arsip dengan izin 0600", async () => {
    const r = send();
    await handlePhoto(deps, "whatsapp", "6281200000001", { mime: "image/jpeg", download: async () => jpeg }, r.reply);
    const n = Number(r.out[0]!.choices![0]!.command.split(" ")[1]);
    expect(handleMessage(deps, "whatsapp", "6281200000001", `simpan ${n}`)).toContain("disimpan ke Arsip Dosen");
    const saved = fs.readdirSync(knowledgeDir("dosen")).filter((f) => /^foto-.*\.jpg$/.test(f));
    expect(saved.length).toBeGreaterThan(0);
    expect(fs.statSync(path.join(knowledgeDir("dosen"), saved[0]!)).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.join(personaDir("dosen"), "masuk")).some((f) => f.endsWith(`-${n}.jpg`))).toBe(false);
  });

  it("batas ukuran, jenis berkas, pengaturan, dan pengirim tak dikenal", async () => {
    const download = vi.fn(async () => jpeg);
    let r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "image/jpeg", size: MAX_PHOTO_BYTES + 1, download }, r.reply);
    expect(r.out[0]!.text).toMatch(/terlalu besar/);
    expect(download).not.toHaveBeenCalled();
    r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "image/jpeg", download: async () => Buffer.alloc(MAX_PHOTO_BYTES + 1) }, r.reply);
    expect(r.out[0]!.text).toMatch(/terlalu besar/);
    r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "application/pdf", download }, r.reply);
    expect(r.out[0]!.text).toMatch(/bukan foto/);
    r = send();
    await handlePhoto(deps, "telegram", "777", { mime: "image/jpeg", download }, r.reply);
    expect(r.out).toHaveLength(0);
    updateConfig((c) => { c.daily.photos = "mati"; });
    r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "image/jpeg", download }, r.reply);
    expect(r.out[0]!.text).toMatch(/belum menerima foto/);
    updateConfig((c) => { c.daily.photos = "arsip"; });
    r = send();
    await handlePhoto(deps, "telegram", "42", { mime: "image/png", download }, r.reply);
    expect(r.out[0]!.text).toContain("disimpan ke Arsip");
    expect(r.out[0]!.choices).toBeUndefined();
    updateConfig((c) => { c.daily.photos = "tanya"; });
  });
});

describe("pengaturan putaran harian", () => {
  let app: ReturnType<typeof buildServer>;
  let auth: Record<string, string>;
  beforeAll(() => {
    app = buildServer({ db, config, worker: deps.worker, scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
    auth = { authorization: `Bearer ${config().apiToken}` };
  });
  afterAll(() => app.close());

  it("bawaan, simpan, dan tolak nilai salah", async () => {
    const get = async () => (await app.inject({ url: "/api/settings", headers: auth })).json();
    expect((await get()).daily).toMatchObject({ reminderHours: 3, morningBrief: { enabled: false, time: "07:00" }, photos: "tanya" });
    const put = (daily: unknown) => app.inject({ method: "PUT", url: "/api/settings", headers: auth, payload: { daily } });
    expect((await put({ reminderHours: 6, morningBrief: { enabled: true, time: "06:30" }, photos: "arsip", webUrl: "https://mac.contoh.ts.net/" })).statusCode).toBe(200);
    expect((await get()).daily).toEqual({ reminderHours: 6, morningBrief: { enabled: true, time: "06:30" }, photos: "arsip", webUrl: "https://mac.contoh.ts.net" });
    expect((await put({ morningBrief: { time: "25:00" } })).statusCode).toBe(400);
    expect((await put({ webUrl: "javascript:alert(1)" })).statusCode).toBe(400);
    expect((await put({ reminderHours: 99 })).statusCode).toBe(400);
    expect((await put({ reminderHours: 3, morningBrief: { enabled: false, time: "07:00" }, photos: "tanya", webUrl: "" })).statusCode).toBe(200);
  });
});

