import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, loadPersona, personaDir, paths,
  enqueueRun, claimNextRun, executeRun, getRun, transition, addKnowledge, searchKnowledge, extractText,
  readTable, readSheets, parseCsv, parseNumber, queryTable, profileTable, profileText, writeXlsx, toCsv, csvField,
  resolveTableFile, writeOutput, listOutputs, outputPath, safeOutputName, runOutputs,
  startFirstMission, firstMissionFor, firstMissionInfo, listSamples, resumeBlockedRuns, stationsNotReady,
  computeToolPolicy, unclassifiedClaudiaTools, CLAUDIA_WRITE_TOOLS, DRY_DENY, registerChannel, unregisterChannel,
  type ClaudeInvocation, type ClaudeResult, type DB, type Config, type OwnerFile,
} from "@claudia/core";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, "fixtures", "rekap-nilai-openpyxl.xlsx");
let db: DB;
let config: Config;

const ok = (text = "Ringkasan selesai."): ClaudeResult => ({
  outcome: "success", resultText: text, sessionId: "s", tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1,
});

async function runNext(impl?: (inv: ClaudeInvocation) => Promise<ClaudeResult>) {
  const run = claimNextRun(db, 9)!;
  expect(run).toBeTruthy();
  return executeRun({ db, config, ...(impl ? { runClaudeImpl: impl } : {}) }, run);
}

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
  });
  const spec = mergeWithPack(
    {
      id: "dosen",
      name: "Bu Rina",
      browser_profiles: [{ id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", sensitive: true }],
      jobs: [
        {
          id: "nilai-akhir", title: "Hitung nilai akhir", trigger: "manual", prompt: "Hitung nilai akhir per mahasiswa.",
          contract: {
            sources: ["knowledge/rekap-nilai.xlsx dari pemilik"], steps: ["Baca komponen nilai", "Hitung nilai akhir 30/30/40"],
            output: "Tabel nilai akhir di hasil/nilai-akhir.xlsx", recipient: "pemilik lewat Telegram", approval_points: [], on_failure: "Laporkan kolom yang kosong",
          },
          // Misi ini biasanya juga membuka SIAKAD; uji berkas tidak boleh menunggu login.
          // browse_clicks: misi biasa meminta izin jelajah (ADR-16); uji berkas tidak boleh (ADR-18).
          requires_profiles: ["siakad"], browse_clicks: true, enabled: true,
        } as never,
      ],
      first_mission: "nilai-akhir",
    },
    getRolePack("dosen"),
  );
  writePersona(db, spec);
});

describe("tabel: baca Excel/CSV (F1)", () => {
  it("membaca .xlsx buatan penulis lain (openpyxl): lembar, judul kolom, angka, tanggal, sel kosong", async () => {
    const t = await readTable(FIXTURE);
    expect(t.sheets).toEqual(["Nilai Kelas", "Bobot"]);
    expect(t.header).toEqual(["NIM", "Nama", "Kelas", "Tugas", "UTS", "UAS", "Tanggal UAS", "Catatan"]);
    expect(t.rows[0]!.slice(0, 7)).toEqual(["2301001", "Ayu Lestari", "A", 85, 78, 88, "2026-12-10"]);
    expect(t.rows[3]![5]).toBeNull();
    expect((await readTable(FIXTURE, { sheet: "bobot" })).rows).toEqual([["Tugas", 0.3], ["UTS", 0.3], ["UAS", 0.4]]);
    expect((await readTable(FIXTURE, { sheet: 2 })).sheet).toBe("Bobot");
    await expect(readTable(FIXTURE, { sheet: "Tidak ada" })).rejects.toThrow(/Lembar yang ada: Nilai Kelas, Bobot/);
  });

  it("menulis .xlsx yang terbaca ulang; teks tidak pernah menjadi rumus", async () => {
    const f = path.join(paths().home, "uji-tulis.xlsx");
    fs.writeFileSync(f, writeXlsx([{ name: "Data: [1]", rows: [["Nama", "Nilai"], ["=HYPERLINK(\"x\")", 80.5], ["Ana", true]] }, { name: "Data: [1]", rows: [["a"]] }]));
    const sheets = await readSheets(f);
    expect(sheets.map((s) => s.name)).toEqual(["Data   1", "Data   1 (2)"]);
    expect(sheets[0]!.rows).toEqual([["Nama", "Nilai"], ["=HYPERLINK(\"x\")", 80.5], ["Ana", true]]);
    const raw = fs.readFileSync(f);
    expect(raw.subarray(0, 2).toString()).toBe("PK");
  });

  it("CSV: pemisah ; dan , ditebak, tanda kutip, BOM; .xls dan jenis lain ditolak dengan pesan jelas", async () => {
    expect(parseCsv("﻿Nama;Nilai\n\"Ana; S\";85,5\r\nBudi;\n")).toEqual([["Nama", "Nilai"], ["Ana; S", "85,5"], ["Budi", null]]);
    expect(parseCsv('a,b\n"x ""y""",2\n')).toEqual([["a", "b"], ['x "y"', "2"]]);
    await expect(readTable("/tmp/lama.xls")).rejects.toThrow(/simpan sebagai \.xlsx/);
    await expect(readTable("/tmp/catatan.docx")).rejects.toThrow(/bukan tabel/);
  });

  it("angka format Indonesia", () => {
    expect([parseNumber("1.250.000"), parseNumber("85,5"), parseNumber("Rp 12.000"), parseNumber("85.5"), parseNumber("1,250.50"), parseNumber("75%"), parseNumber("(5.000)")])
      .toEqual([1250000, 85.5, 12000, 85.5, 1250.5, 75, -5000]);
    expect([parseNumber("6O"), parseNumber("2026-12-01"), parseNumber(null), parseNumber(true)]).toEqual([null, null, null, null]);
  });

  it("Arsip: unggahan .xlsx diindeks per lembar dan bisa dicari", () => {
    const r = addKnowledge(db, "dosen", "rekap-kelas.xlsx", fs.readFileSync(FIXTURE));
    expect(r.indexed).toBe(true);
    expect(extractText(r.path)).toContain("## Lembar: Bobot");
    expect(searchKnowledge(db, "dosen", "Maharani")[0]?.title).toBe("rekap-kelas.xlsx");
  });
});

describe("tabel: hitung pasti (C5)", () => {
  const t = { sheet: "S", sheets: ["S"], header: ["Nama", "Kelas", "Tugas", "UTS", "UAS"], rows: [
    ["Ana", "A", 80, 75, 90], ["Budi", "A", 70, "6O", 85], ["Cici", "B", "90", "88,5", 100], ["Dedi", "B", 60, 70, null],
  ] } as Parameters<typeof queryTable>[0];

  it("nilai akhir berbobot, huruf mutu, urut (kosong di akhir), pilih kolom", () => {
    const r = queryTable(t, {
      derive: [{ as: "Akhir", weights: { tugas: 0.3, UTS: 0.3, UAS: 0.4 } }],
      bands: [{ column: "Akhir", as: "Huruf", scale: [{ min: 70, label: "B" }, { min: 85, label: "A" }, { min: 0, label: "C" }] }],
      sort: [{ column: "Akhir", dir: "desc" }],
      columns: ["Nama", "Akhir", "Huruf"],
    });
    expect(r.rows).toEqual([["Cici", 93.55, "A"], ["Ana", 82.5, "B"], ["Budi", null, null], ["Dedi", null, null]]);
    expect(r.notes.join(" ")).toMatch(/2 baris tanpa angka lengkap/);
  });

  it("saring + kelompok + agregat; sel bukan angka dicatat", () => {
    const r = queryTable(t, { filter: [{ column: "Tugas", op: ">=", value: 70 }], groupBy: ["Kelas"], aggregate: [{ fn: "count" }, { fn: "avg", column: "UTS" }, { fn: "sum", column: "Tugas" }] });
    expect(r.header).toEqual(["Kelas", "Jumlah baris", "Rata-rata UTS", "Total Tugas"]);
    expect(r.rows).toEqual([["A", 2, 75, 150], ["B", 1, 88.5, 90]]);
    expect(r.notes.join(" ")).toMatch(/1 sel bukan angka/);
    expect(() => queryTable(t, { groupBy: ["Prodi"] })).toThrow(/Kolom "Prodi" tidak ada. Kolom yang ada: Nama, Kelas/);
  });

  it("ringkasan otomatis menemukan kolom angka, kelompok, dan sel yang perlu dicek", () => {
    const p = profileTable(t);
    expect(p.numbers.map((n) => n.column)).toEqual(["Tugas", "UTS", "UAS"]);
    expect(p.group?.by).toBe("Kelas");
    expect(p.issues).toEqual([
      { row: 3, column: "UTS", value: "6O", problem: "bukan angka" },
      { row: 5, column: "UAS", value: null, problem: "kosong" },
    ]);
    expect(profileText(p)).toMatch(/4 baris data/);
  });

  it("CSV hasil: BOM + teks berawalan = diberi kutip tunggal", () => {
    expect(csvField("=1+1")).toBe("'=1+1");
    expect(csvField("-5")).toBe("-5");
    expect(toCsv([["a", "b,c"]])).toBe('﻿a,"b,c"\r\n');
  });
});

describe("pagar path tool tabel", () => {
  it("baca hanya dari Arsip persona, hasil/, dan Arsip Bersama; tidak dari pribadi/ atau luar", () => {
    addKnowledge(db, "shared", "bersama.csv", Buffer.from("a,b\n1,2\n"));
    addKnowledge(db, "dosen", "rahasia.csv", Buffer.from("a\n1\n"), undefined, { private: true });
    expect(resolveTableFile("dosen", "knowledge/rekap-kelas.xlsx")).toMatch(/knowledge\/rekap-kelas\.xlsx$/);
    expect(resolveTableFile("dosen", "rekap-kelas.xlsx")).toMatch(/rekap-kelas\.xlsx$/);
    expect(resolveTableFile("dosen", "bersama/bersama.csv")).toMatch(/shared/);
    for (const bad of ["../dosen/knowledge/rekap-kelas.xlsx", "knowledge/../../../config.json.csv", "/etc/passwd.csv", "knowledge/pribadi/rahasia.csv", "rahasia.csv", "persona.yaml"]) {
      expect(() => resolveTableFile("dosen", bad), bad).toThrow();
    }
    // Symlink di Arsip yang menunjuk ke luar ditolak.
    const outside = path.join(paths().home, "luar.csv");
    fs.writeFileSync(outside, "x\n1\n");
    fs.symlinkSync(outside, path.join(personaDir("dosen"), "knowledge", "tautan.csv"));
    expect(() => resolveTableFile("dosen", "knowledge/tautan.csv")).toThrow(/tidak ditemukan/);
  });

  it("tulis hanya ke hasil/ dengan nama aman; tautan di tujuan ditolak; hasil tidak masuk git persona", () => {
    const w = writeOutput(db, "dosen", "nilai akhir.xlsx", [{ name: "Nilai", rows: [["Nama"], ["Ana"]] }]);
    expect(w.path).toBe(path.join(fs.realpathSync(personaDir("dosen")), "hasil", "nilai-akhir.xlsx"));
    expect(path.basename(writeOutput(db, "dosen", "../../persona.csv", [{ name: "x", rows: [["a"]] }]).path)).toBe("persona.csv");
    expect(fs.readFileSync(path.join(personaDir("dosen"), "persona.yaml"), "utf8")).toContain("id: dosen");
    for (const bad of ["catatan.md", ".tersembunyi.csv", "skrip.sh", ""]) expect(() => safeOutputName(bad), bad).toThrow(/\.csv atau \.xlsx/);
    fs.symlinkSync(path.join(paths().home, "luar.csv"), path.join(personaDir("dosen"), "hasil", "jebakan.csv"));
    expect(() => writeOutput(db, "dosen", "jebakan.csv", [{ name: "x", rows: [["a"]] }])).toThrow(/tautan/);
    expect(listOutputs("dosen").map((f) => f.name)).toEqual(expect.arrayContaining(["nilai-akhir.xlsx", "persona.csv"]));
    expect(() => outputPath("dosen", "../persona.yaml")).toThrow();
    expect(fs.readFileSync(path.join(personaDir("dosen"), ".gitignore"), "utf8")).toMatch(/^hasil\/$/m);
  });

  it("semua tool server MCP claudia sudah digolongkan; table_write mati saat dry-run", () => {
    const src = ["main.ts", "orca.ts"].map((f) => fs.readFileSync(path.join(here, "..", "..", "mcp", "src", f), "utf8")).join("\n");
    const names = [...src.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]!);
    expect(names).toEqual(expect.arrayContaining(["table_read", "table_query", "table_write", "memory_add", "orca_delegate"]));
    expect(unclassifiedClaudiaTools(names)).toEqual([]);
    for (const t of CLAUDIA_WRITE_TOOLS) expect(DRY_DENY).toContain(`mcp__claudia__${t}`);
    const persona = loadPersona("dosen");
    expect(computeToolPolicy({ persona, phase: "dry" }).disallowed).toContain("mcp__claudia__table_write");
    expect(computeToolPolicy({ persona, phase: "normal" }).disallowed).not.toContain("mcp__claudia__table_write");
  });

  it("run pelanggan (ADR-17) tidak mendapat tool tabel; table_write ditolak tegas", () => {
    const persona = loadPersona("dosen");
    for (const phase of ["normal", "approved", "dry"] as const) {
      const p = computeToolPolicy({ persona, phase, customerRun: true });
      expect(p.disallowed, phase).toContain("mcp__claudia__table_write");
      expect(p.allowed.filter((t) => t.includes("table_")), phase).toEqual([]);
    }
  });
});

describe("stasiun belum login (A4)", () => {
  it("misi yang butuh stasiun `unknown` ditahan dengan pesan sederhana, lalu jalan lagi setelah stasiun aktif", async () => {
    const run = enqueueRun(db, { personaId: "dosen", jobId: "nilai-akhir", source: "manual", prompt: "x", priority: 99 });
    const done = await runNext(async () => {
      throw new Error("tidak boleh dipanggil");
    });
    expect(done.id).toBe(run.id);
    expect(done.status).toBe("blocked");
    expect(done.error).toMatch(/Hitung nilai akhir menunggu: SIAKAD belum pernah login\. Buka planet Bu Rina → Stasiun → "Login ke stasiun"/);
    expect(stationsNotReady(db, loadPersona("dosen"), ["siakad"])).toEqual([{ id: "siakad", label: "SIAKAD", status: "unknown" }]);
    db.prepare("UPDATE browser_profiles SET session_status = 'active' WHERE id = 'siakad'").run();
    expect(resumeBlockedRuns(db, "siakad")).toEqual([run.id]);
    expect(getRun(db, run.id)!.status).toBe("queued");
    transition(db, run.id, "canceled");
    db.prepare("UPDATE browser_profiles SET session_status = 'unknown' WHERE id = 'siakad'").run();
  });
});

describe("misi bawaan role pack mati (C2)", () => {
  it("bawaan pack nonaktif; misi yang diberikan spesifikasi tetap seperti tertulis", () => {
    const spec = mergeWithPack({ id: "x", name: "X", jobs: [{ id: "rekap-tugas-mingguan", title: "Rekap", prompt: "p", trigger: "manual", enabled: true } as never] }, getRolePack("dosen"));
    expect(spec.jobs.find((j) => j.id === "rekap-tugas-mingguan")!.enabled).toBe(true);
    expect(spec.jobs.filter((j) => j.id !== "rekap-tugas-mingguan").every((j) => !j.enabled)).toBe(true);
    expect(mergeWithPack({ id: "y", name: "Y" }, getRolePack("bisnis")).jobs.every((j) => !j.enabled)).toBe(true);
  });
});

describe("uji pertama dengan berkas (A4, C4)", () => {
  const sent: { text: string[]; files: OwnerFile[] } = { text: [], files: [] };
  beforeAll(() => {
    registerChannel({ name: "uji-hasil", notifyOwner: async (t) => void sent.text.push(t), reply: async () => {}, approval: async () => {}, sendFile: async (f) => void sent.files.push(f) });
  });
  afterEach(() => {
    sent.text.length = 0;
    sent.files.length = 0;
  });

  it("info: misi pertama dari wawancara, contoh role pack, dan stasiun", () => {
    expect(firstMissionFor(loadPersona("dosen"))?.id).toBe("nilai-akhir");
    const info = firstMissionInfo(db, "dosen");
    expect(info.mission).toMatchObject({ id: "nilai-akhir", title: "Hitung nilai akhir" });
    expect(info.samples).toEqual([expect.objectContaining({ id: "rekap-nilai" })]);
    expect(info.stations).toEqual([{ id: "siakad", label: "SIAKAD", status: "unknown" }]);
    for (const p of ["dosen", "bisnis", "marketplace", "cs", "developer", "umum"]) expect(listSamples(p).length, p).toBeGreaterThan(0);
  });

  it("berkas → Arsip + ringkasan pasti + berkas hasil → run tanpa stasiun/web → hasil terkirim ke pemilik", async () => {
    const r = await startFirstMission(db, "dosen", { name: "rekap-nilai.xlsx", data: fs.readFileSync(FIXTURE) });
    expect(r.file).toBe("rekap-nilai.xlsx");
    expect(r.mission).toEqual({ id: "nilai-akhir", title: "Hitung nilai akhir" });
    expect(r.summary).toMatch(/4 baris data di lembar "Nilai Kelas"/);
    expect(r.outputs).toEqual(["rekap-nilai-ringkasan.xlsx"]);
    const summarySheets = await readSheets(outputPath("dosen", r.outputs[0]!));
    expect(summarySheets.map((s) => s.name)).toEqual(["Ringkasan", "Per Kelas", "Perlu dicek"]);
    expect(fs.existsSync(path.join(personaDir("dosen"), "knowledge", "rekap-nilai.xlsx"))).toBe(true);

    let inv: ClaudeInvocation | undefined;
    let mcp: { mcpServers: Record<string, unknown> } | undefined;
    const done = await runNext(async (i) => {
      inv = i;
      mcp = JSON.parse(fs.readFileSync(i.mcpConfigPath!, "utf8"));
      writeOutput(db, "dosen", "nilai-akhir.xlsx", [{ name: "Nilai", rows: [["Nama", "Akhir"], ["Ana", 84.1]] }], { runId: r.runId });
      return ok("Nilai akhir 4 mahasiswa sudah dihitung. Dimas belum punya nilai UAS.");
    });
    expect(done.id).toBe(r.runId);
    expect(done.status).toBe("succeeded");
    expect(done.source).toBe("file");
    // Misi ber-browse_clicks tetap tidak meminta izin jelajah pada uji berkas, dan tidak ada tool jelajah terbuka.
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE run_id = ?").get(r.runId)).toEqual({ n: 0 });
    expect(inv!.allowedTools.some((t) => t.startsWith("mcp__playwright-siakad__browser_click"))).toBe(false);
    // Tidak menunggu SIAKAD (masih unknown), tanpa browser, tanpa web, kontrak misi + berkas di prompt.
    expect(Object.keys(mcp!.mcpServers)).toEqual(["claudia"]);
    expect(inv!.disallowedTools).toEqual(expect.arrayContaining(["WebFetch", "WebSearch"]));
    expect(inv!.prompt).toMatch(/^\[UJI BERKAS\]/);
    expect(inv!.prompt).toContain('HANYA berkas Arsip "knowledge/rekap-nilai.xlsx"');
    expect(inv!.prompt).toContain("Kontrak misi:");
    expect(inv!.appendSystemPrompt).toContain("mcp__claudia__table_write");
    expect(runOutputs(db, done)).toEqual(expect.arrayContaining(["rekap-nilai-ringkasan.xlsx", "nilai-akhir.xlsx"]));
    // Pengantaran berjalan asinkron setelah run selesai.
    for (let i = 0; i < 100 && (sent.files.length < 2 || !sent.text.length); i++) await new Promise((res) => setTimeout(res, 20));
    expect(sent.text.join("\n")).toMatch(/Misi «Uji pertama dengan berkas» \([^)]+\) selesai[\s\S]*Dimas belum punya nilai UAS/);
    expect(sent.files.map((f) => f.name).sort()).toEqual(["nilai-akhir.xlsx", "rekap-nilai-ringkasan.xlsx"]);
    expect(sent.files[0]!.caption).toMatch(/Hasil «Uji pertama/);
  });

  it("contoh role pack + Claude palsu: alur utuh tanpa Claude asli", async () => {
    const r = await startFirstMission(db, "dosen", { sample: "rekap-nilai" });
    expect(r.file).toBe("contoh-rekap-nilai.csv");
    expect(r.summary).toMatch(/Perlu dicek: 2 sel/);
    const done = await runNext();
    expect(done.status).toBe("succeeded");
    expect(done.result_text).toMatch(/Ringkasan latihan \(Claude palsu, bukan hasil Claude asli\)/);
    expect(done.result_text).toMatch(/12 baris data/);
  });

  it("menolak berkas yang bukan tabel atau kosong, dengan pesan Bahasa Indonesia", async () => {
    await expect(startFirstMission(db, "dosen", { name: "lama.xls", data: Buffer.from("x") })).rejects.toThrow(/simpan sebagai \.xlsx/);
    await expect(startFirstMission(db, "dosen", { name: "foto.png", data: Buffer.from("x") })).rejects.toThrow(/Excel \(\.xlsx\) atau CSV/);
    await expect(startFirstMission(db, "dosen", { name: "kosong.csv", data: Buffer.from("Nama,Nilai\n") })).rejects.toThrow(/belum berisi data/);
    await expect(startFirstMission(db, "dosen", { sample: "tidak-ada" })).rejects.toThrow(/Contoh berkas tidak ditemukan/);
  });

  afterAll(() => unregisterChannel("uji-hasil"));
});
