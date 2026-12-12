import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, listRolePacks, getRolePack, mergeWithPack, loadPersona, personaDir,
  startInterview, interviewTurn, chooseRoles, addInterviewAttachment, generateFromInterview, getInterview, interviewDir,
  interviewMessages, interviewStateView, parseTrailer, cleanForDisplay, visiblePartial, coverageOf, effectiveStages,
  parseState, emptyState, statusBlock, assessJob, missionFromForm, addMissionFromForm, jobRunPrompt, writePersona, updateSummary,
  type ClaudeInvocation, type ClaudeResult, type DB, type Config, type TurnStreamEvent,
} from "../src/index.js";

let db: DB;
let config: Config;

const ok = (resultText: string, over: Partial<ClaudeResult> = {}): ClaudeResult => ({
  outcome: "success", sessionId: "sess-j2", resultText, tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1, ...over,
});

/** Pemanggil Claude buatan: jawaban berurutan, mencatat setiap prompt. */
function scripted(replies: (string | ClaudeResult)[]) {
  const prompts: string[] = [];
  const impl = async (inv: ClaudeInvocation) => {
    prompts.push(inv.prompt);
    const r = replies.shift();
    if (r === undefined) throw new Error("balasan habis");
    return typeof r === "string" ? ok(r) : r;
  };
  return { impl, prompts };
}

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
  });
});

describe("role pack J2", () => {
  it("semua pack termuat, punya slot unik, peran, dan bawaan yang valid", () => {
    const packs = listRolePacks();
    const ids = packs.map((p) => p.id);
    for (const want of ["marketplace", "cs", "bisnis", "dosen", "developer", "umum"]) expect(ids).toContain(want);
    for (const p of packs) {
      expect(p.stages.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
      const slots = p.stages.flatMap((s) => s.slots);
      expect(slots.length, p.id).toBeGreaterThan(8);
      expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);
      for (const s of p.stages) expect(s.slots.some((x) => x.required), `${p.id} babak ${s.n}`).toBe(true);
      expect(p.roles.length, p.id).toBeGreaterThan(0);
      expect(p.limitations.length, p.id).toBeGreaterThan(0);
      const spec = mergeWithPack({ id: `uji-${p.id}`, name: p.name }, p);
      for (const j of spec.jobs) expect(j.contract, `${p.id}/${j.id}`).toBeTruthy();
    }
  });
  it("CLAUDE.md persona tidak menyebut berkas yang tidak pernah dibuat", () => {
    writePersona(db, mergeWithPack({ id: "peta", name: "Peta", browser_profiles: [{ id: "toko", label: "Toko", login_url: "https://example.com", sensitive: true }] }, getRolePack("umum")));
    const md = fs.readFileSync(path.join(personaDir("peta"), "CLAUDE.md"), "utf8");
    expect(md).toContain("playwright-toko");
    expect(md).not.toContain("knowledge/sites");
  });
  it("marketplace dan CS mewajibkan izin untuk kirim/ubah", () => {
    const m = getRolePack("marketplace");
    expect(m.defaults.policy?.approval_actions?.join(" ")).toMatch(/balasan ke pembeli/);
    expect(m.stages.flatMap((s) => s.slots).map((s) => s.id)).toEqual(expect.arrayContaining(["toko_marketplace", "pesanan_harian", "chat_pembeli", "stok", "batas_izin"]));
    const c = getRolePack("cs");
    expect(c.defaults.policy?.approval_actions?.join(" ")).toMatch(/pesan atau email ke pelanggan/);
    expect(c.stages.flatMap((s) => s.slots).map((s) => s.id)).toEqual(expect.arrayContaining(["kanal_cs", "faq", "eskalasi", "jam_layanan", "tone"]));
  });
});

describe("penanda dan kelengkapan", () => {
  const raw = `Jadi tiap pagi 40 orderan. Berapa jam habis?
[[SLOT:pesanan_harian=terisi|40 orderan/hari, Shopee 25]]
[[SLOT:promo=lewati]]
[[TANYA:waktu_habis]]
[[CAKUPAN:55]]
<peran>[{"judul":"Manajer marketplace","ringkas":"Pantau toko","misi":["a","b","c"],"izin":["kirim balasan"],"pack":"marketplace"}]</peran>`;
  it("parseTrailer membaca slot+catatan, tanya, cakupan, peran", () => {
    const t = parseTrailer(raw);
    expect(t.slots).toEqual([
      { id: "pesanan_harian", status: "terisi", note: "40 orderan/hari, Shopee 25" },
      { id: "promo", status: "lewati", note: null },
    ]);
    expect(t.asking).toBe("waktu_habis");
    expect(t.coverage).toBe(55);
    expect(t.roles![0]).toMatchObject({ id: "manajer-marketplace", title: "Manajer marketplace", missions: ["a", "b", "c"], pack: "marketplace" });
  });
  it("teks tampilan dan potongan streaming tidak pernah membocorkan penanda", () => {
    expect(cleanForDisplay(raw)).toBe("Jadi tiap pagi 40 orderan. Berapa jam habis?");
    for (let i = 0; i <= raw.length; i++) {
      const v = visiblePartial(raw.slice(0, i));
      expect(v).not.toMatch(/\[\[|<peran|<ring|\[$|<$/);
      expect("Jadi tiap pagi 40 orderan. Berapa jam habis?".startsWith(v)).toBe(true);
    }
  });
  it("kelengkapan dihitung dari slot terisi, slot lewati tidak dihitung", () => {
    expect(coverageOf([{ status: "terisi" }, { status: "kurang" }, { status: "lewati" }])).toBe(50);
    expect(coverageOf([{ status: "lewati" }])).toBe(100);
    expect(coverageOf([], 42)).toBe(42);
  });
  it("peran terpilih menambah slot pack peran ke babak berikutnya", () => {
    const st = emptyState();
    st.openingPack = "umum";
    st.roles = { status: "dipilih", proposed: [], chosen: [{ id: "cs-whatsapp", title: "CS WhatsApp", summary: "", missions: [], approvals: [] }] };
    const stages = effectiveStages(getRolePack("umum"), st);
    expect(stages.find((s) => s.n === 2)!.slots.map((s) => s.id)).toEqual(expect.arrayContaining(["tugas_berulang", "eskalasi"]));
    expect(stages.find((s) => s.n === 1)!.slots.map((s) => s.id)).not.toContain("tone");
    const block = statusBlock(stages, 2, st);
    expect(block).toContain("Babak aktif: 2");
    expect(block).toContain("eskalasi [wajib] kurang");
    expect(block).toContain("CS WhatsApp");
  });
});

describe("giliran wawancara", () => {
  it("babak tidak maju selama slot wajib kurang; nomor babak salah diabaikan", async () => {
    const iv = startInterview(db, { personaId: "gerbang", personaName: "Gerbang", rolePack: "bisnis" });
    const close = "Baik!\n<ringkasan>Usaha kopi</ringkasan>\n[[BABAK_SELESAI:1]]";
    const s = scripted([close, close, "Lompat\n<ringkasan>x</ringkasan>\n[[BABAK_SELESAI:3]]"]);
    const t1 = await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Saya jualan kopi");
    expect(t1.stage).toBe(1);
    expect(s.prompts).toHaveLength(2);
    expect(s.prompts[1]).toContain("[Penolakan]");
    expect(s.prompts[1]).toContain("siapa_dilayani");
    expect(JSON.parse(getInterview(db, iv.id)!.summaries_json)).toEqual({});
    const t2 = await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "lanjut");
    expect(t2.stage).toBe(1);
  });

  it("ringkasan yang hilang ditolak lalu diminta ulang; babak maju setelah lengkap", async () => {
    const iv = startInterview(db, { personaId: "ringkas", personaName: "Ringkas", rolePack: "bisnis" });
    const slots = "[[SLOT:siapa_dilayani=terisi|mahasiswa]]\n[[SLOT:konteks_usaha=terisi|kopi 3 tahun]]";
    const s = scripted([`Oke\n${slots}\n[[BABAK_SELESAI:1]]`, `Berapa pesanan sehari?\n<ringkasan>Kedai kopi untuk mahasiswa</ringkasan>\n[[BABAK_SELESAI:1]]`]);
    const t = await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Kedai kopi untuk mahasiswa, 3 tahun");
    expect(s.prompts[1]).toContain("tanpa <ringkasan>");
    expect(t.stage).toBe(2);
    expect(JSON.parse(getInterview(db, iv.id)!.summaries_json)["1"]).toContain("Kedai kopi");
    // Tanpa <peran> dari model, usulan cadangan dari templat pack tetap muncul.
    expect(t.state.roles.status).toBe("menunggu");
    expect(t.state.roles.proposed.length).toBeGreaterThanOrEqual(2);
    expect(t.state.stages[0]!.coverage).toBe(67);
  });

  it("lewati menandai slot yang sedang ditanyakan dan memberi tahu pewawancara", async () => {
    const iv = startInterview(db, { personaId: "lewati", personaName: "Lewati", rolePack: "umum" });
    const s = scripted(["Hasil kerjamu untuk siapa?\n[[TANYA:siapa_dilayani]]\n[[CAKUPAN:10]]", "Baik. Peran ini apa?\n[[TANYA:konteks_kerja]]"]);
    await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Halo");
    const t = await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "", { skip: true });
    expect(s.prompts[1]).toContain("[Lewati]");
    expect(s.prompts[1]).toContain("siapa_dilayani sudah ditandai lewati");
    const slot = t.state.stages[0]!.slots.find((x) => x.id === "siapa_dilayani")!;
    expect(slot.status).toBe("lewati");
    expect(t.state.asking).toBe("konteks_kerja");
    expect(interviewMessages(db, iv.id).at(-2)!.content).toBe("Lewati pertanyaan ini.");
  });

  it("giliran gagal tidak menyimpan pesan pemilik (tidak ganda saat dicoba lagi)", async () => {
    const iv = startInterview(db, { personaId: "gagal", personaName: "Gagal" });
    const s = scripted([ok("", { outcome: "error", error: "putus" }), "Halo, untuk siapa?"]);
    await expect(interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Halo")).rejects.toThrow(/tidak menjawab/);
    expect(interviewMessages(db, iv.id)).toHaveLength(0);
    await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Halo");
    expect(interviewMessages(db, iv.id).map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("ubah jawaban terakhir mengganti giliran dan memulihkan slot", async () => {
    const iv = startInterview(db, { personaId: "ubah", personaName: "Ubah", rolePack: "umum" });
    const s = scripted([
      "Untuk siapa?\n[[TANYA:siapa_dilayani]]",
      "Oh, untuk dosen.\n[[SLOT:siapa_dilayani=terisi|dosen]]",
      "Oh, untuk mahasiswa.\n[[SLOT:siapa_dilayani=terisi|mahasiswa S1]]",
    ]);
    await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "Halo");
    await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "untuk dosen");
    expect(interviewStateView(getInterview(db, iv.id)!).canEditLast).toBe(true);
    const t = await interviewTurn({ db, config, runClaudeImpl: s.impl }, iv.id, "untuk mahasiswa", { editLast: true });
    expect(s.prompts[2]).toContain("[Koreksi]");
    expect(s.prompts[2]).toContain("untuk dosen");
    const msgs = interviewMessages(db, iv.id);
    expect(msgs.map((m) => m.content)).toEqual(["Halo", "Untuk siapa?", "untuk mahasiswa", "Oh, untuk mahasiswa."]);
    expect(parseState(getInterview(db, iv.id)!.state_json).notes.siapa_dilayani).toBe("mahasiswa S1");
    expect(t.stage).toBe(1);
  });

  it("streaming: delta tanpa penanda, digabung sama dengan jawaban akhir", async () => {
    const iv = startInterview(db, { personaId: "alir", personaName: "Alir" });
    const events: TurnStreamEvent[] = [];
    const t = await interviewTurn({ db, config }, iv.id, "Halo, mari mulai.", { onText: (e) => events.push(e) });
    expect(events.length).toBeGreaterThan(2);
    let shown = "";
    for (const e of events) shown = e.type === "delta" ? shown + e.text : e.text;
    expect(shown).toBe(t.reply);
    expect(events.map((e) => e.text).join("")).not.toContain("[[");
  });
  it("lampiran dan suntingan ringkasan tidak tertimpa giliran yang sedang berjalan atau diubah", async () => {
    const iv = startInterview(db, { personaId: "balapan", personaName: "Balapan", rolePack: "umum" });
    const tutup = "Baik.\n[[SLOT:siapa_dilayani=terisi|warga]]\n[[SLOT:konteks_kerja=terisi|admin RW]]\n<ringkasan>Admin RW</ringkasan>\n[[BABAK_SELESAI:1]]";
    const s = scripted([tutup, "Lalu?", "Sip.", "Oke."]);
    const deps = { db, config, runClaudeImpl: s.impl };
    await interviewTurn(deps, iv.id, "Saya admin RW");
    // Pemilik melampirkan berkas dan menyunting ringkasan selagi Claudia masih menjawab.
    await interviewTurn({ db, config, runClaudeImpl: async (inv: ClaudeInvocation) => {
      addInterviewAttachment(db, iv.id, "selagi-menjawab.csv", Buffer.from("a\n1"));
      updateSummary(db, iv.id, 1, "Disunting pemilik");
      return s.impl(inv);
    } }, iv.id, "Rekap iuran");
    const names = () => interviewStateView(getInterview(db, iv.id)!).attachments.map((a) => a.name);
    expect(names()).toEqual(["selagi-menjawab.csv"]);
    expect(JSON.parse(getInterview(db, iv.id)!.summaries_json)["1"]).toBe("Disunting pemilik");
    // Lalu melampirkan lagi dan mengubah jawaban terakhir.
    addInterviewAttachment(db, iv.id, "sesudah.csv", Buffer.from("b\n2"));
    await interviewTurn(deps, iv.id, "Rekap iuran warga", { editLast: true });
    expect(names()).toEqual(["selagi-menjawab.csv", "sesudah.csv"]);
    expect(s.prompts.at(-1)).toContain("lampiran/sesudah.csv");
    expect(JSON.parse(getInterview(db, iv.id)!.summaries_json)["1"]).toBe("Disunting pemilik");
  });
});

describe("peran dan alur penuh dengan claude palsu", () => {
  it("pembuka umum → usulan peran → Manajer marketplace → pack berganti → persona dengan kontrak misi", async () => {
    const iv = startInterview(db, { personaId: "toko-online", personaName: "Toko Online" });
    expect(iv.role_pack).toBe("umum");
    const deps = { db, config };
    await interviewTurn(deps, iv.id, "Halo, mari mulai.");
    const closed = await interviewTurn(deps, iv.id, "Saya jual baju muslim di Shopee dan Tokopedia, pembeli ibu-ibu 25-40 tahun.");
    expect(closed.stage).toBe(2);
    expect(closed.state.roles.status).toBe("menunggu");
    const proposed = closed.state.roles.proposed;
    expect(proposed.map((r) => r.id)).toContain("manajer-marketplace");
    expect(proposed.find((r) => r.id === "manajer-marketplace")!.limits!.join(" ")).toMatch(/Seller Center/);

    const view = chooseRoles(db, iv.id, [proposed.find((r) => r.id === "manajer-marketplace")]);
    expect(getInterview(db, iv.id)!.role_pack).toBe("marketplace");
    expect(view.roles.chosen[0]!.title).toBe("Manajer marketplace");
    expect(view.stages.find((s) => s.n === 2)!.slots.map((s) => s.id)).toContain("pesanan_harian");
    expect(fs.readFileSync(path.join(interviewDir(iv.id), "CLAUDE.md"), "utf8")).toContain("Penjual marketplace");

    const att = addInterviewAttachment(db, iv.id, "ekspor-pesanan.csv", Buffer.from("no,produk\n1,gamis\n"));
    expect(att.attachments.map((a) => a.name)).toEqual(["ekspor-pesanan.csv"]);
    expect(() => addInterviewAttachment(db, iv.id, "x.exe", Buffer.from("a"))).toThrow(/belum didukung/);

    const dump = path.join(interviewDir(iv.id), "args.jsonl");
    process.env.FAKE_ENV_DUMP = dump;
    let last = await interviewTurn(deps, iv.id, "Ini contoh ekspor pesanan saya.");
    delete process.env.FAKE_ENV_DUMP;
    expect(fs.readFileSync(dump, "utf8")).toContain("lampiran/ekspor-pesanan.csv");
    expect(parseState(getInterview(db, iv.id)!.state_json).attachments[0]!.noted).toBe(true);
    for (let i = 0; i < 20 && !last.finished; i++) last = await interviewTurn(deps, iv.id, i % 2 ? "Lanjut." : "Sekitar 40 orderan per hari, 3 jam untuk chat.");
    expect(last.finished).toBe(true);
    const final = interviewStateView(getInterview(db, iv.id)!);
    for (const st of final.stages) expect(st.coverage, `babak ${st.n}`).toBe(100);

    const g = await generateFromInterview(deps, iv.id);
    expect(g.spec.role_pack).toBe("marketplace");
    const fromMissions = g.spec.jobs.filter((j) => g.quality.weak.some((w) => w.id === j.id));
    expect(g.quality.fixed.length).toBeGreaterThanOrEqual(3);
    expect(g.quality.dropped).toEqual([]);
    for (const j of fromMissions) {
      expect(j.contract!.sources.length).toBeGreaterThan(0);
      expect(j.contract!.steps.length).toBeGreaterThanOrEqual(2);
      expect(j.enabled).toBe(true);
    }
    expect(g.spec.jobs.find((j) => j.id === "siapkan-draf-balasan-chat-pembeli")!.approval).toBe("required");
    // Misi bawaan pack hanya usulan nonaktif (C2).
    expect(g.spec.jobs.find((j) => j.id === "pantau-pesanan-pagi")!.enabled).toBe(false);
    expect(g.dryRunIds.length).toBe(g.spec.jobs.filter((j) => j.enabled).length);
    const meta = JSON.parse(fs.readFileSync(path.join(personaDir("toko-online"), "interview-meta.json"), "utf8"));
    expect(meta.roles[0].id).toBe("manajer-marketplace");
    expect(fs.existsSync(path.join(personaDir("toko-online"), "knowledge", "ekspor-pesanan.csv"))).toBe(true);
    expect(jobRunPrompt(fromMissions[0]!)).toContain("Kontrak misi:");
    db.prepare("UPDATE runs SET status = 'canceled' WHERE persona_id = 'toko-online'").run();
  });

  it("misi tanpa kontrak setelah perbaikan ditolak; semua ditolak = ekstraksi diulang", async () => {
    const iv = startInterview(db, { personaId: "tanpa-kontrak", personaName: "Tanpa Kontrak", rolePack: "umum" });
    const weak = JSON.stringify({ name: "X", jobs: [{ id: "rekap", title: "Rekap", trigger: "manual", prompt: "rekap" }] });
    const good = JSON.stringify({
      name: "X",
      jobs: [{
        id: "rekap", title: "Rekap", trigger: "manual", prompt: "Rekap dokumen",
        contract: { sources: ["knowledge/dokumen.xlsx"], steps: ["Buka berkas", "Rangkum"], output: "Ringkasan", recipient: "pemilik", approval_points: [], on_failure: "Laporkan" },
      }],
    });
    const s = scripted([weak, '{"jobs": []}', good]);
    const g = await generateFromInterview({ db, config, runClaudeImpl: s.impl }, iv.id, { dryRun: false });
    expect(s.prompts).toHaveLength(3);
    expect(s.prompts[1]).toContain("Perbaiki job berikut");
    expect(s.prompts[2]).toContain("tanpa kontrak misi");
    expect(g.spec.jobs.find((j) => j.id === "rekap")!.contract!.sources).toEqual(["knowledge/dokumen.xlsx"]);
  });

  it("cukup dulu: tepat satu misi dari ekstraksi", async () => {
    const iv = startInterview(db, { personaId: "satu-misi", personaName: "Satu Misi", rolePack: "umum" });
    const c = { sources: ["knowledge/a.csv"], steps: ["a langkah", "b langkah"], output: "Tabel", recipient: "pemilik", approval_points: [], on_failure: "Laporkan" };
    const s = scripted([JSON.stringify({ name: "Y", jobs: [{ id: "satu", title: "Satu", prompt: "Satu", contract: c }, { id: "dua", title: "Dua", prompt: "Dua", contract: c }] })]);
    const g = await generateFromInterview({ db, config, runClaudeImpl: s.impl }, iv.id, { singleMission: true, dryRun: false });
    expect(s.prompts[0]).toContain("TEPAT SATU job");
    expect(g.spec.jobs.map((j) => j.id)).toContain("satu");
    expect(g.spec.jobs.map((j) => j.id)).not.toContain("dua");
  });

  it("Ajari lagi: lanjut dari babak 2, misi lama tetap, misi baru ditambah", async () => {
    const base = mergeWithPack({ id: "ajar", name: "Ajar", jobs: [{ id: "lama", title: "Lama", prompt: "Pekerjaan lama", trigger: "manual", approval: "policy", retryable: true, skip_if_missed: false, respect_working_hours: true, priority: 50, requires_profiles: [], enabled: true }] }, getRolePack("umum"));
    writePersona(db, base);
    const iv = startInterview(db, { personaId: "ajar", update: true });
    expect(iv.stage).toBe(2);
    expect(fs.readFileSync(path.join(interviewDir(iv.id), "CLAUDE.md"), "utf8")).toContain("- Lama");
    const c = { sources: ["knowledge/baru.csv"], steps: ["Buka", "Rangkum"], output: "Tabel", recipient: "pemilik", approval_points: [], on_failure: "Laporkan" };
    const s = scripted([JSON.stringify({ name: "Ajar", jobs: [{ id: "baru", title: "Baru", prompt: "Misi baru", contract: c }] })]);
    const g = await generateFromInterview({ db, config, runClaudeImpl: s.impl }, iv.id, { dryRun: false });
    expect(s.prompts[0]).toContain("PERSONA YANG SUDAH ADA");
    expect(g.spec.jobs.map((j) => j.id)).toEqual(expect.arrayContaining(["lama", "baru"]));
    expect(loadPersona("ajar").jobs.find((j) => j.id === "lama")!.enabled).toBe(true);
  });
});

describe("mutu misi dan formulir misi", () => {
  it("assessJob menandai kontrak hilang, sumber samar, berulang tanpa jadwal, aksi keluar tanpa izin", () => {
    const base = { id: "x", title: "Rekap harian", prompt: "Kirim rekap", trigger: "manual" as const, approval: "none" as const, retryable: true, skip_if_missed: false, respect_working_hours: true, priority: 50, requires_profiles: [], enabled: true };
    const issues = assessJob(base, { browser_profiles: [] });
    expect(issues.join("|")).toMatch(/kontrak misi belum ada/);
    expect(issues.join("|")).toMatch(/tanpa jadwal/);
    expect(issues.join("|")).toMatch(/approval "none"/);
    const vague = assessJob({ ...base, approval: "required", contract: { sources: ["data"], steps: ["a langkah", "b langkah"], output: "x x", recipient: "pemilik", approval_points: [], on_failure: "lapor" } }, { browser_profiles: [] });
    expect(vague.join("|")).toMatch(/terlalu umum/);
    expect(vague.join("|")).toMatch(/titik izin/);
  });
  it("formulir misi menghasilkan kontrak lengkap dan menolak jadwal yang tidak dikenali", () => {
    const j = missionFromForm({ what: "Rekap orderan Shopee kemarin", when: "setiap hari 08:00", source: "https://seller.shopee.co.id", needsApproval: true }, new Set());
    expect(j).toMatchObject({ trigger: "schedule", schedule: "setiap hari 08:00", approval: "required" });
    expect(j.contract!.approval_points.length).toBe(1);
    expect(() => missionFromForm({ what: "Rekap orderan", when: "kapan-kapan", source: "x.csv", needsApproval: false }, new Set())).toThrow(/Jadwal/);
    const added = addMissionFromForm(db, "ajar", { what: "Rangkum email masuk", source: "knowledge/email.txt", needsApproval: false });
    expect(loadPersona("ajar").jobs.find((x) => x.id === added.id)!.contract!.sources).toEqual(["knowledge/email.txt"]);
  });
});
