import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, personaDir, paths, enqueueRun, claimNextRun, executeRun,
  getRun, transition, requestApproval, decideApproval, startInterview, interviewTurn, generateFromInterview,
  addMemory, updateMemory, forgetMemory, forgetMatching, listMemories, searchMemories, buildMemoryDigest, memoriesSince,
  recordRunJejak, seedFromInterview, renderMemoryFiles, memoryStats, exportMemories, looksLikeCredential, redactMemoryText,
  linkSystemPlugins, accountPluginState, computeToolPolicy, loadPersona, runDoctor, MemoryError, REDACTED,
  type ClaudeInvocation, type ClaudeResult, type DB, type Config,
} from "../src/index.js";

let db: DB;
let config: Config;

const ok = (over: Partial<ClaudeResult> = {}): ClaudeResult => ({
  outcome: "success", sessionId: "sess-m", resultText: "selesai", tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1, ...over,
});

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.runs.retryDelaysSec = [0, 0];
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  writePersona(db, mergeWithPack({ id: "bisnis", name: "Bisnis" }, getRolePack("bisnis")));
});

describe("ingatan: rahasia tidak pernah disimpan", () => {
  it("menolak password, PIN, OTP, dan token dari pemilik atau agent", () => {
    for (const text of [
      "password SIAKAD saya: Rahasia123",
      "Kata sandi email adalah kopi-pagi-99",
      "PIN ATM 123456",
      "kode OTP 884211",
      "token github ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "kunci sk-ant-api03-abcdefghijklmnop",
    ]) {
      expect(looksLikeCredential(text), text).toBe(true);
      expect(() => addMemory(db, { scope: "owner", kind: "fakta", text, source: "pemilik" })).toThrow(MemoryError);
    }
    expect(listMemories(db, { personaId: "owner" })).toEqual([]);
    // Kalimat tentang password tanpa nilai tetap boleh.
    expect(looksLikeCredential("Jangan pernah menyimpan password; login selalu manual.")).toBe(false);
  });

  it("jejak otomatis disunting, tidak ditolak", () => {
    expect(redactMemoryText("hasil: password: abc123 dan Bearer abcdefghijklmnop123")).not.toMatch(/abc123|abcdefghijklmnop123/);
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "uji" });
    transition(db, run.id, "running");
    const done = transition(db, run.id, "succeeded", { result_text: "Login berhasil. password: Rahasia123 tersimpan", finished_at: new Date().toISOString() });
    const j = recordRunJejak(db, done)!;
    expect(j.text).toContain(REDACTED);
    expect(j.text).not.toContain("Rahasia123");
    forgetMemory(db, j.id);
  });
});

describe("ingatan: CRUD, sematkan, lupakan", () => {
  it("disematkan dirender ke ingatan.md (persona + pemilik) dan diimpor CLAUDE.md, tidak masuk git", () => {
    const own = addMemory(db, { scope: "owner", kind: "preferensi", text: "Panggil saya Pak Adit", source: "pemilik", pinned: true });
    const per = addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Kelas A setiap Senin pukul 08.00", source: "pemilik", pinned: true });
    const file = fs.readFileSync(path.join(personaDir("dosen"), "ingatan.md"), "utf8");
    expect(file).toContain("Panggil saya Pak Adit");
    expect(file).toContain("Kelas A setiap Senin");
    // ingatan persona dosen tidak bocor ke persona lain, ingatan pemilik ikut
    const other = fs.readFileSync(path.join(personaDir("bisnis"), "ingatan.md"), "utf8");
    expect(other).toContain("Panggil saya Pak Adit");
    expect(other).not.toContain("Kelas A");
    expect(fs.readFileSync(path.join(paths().shared, "INGATAN.md"), "utf8")).toContain("Panggil saya Pak Adit");
    expect(fs.readFileSync(path.join(personaDir("dosen"), "CLAUDE.md"), "utf8")).toMatch(/^@ingatan\.md$/m);
    expect(fs.readFileSync(path.join(personaDir("dosen"), ".gitignore"), "utf8")).toMatch(/^ingatan\.md$/m);
    // duplikat persis tidak digandakan
    expect(addMemory(db, { scope: "owner", kind: "preferensi", text: "Panggil  saya Pak Adit", source: "pemilik" }).id).toBe(own.id);
    forgetMemory(db, per.id);
  });

  it("lupakan menghapus isi, mengeluarkan dari pencarian dan file", () => {
    const m = addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Mahasiswa Budi Santoso cuti semester ini", source: "pemilik", pinned: true });
    expect(searchMemories(db, "dosen", "Budi").map((r) => r.id)).toContain(m.id);
    expect(forgetMemory(db, m.id)).toBe(true);
    const row = db.prepare("SELECT text, forgotten_at FROM memories WHERE id = ?").get(m.id) as { text: string; forgotten_at: string };
    expect(row.text).toBe("");
    expect(row.forgotten_at).toBeTruthy();
    expect(searchMemories(db, "dosen", "Budi")).toEqual([]);
    expect(fs.readFileSync(path.join(personaDir("dosen"), "ingatan.md"), "utf8")).not.toContain("Budi");
    expect(JSON.stringify(db.prepare("SELECT detail FROM audit_log WHERE object = ?").all(String(m.id)))).not.toContain("Budi");
    expect(forgetMemory(db, m.id)).toBe(false);
  });

  it("lupakan semua tentang X memakai semua kata (AND)", () => {
    const a = addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Budi Santoso ketua kelas B", source: "pemilik" });
    const b = addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Budi Hartono asisten lab", source: "pemilik" });
    expect(forgetMatching(db, "Budi Santoso", { personaId: "dosen" })).toBe(1);
    expect(listMemories(db, { personaId: "dosen" }).map((r) => r.id)).toContain(b.id);
    expect(listMemories(db, { personaId: "dosen" }).map((r) => r.id)).not.toContain(a.id);
    forgetMemory(db, b.id);
  });

  it("usulan tidak dimuat sampai pemilik menyematkan; jejak tidak bisa diubah jenisnya", () => {
    const u = addMemory(db, { scope: "owner", kind: "fakta", text: "Pemilik mengajar di Universitas Contoh", source: "agent", status: "usulan", pinned: true });
    expect(u.pinned).toBe(0);
    expect(fs.readFileSync(path.join(paths().shared, "INGATAN.md"), "utf8")).toContain("1 usulan menunggu");
    expect(buildMemoryDigest(db, "dosen", { budgetChars: 4000 })).not.toContain("Universitas Contoh");
    const approved = updateMemory(db, u.id, { pinned: true });
    expect(approved.status).toBe("aktif");
    expect(fs.readFileSync(path.join(personaDir("dosen"), "ingatan.md"), "utf8")).toContain("Universitas Contoh");
    forgetMemory(db, u.id);
  });
});

describe("ingatan: ringkasan per run", () => {
  it("urutan: keputusan/preferensi, jejak misi yang sama, fakta; tidak melewati anggaran; yang disematkan tidak diulang", () => {
    const ids = [
      addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Fakta umum persona dosen", source: "pemilik" }).id,
      addMemory(db, { scope: "owner", kind: "keputusan", text: "Laporan dikirim dalam bentuk tabel", source: "pemilik" }).id,
      addMemory(db, { scope: "persona", personaId: "dosen", kind: "jejak", text: "Minggu lalu 12 mahasiswa belum mengumpulkan", source: "run", jobId: "rekap-tugas-mingguan" }).id,
      addMemory(db, { scope: "persona", personaId: "dosen", kind: "jejak", text: "Jejak job lain", source: "run", jobId: "input-nilai" }).id,
      addMemory(db, { scope: "persona", personaId: "bisnis", kind: "keputusan", text: "Keputusan persona bisnis", source: "pemilik" }).id,
      addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Disematkan tidak diulang", source: "pemilik", pinned: true }).id,
    ];
    const d = buildMemoryDigest(db, "dosen", { jobId: "rekap-tugas-mingguan", budgetChars: 2000 });
    const order = ["Laporan dikirim", "12 mahasiswa", "Fakta umum"].map((t) => d.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(d).not.toContain("Jejak job lain");
    expect(d).not.toContain("persona bisnis");
    expect(d).not.toContain("Disematkan tidak diulang");
    expect(d).toContain("memory_search");
    for (const budget of [150, 260, 400]) expect(buildMemoryDigest(db, "dosen", { jobId: "rekap-tugas-mingguan", budgetChars: budget }).length).toBeLessThanOrEqual(budget);
    expect(buildMemoryDigest(db, "dosen", { budgetChars: 0 })).toBe("");
    for (const id of ids) forgetMemory(db, id);
    expect(buildMemoryDigest(db, "dosen", { budgetChars: 2000 })).toBe("");
  });

  it("run headless: ringkasan masuk prompt sistem, jejak ditulis setelah selesai, run berikutnya melihat jejak", async () => {
    const pref = addMemory(db, { scope: "owner", kind: "preferensi", text: "Sapa mahasiswa dengan sopan", source: "pemilik" });
    enqueueRun(db, { personaId: "dosen", jobId: "rekap-tugas-mingguan", source: "schedule", prompt: "rekap" });
    const seen: ClaudeInvocation[] = [];
    const impl = async (i: ClaudeInvocation) => (seen.push(i), ok({ resultText: "## Rekap\n12 mahasiswa belum mengumpulkan tugas 3." }));
    const first = await executeRun({ db, config, runClaudeImpl: impl }, claimNextRun(db, 2)!);
    expect(first.status).toBe("succeeded");
    expect(seen[0]!.appendSystemPrompt).toContain("Sapa mahasiswa dengan sopan");
    const jejak = listMemories(db, { personaId: "dosen", kind: "jejak" });
    expect(jejak[0]!.job_id).toBe("rekap-tugas-mingguan");
    expect(jejak[0]!.run_id).toBe(first.id);
    expect(jejak[0]!.text).toContain("12 mahasiswa belum mengumpulkan");
    enqueueRun(db, { personaId: "dosen", jobId: "rekap-tugas-mingguan", source: "schedule", prompt: "rekap" });
    await executeRun({ db, config, runClaudeImpl: impl }, claimNextRun(db, 2)!);
    expect(seen[1]!.appendSystemPrompt).toContain("12 mahasiswa belum mengumpulkan");
    // dry-run tidak menulis jejak dan tidak boleh memakai memory_add
    const before = memoryStats(db).jejak;
    enqueueRun(db, { personaId: "dosen", jobId: "rekap-tugas-mingguan", source: "manual", phase: "dry", prompt: "dry" });
    await executeRun({ db, config, runClaudeImpl: impl }, claimNextRun(db, 2)!);
    expect(memoryStats(db).jejak).toBe(before);
    expect(seen[2]!.disallowedTools).toContain("mcp__claudia__memory_add");
    expect(computeToolPolicy({ persona: loadPersona("dosen"), phase: "normal" }).disallowed).not.toContain("mcp__claudia__memory_add");
    forgetMemory(db, pref.id);
  });

  it("jejak dipangkas per job (yang disematkan tetap)", () => {
    const keep = 3;
    const pinned = addMemory(db, { scope: "persona", personaId: "bisnis", kind: "jejak", text: "jejak penting", source: "run", jobId: "pangkas", pinned: true });
    for (let i = 0; i < 6; i++) {
      const r = enqueueRun(db, { personaId: "bisnis", jobId: "pangkas", source: "schedule", prompt: "x" });
      transition(db, r.id, "running");
      recordRunJejak(db, transition(db, r.id, "succeeded", { result_text: `hasil ${i}`, finished_at: new Date().toISOString() }), { keep });
    }
    const rows = listMemories(db, { personaId: "bisnis", kind: "jejak" }).filter((m) => m.job_id === "pangkas");
    expect(rows.filter((m) => !m.pinned)).toHaveLength(keep);
    expect(rows.map((m) => m.id)).toContain(pinned.id);
  });

  it("penolakan approval + catatan pemilik menjadi jejak", async () => {
    const run = enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "schedule", prompt: "input" });
    transition(db, run.id, "running");
    const a = await requestApproval(db, { runId: run.id, action: "Input nilai kelas A", summary: "uji", ttlHours: 1 });
    transition(db, run.id, "waiting_approval");
    decideApproval(db, a.id, "rejected", "web", "Bobot UTS salah, pakai 30%");
    expect(getRun(db, run.id)!.status).toBe("rejected");
    const j = listMemories(db, { personaId: "dosen", kind: "jejak" }).find((m) => m.run_id === run.id)!;
    expect(j.text).toContain("ditolak");
    expect(j.text).toContain("Bobot UTS salah, pakai 30%");
  });

  it("chat lanjutan: hanya ingatan baru disisipkan di awal pesan", async () => {
    const r1 = enqueueRun(db, { personaId: "dosen", source: "chat", prompt: "halo", chatRef: "telegram:42" });
    transition(db, r1.id, "running");
    transition(db, r1.id, "succeeded", { session_id: "s-chat", finished_at: new Date().toISOString() });
    const since = getRun(db, r1.id)!.created_at;
    await new Promise((r) => setTimeout(r, 5));
    const m = addMemory(db, { scope: "persona", personaId: "dosen", kind: "fakta", text: "Rapat prodi pindah ke Kamis", source: "pemilik" });
    expect(memoriesSince(db, "dosen", since)).toContain("Rapat prodi pindah ke Kamis");
    enqueueRun(db, { personaId: "dosen", source: "chat", prompt: "jadwal?", chatRef: "telegram:42", resumeSessionId: "s-chat" });
    const seen: ClaudeInvocation[] = [];
    await executeRun({ db, config, runClaudeImpl: async (i) => (seen.push(i), ok()) }, claimNextRun(db, 2)!);
    expect(seen[0]!.prompt.startsWith("[Ingatan baru")).toBe(true);
    expect(seen[0]!.prompt).toContain("Rapat prodi pindah ke Kamis");
    expect(seen[0]!.prompt.endsWith("jadwal?")).toBe(true);
    expect(seen[0]!.appendSystemPrompt).not.toContain("INGATAN CLAUDIA");
    forgetMemory(db, m.id);
  });
});

describe("ingatan: interview dan ekspor", () => {
  it("babak pertama → usulan ingatan pemilik; babak lain → ingatan persona; butir rahasia dilewati", () => {
    const n = seedFromInterview(db, "bisnis", {
      "1": "- Nama pemilik: Adit, pemilik kedai kopi\n- Suka laporan singkat",
      "2": "- Buka setiap hari 07.00–21.00\n- Jangan kirim pesan ke pelanggan tanpa izin\n- password seller: kopi123",
    });
    expect(n).toBe(4);
    const owner = listMemories(db, { personaId: "owner", status: "usulan" });
    expect(owner.map((m) => m.text)).toContain("Nama pemilik: Adit, pemilik kedai kopi");
    const persona = listMemories(db, { personaId: "bisnis" }).filter((m) => m.source === "interview");
    expect(persona.find((m) => m.text.startsWith("Jangan kirim"))!.kind).toBe("preferensi");
    expect(JSON.stringify(listMemories(db, { limit: 1000 }))).not.toContain("kopi123");
  });

  it("generateFromInterview menanam ingatan dari ringkasan (claude palsu)", async () => {
    const iv = startInterview(db, { personaId: "ingat", personaName: "Dosen Ingat", rolePack: "dosen" });
    for (let i = 0; i < getRolePack("dosen").stages.length; i++) {
      await interviewTurn({ db, config }, iv.id, "Mari lanjutkan.");
      await interviewTurn({ db, config }, iv.id, "Saya menyiapkan bahan kelas setiap Senin.");
    }
    await generateFromInterview({ db, config }, iv.id, { dryRun: false });
    expect(listMemories(db, { personaId: "ingat" }).filter((m) => m.source === "interview").length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(personaDir("ingat"), "ingatan.md"))).toBe(true);
  });

  it("ekspor tanpa yang dilupakan; render ulang aman dipanggil berkali-kali", () => {
    const m = addMemory(db, { scope: "owner", kind: "fakta", text: "Untuk diekspor", source: "pemilik" });
    const gone = addMemory(db, { scope: "owner", kind: "fakta", text: "Untuk dilupakan", source: "pemilik" });
    forgetMemory(db, gone.id);
    const ex = exportMemories(db);
    expect(ex.memories.map((r) => r.id)).toContain(m.id);
    expect(ex.memories.map((r) => r.id)).not.toContain(gone.id);
    renderMemoryFiles(db);
    renderMemoryFiles(db);
    expect(runDoctor({ db, config, quick: true }).find((c) => c.id === "memory")!.status).toBe("ok");
  });
});

describe("claude-mem untuk akun terkelola", () => {
  it("menautkan ~/.claude/plugins (palsu) ke folder akun tanpa menimpa yang ada", () => {
    const home = fs.mkdtempSync(path.join(paths().home, "akun-"));
    expect(linkSystemPlugins(home)).toBe("missing");
    fs.mkdirSync(path.join(process.env.CLAUDIA_SYSTEM_CLAUDE_DIR!, "plugins"), { recursive: true });
    expect(accountPluginState(home)).toBe("none");
    expect(linkSystemPlugins(home)).toBe("linked");
    expect(accountPluginState(home)).toBe("linked");
    expect(fs.realpathSync(path.join(home, "plugins"))).toBe(fs.realpathSync(path.join(process.env.CLAUDIA_SYSTEM_CLAUDE_DIR!, "plugins")));
    expect(linkSystemPlugins(home)).toBe("exists");
    const own = fs.mkdtempSync(path.join(paths().home, "akun-"));
    fs.mkdirSync(path.join(own, "plugins"));
    expect(linkSystemPlugins(own)).toBe("exists");
    expect(accountPluginState(own)).toBe("own");
  });
});
