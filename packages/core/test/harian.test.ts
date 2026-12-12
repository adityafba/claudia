import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, executeRun, requestApproval,
  transition, registerChannel, unregisterChannel, Scheduler, getApproval, getRun, prepareAgain, decideApproval, kvSet, kvGet,
  kartuKeputusan, muatDiChat, waktuKira, CHAT_LIMIT, BANTUAN, MENU_TELEGRAM, P, K, E, M, F, statusTeks, ringkasanPagi, energiTeks,
  downtimeNotice, noticeQuotaExhausted, QUOTA_NOTICE_KEY, morningBriefDue, composeMorningBrief, pilihanTeks, customerApprovalParts,
  type ApprovalNotice, type ClaudeResult, type Choice, type Config, type DB,
} from "../src/index.js";

/** Kata teknis yang tidak boleh tampil di chat pemilik (glosarium docs/03, E5). */
const TEKNIS = /run\s*#|\bjobs?\b|approval|persona/i;

let db: DB;
let config: Config;
const owner: { text: string; choices?: Choice[] }[] = [];
const cards: ApprovalNotice[] = [];

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.timezone = "Asia/Jakarta";
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  registerChannel({
    name: "uji-harian",
    notifyOwner: async (text, choices) => void owner.push({ text, choices }),
    reply: async (_s, text, choices) => void owner.push({ text, choices }),
    approval: async (n) => void cards.push(n),
  });
});
afterAll(() => unregisterChannel("uji-harian"));
afterEach(() => {
  vi.useRealTimers();
  owner.length = 0;
  cards.length = 0;
  db.prepare("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','running','waiting_approval','deferred')").run();
});

const hasil = (outcome: ClaudeResult["outcome"]): ClaudeResult =>
  ({ outcome, sessionId: "s", resultText: "beres", tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1 });

async function pendingApproval(o: { ttlHours?: number; preview?: string; prompt?: string } = {}) {
  const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: o.prompt ?? "Kirim rekap nilai" });
  transition(db, run.id, "running");
  const a = await requestApproval(db, { runId: run.id, action: "Kirim rekap nilai ke SIAKAD", summary: "40 mahasiswa", preview: o.preview, ttlHours: o.ttlHours ?? 24 });
  transition(db, run.id, "waiting_approval");
  return { run, a };
}

describe("pesan (E5)", () => {
  it("semua teks di pesan.ts bebas kata teknis", () => {
    const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "pesan.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/^import .*$/gm, "");
    const literals = [...src.matchAll(/"([^"\n]*)"|`([^`]*)`/g)]
      .map((m) => (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, ""))
      .filter((t) => !/^SELECT /.test(t));
    expect(literals.length).toBeGreaterThan(80);
    for (const t of literals) expect(t, t).not.toMatch(TEKNIS);
  });

  it("teks yang dirangkai juga bebas kata teknis", () => {
    const now = new Date("2026-12-12T03:00:00Z");
    const samples = [
      BANTUAN, ...MENU_TELEGRAM.map((m) => `${m.command} ${m.description}`),
      P.tidakDikenal(), P.peranDaftar(["Dosen"]), P.misiDaftar("Dosen", [P.misiBaris("rekap", "Rekap", "Senin 07.00", true)]),
      P.misiDiantre("Rekap"), P.sedangDikerjakan("Dosen"), P.ingatPeran("Dosen", "x"),
      statusTeks({ dijeda: null, peran: "Dosen", menunggu: [{ id: 3, action: "Kirim" }], terakhir: [{ judul: "Rekap", status: "selesai" }], energi: "penuh" }),
      K.yakin(1, "Kirim"), K.yakinKetik(1, "Kirim", "123456"), K.kodeSalah, K.disetujui(1), K.ditolak(1), K.terlaluPanjang(1),
      K.daftar([{ id: 1, peran: "Dosen", action: "Kirim", hangus: "pukul 14.00" }]), K.hangusKabar(1, "Kirim", "Dosen"), K.disiapkan("Rekap"),
      E.habis("pukul 14.30"), E.pulih, E.pindahAkun("a", "b"),
      E.aktifLagi({ lama: "9 jam", sejak: "pukul 22.10", dikerjakan: ["Rekap"], dilewati: ["Cek"], terputus: 1 }),
      M.selesai(M.label("Rekap", "Dosen"), "isi"), M.gagal(M.label("Rekap", "Dosen"), "putus", 2), M.terputus([3, 4]),
      F.tanya, F.disimpan("Dosen"), F.dikerjakan("Dosen"), F.prompt("/x/masuk/foto.jpg", "rekap nota"), F.mati,
      pilihanTeks([K.siapkanPilihan(12), ...F.pilihan(3)]),
      ringkasanPagi({ sapaan: "Selamat pagi", selesai: ["A", "B", "C", "D"], gagal: ["E"], menunggu: [{ id: 2, action: "Kirim" }], energi: energiTeks(0.5, null) }),
      kartuKeputusan({ id: 7, peran: "Dosen", action: "Kirim", summary: "s", preview: "p", expiresAt: now.toISOString() }, { channel: "telegram", tz: "Asia/Jakarta", now }).text,
      kartuKeputusan({ id: 7, peran: "Dosen", action: "Kirim", summary: "s", preview: "p".repeat(5000), expiresAt: now.toISOString() }, { channel: "whatsapp", tz: "Asia/Jakarta", now, reminder: true }).text,
    ];
    for (const s of samples) expect(s, s).not.toMatch(TEKNIS);
  });

  it("waktu dalam kata menurut zona waktu pemilik", () => {
    const now = new Date("2026-12-12T03:00:00Z"); // 10.00 WIB, Sabtu
    expect(waktuKira(new Date("2026-12-12T07:30:00Z"), "Asia/Jakarta", now)).toBe("pukul 14.30");
    expect(waktuKira(new Date("2026-12-12T23:00:00Z"), "Asia/Jakarta", now)).toBe("besok pukul 06.00");
    expect(waktuKira(new Date("2026-12-15T01:00:00Z"), "Asia/Jakarta", now)).toBe("Selasa 15 Des pukul 08.00");
  });
});

describe("kartu keputusan (E4)", () => {
  const base = { id: 9, peran: "Dosen", action: "Input nilai", summary: "40 mahasiswa", expiresAt: "2026-12-13T10:00:00Z" };
  it("pratinjau yang muat boleh disetujui; yang terpotong tidak, dengan tautan bila alamat disetel", () => {
    const ok = kartuKeputusan({ ...base, preview: "baris\n".repeat(50) }, { channel: "whatsapp", tz: "Asia/Jakarta" });
    expect(ok.canApprove).toBe(true);
    expect(ok.text).toContain('"setuju 9"');
    const long = { ...base, preview: "Mahasiswa;Nilai\n".repeat(400) };
    expect(muatDiChat(long)).toBe(false);
    const card = kartuKeputusan(long, { channel: "whatsapp", tz: "Asia/Jakarta", webUrl: "https://mac-mini.contoh.ts.net/" });
    expect(card.canApprove).toBe(false);
    expect(card.text.length).toBeLessThanOrEqual(CHAT_LIMIT);
    expect(card.text).not.toContain("setuju 9");
    expect(card.text).toContain("https://mac-mini.contoh.ts.net/keputusan/9");
    expect(kartuKeputusan(long, { channel: "telegram", tz: "Asia/Jakarta" }).text).toContain("Buka Claudia di Mac");
  });
  it("draf pelanggan memakai perintah Indonesia dan nama peran", () => {
    const parts = customerApprovalParts({ id: 4, personaId: "toko", action: "Kirim", summary: "s", expiresAt: "2026-12-13T10:00:00Z",
      preview: JSON.stringify({ tool: "customer_reply", customer: "••••1", text: "halo", customerMessage: "tanya" }) }, { peran: "Toko", tz: "Asia/Jakarta" })!;
    expect(parts.join("\n")).toContain("/setuju 4");
    expect(parts.join("\n")).toContain("Toko");
    expect(parts.join("\n")).not.toMatch(TEKNIS);
  });
});

describe("pengingat dan hangus (D3)", () => {
  it("mengingatkan sekali N jam sebelum hangus, lalu mengabarkan hangus dengan pilihan Siapkan lagi", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"));
    const { run, a } = await pendingApproval();
    const sched = new Scheduler({ db, config: () => config });
    cards.length = 0;

    vi.setSystemTime(new Date("2026-12-12T05:30:00Z")); // sisa 3,5 jam
    sched.tick(new Date());
    expect(cards).toHaveLength(0);

    vi.setSystemTime(new Date("2026-12-12T06:30:00Z")); // sisa 2,5 jam
    sched.tick(new Date());
    sched.tick(new Date());
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: a.id, reminder: true });

    vi.setSystemTime(new Date("2026-12-12T09:00:01Z"));
    sched.tick(new Date());
    expect(getApproval(db, a.id)!.status).toBe("expired");
    expect(getRun(db, run.id)!.status).toBe("expired");
    const kabar = owner.find((o) => o.text.includes("hangus"))!;
    expect(kabar.text).toContain(`Keputusan ${a.id} hangus`);
    expect(kabar.choices).toEqual([{ label: "🔁 Siapkan lagi", command: `/siapkan ${a.id}` }]);
    expect(kabar.text).not.toMatch(TEKNIS);
  });

  it("izin berumur pendek (lebih pendek dari jendela pengingat) tidak diingatkan", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"));
    await pendingApproval({ ttlHours: 2 });
    cards.length = 0;
    vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
    new Scheduler({ db, config: () => config }).tick(new Date());
    expect(cards).toHaveLength(0);
  });

  it("Siapkan lagi membuat misi BARU fase normal sekali saja; keputusan yang belum hangus ditolak", async () => {
    const { run, a } = await pendingApproval({ prompt: "Rekap nilai kelas A" });
    expect(prepareAgain(db, a.id, { by: "uji", maxRetries: 2 })).toEqual({ ok: false, reason: "belum-hangus" });
    db.prepare("UPDATE approvals SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", a.id);
    new Scheduler({ db, config: () => config }).tick(new Date());
    const r = prepareAgain(db, a.id, { by: "uji", chatRef: "telegram:42", maxRetries: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.run.id).not.toBe(run.id);
    expect(r.run).toMatchObject({ phase: "normal", status: "queued", prompt: "Rekap nilai kelas A", parent_run_id: null, browse_profiles: null, resume_session_id: null, chat_ref: "telegram:42" });
    expect(prepareAgain(db, a.id, { by: "uji", maxRetries: 2 })).toEqual({ ok: false, reason: "sudah" });
  });

  it("keputusan dari lanjutan setelah izin disiapkan dari misi asal, tidak pernah mengulang fase approved", async () => {
    const { run, a } = await pendingApproval({ prompt: "Misi asal" });
    const { resumeRunId } = decideApproval(db, a.id, "approved", "uji");
    const resumed = getRun(db, resumeRunId!)!;
    expect(resumed.phase).toBe("approved");
    transition(db, resumed.id, "running");
    const b = await requestApproval(db, { runId: resumed.id, action: "Aksi kedua", summary: "s", ttlHours: 24 });
    transition(db, resumed.id, "waiting_approval");
    db.prepare("UPDATE approvals SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", b.id);
    new Scheduler({ db, config: () => config }).tick(new Date());
    const r = prepareAgain(db, b.id, { by: "uji", maxRetries: 2 });
    expect(r.ok && r.run).toMatchObject({ phase: "normal", prompt: "Misi asal", parent_run_id: null });
    expect(r.ok && r.run.id).not.toBe(run.id);
  });
});

describe("energi (D2)", () => {
  it("satu kabar per jendela habis, satu kabar saat pulih", async () => {
    kvSet(db, QUOTA_NOTICE_KEY, "");
    db.prepare("DELETE FROM kv WHERE key = ?").run(QUOTA_NOTICE_KEY);
    for (let i = 0; i < 2; i++) {
      enqueueRun(db, { personaId: "dosen", source: "manual", prompt: `rekap ${i}` });
      await executeRun({ db, config, runClaudeImpl: async () => hasil("rate_limited") }, claimNextRun(db, 1)!);
    }
    const habis = owner.filter((o) => o.text.includes("Energi Claudia habis"));
    expect(habis).toHaveLength(1);
    expect(habis[0]!.text).toMatch(/sekitar (besok )?pukul \d\d\.\d\d/);
    expect(kvGet(db, QUOTA_NOTICE_KEY)).toBeTruthy();

    db.prepare("UPDATE runs SET not_before = ? WHERE status = 'queued'").run("2000-01-01T00:00:00.000Z");
    for (let i = 0; i < 2; i++) await executeRun({ db, config, runClaudeImpl: async () => hasil("success") }, claimNextRun(db, 1)!);
    expect(owner.filter((o) => o.text.includes("Energi pulih"))).toHaveLength(1);
    expect(kvGet(db, QUOTA_NOTICE_KEY)).toBeUndefined();
    for (const o of owner) expect(o.text, o.text).not.toMatch(TEKNIS);
  });

  it("jendela baru setelah yang lama lewat dikabarkan lagi", () => {
    db.prepare("DELETE FROM kv WHERE key = ?").run(QUOTA_NOTICE_KEY);
    const t0 = new Date("2026-12-12T03:00:00Z");
    expect(noticeQuotaExhausted(db, new Date(t0.getTime() + 3_600_000), "Asia/Jakarta", t0)).toBe(true);
    expect(noticeQuotaExhausted(db, new Date(t0.getTime() + 7_200_000), "Asia/Jakarta", new Date(t0.getTime() + 60_000))).toBe(false);
    expect(noticeQuotaExhausted(db, new Date(t0.getTime() + 4 * 3_600_000), "Asia/Jakarta", new Date(t0.getTime() + 3 * 3_600_000))).toBe(true);
    db.prepare("DELETE FROM kv WHERE key = ?").run(QUOTA_NOTICE_KEY);
  });
});

describe("Claudia aktif lagi (H3)", () => {
  it("menyebut lama mati dan nasib jadwal yang terlewat", () => {
    db.prepare(`INSERT OR REPLACE INTO jobs(id, persona_id, kind, cron, prompt, enabled, skip_if_missed) VALUES ('uji-jam', 'dosen', 'schedule', '0 * * * *', 'x', 1, 0)`).run();
    db.prepare(`INSERT OR REPLACE INTO jobs(id, persona_id, kind, cron, prompt, enabled, skip_if_missed) VALUES ('uji-lewat', 'dosen', 'schedule', '30 * * * *', 'x', 1, 1)`).run();
    const now = new Date("2026-12-12T03:10:00Z");
    kvSet(db, "scheduler.last_tick", new Date(now.getTime() - 9 * 3_600_000).toISOString());
    const text = downtimeNotice(db, config, { recovered: 1, now })!;
    expect(text).toContain("Claudia aktif lagi setelah mati sekitar 9 jam");
    expect(text).toMatch(/Dikerjakan sekarang: .*uji-jam/);
    expect(text).toMatch(/dilewati: .*uji-lewat/);
    expect(text).toContain("1 misi terputus");
    expect(text).not.toMatch(TEKNIS);
    kvSet(db, "scheduler.last_tick", new Date(now.getTime() - 60_000).toISOString());
    expect(downtimeNotice(db, config, { now })).toBeNull();
    db.prepare("DELETE FROM jobs WHERE id IN ('uji-jam','uji-lewat')").run();
  });
});

describe("ringkasan pagi (H2)", () => {
  it("jatuh tempo sekali di jam yang disetel (zona waktu pemilik), mati bawaan", () => {
    const at = (iso: string) => new Date(iso);
    expect(morningBriefDue(config, at("2026-12-12T00:05:00Z"), null)).toBeNull(); // bawaan mati
    const on = { ...config, daily: { ...config.daily, morningBrief: { enabled: true, time: "07:00" } } };
    expect(morningBriefDue(on, at("2026-12-11T23:59:00Z"), null)).toBeNull(); // 06.59 WIB
    expect(morningBriefDue(on, at("2026-12-12T00:05:00Z"), null)).toBe("2026-12-12");
    expect(morningBriefDue(on, at("2026-12-12T00:05:00Z"), "2026-12-12")).toBeNull();
    expect(morningBriefDue(on, at("2026-12-12T05:00:00Z"), null)).toBeNull(); // 12.00 WIB: terlalu siang
  });

  it("isi: selesai, gagal, keputusan menunggu, energi — singkat dan tanpa kata teknis", async () => {
    await pendingApproval();
    const ok = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "Rekap tugas minggu ini" });
    transition(db, ok.id, "running", { started_at: new Date().toISOString() });
    transition(db, ok.id, "succeeded", { finished_at: new Date().toISOString() });
    const bad = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "Cek email kampus" });
    transition(db, bad.id, "running");
    transition(db, bad.id, "failed", { finished_at: new Date().toISOString() });
    const text = composeMorningBrief(db, { ...config, owner: { name: "Bu Rina" } });
    expect(text).toContain("Selamat pagi, Bu Rina");
    expect(text).toMatch(/misi selesai: .*Rekap tugas minggu ini/);
    expect(text).toMatch(/gagal: .*Cek email kampus/);
    expect(text).toMatch(/keputusan menunggu/);
    expect(text).toMatch(/Energi: /);
    expect(text.split("\n").length).toBeLessThanOrEqual(6);
    expect(text).not.toMatch(TEKNIS);
  });
});
