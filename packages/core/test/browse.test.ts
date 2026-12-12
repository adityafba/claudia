/**
 * Fase R (ADR-16): membaca di stasiun sensitif tanpa melepas pagar. Peta halaman dan jelajah sekali izin.
 * Semua memakai claude palsu dan daftar tool Playwright dari fixture; tidak ada situs atau Claude sungguhan.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, loadPersona, personaDir, PersonaSpecSchema,
  enqueueRun, claimNextRun, executeRun, getRun, requestApproval, decideApproval, listApprovals, getApproval, expireApprovals,
  computeToolPolicy, fenceRules, allowedHosts, stationPageProblem, validateReferences, sanitizeStationHints,
  BROWSER_READ_TOOLS, BROWSER_WRITE_TOOLS, BROWSER_BROWSE_TOOLS, BROWSER_BLOCKED_TOOLS, EGRESS_TOOLS, ORCA_WRITE_TOOLS,
  browseStationsFor, browseApprovalText, createBrowseWatch, isOneShot, browseGrant,
  addStationPage, removeStationPage, setMissionBrowse, stationPagesFor, stationReadingRows, securityChecks, STATION_READING,
  type BrowseClick, type ClaudeInvocation, type ClaudeResult, type DB, type Config, type PersonaSpec, type RunPhase,
} from "../src/index.js";

vi.setConfig({ testTimeout: 180_000 });
// Banyak langkah git sinkron: beri giliran ke event loop di antara tes (lihat security.test.ts).
beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "playwright-mcp-tools.json"), "utf8")) as {
  tools: { name: string; readOnly: boolean }[];
};

let db: DB;
let config: Config;
let spec: PersonaSpec;

const SIAKAD = "mcp__playwright-siakad__";
const BERITA = "mcp__playwright-berita__";
/** Tool tulis yang TIDAK boleh terbuka oleh izin jelajah. */
const LOCKED = ["browser_type", "browser_press_key", "browser_fill_form", "browser_file_upload", "browser_drag", "browser_drop", "browser_handle_dialog", "browser_evaluate", "browser_network_request"];

const ok = (over: Partial<ClaudeResult> = {}): ClaudeResult => ({
  outcome: "success", sessionId: "sess-jelajah", resultText: "rekap selesai", tokensIn: 1, tokensOut: 1, costUsd: 0, exitCode: 0, durationMs: 1, ...over,
});
const never = async (): Promise<ClaudeResult> => {
  throw new Error("Claude tidak boleh dipanggil di sini");
};

async function step(impl: (inv: ClaudeInvocation) => Promise<ClaudeResult>) {
  const run = claimNextRun(db, 9)!;
  expect(run).toBeTruthy();
  return { claimed: run, done: await executeRun({ db, config, runClaudeImpl: impl }, run) };
}

const audits = (action: string) =>
  (db.prepare("SELECT actor, object, detail FROM audit_log WHERE action = ? ORDER BY id").all(action) as { actor: string; object: string; detail: string }[])
    .map((r) => ({ actor: r.actor, object: r.object, ...JSON.parse(r.detail) }));

/** Antre misi jelajah, biarkan ia meminta izin, lalu kembalikan run asal dan approval-nya. */
async function askBrowse(jobId = "rekap-nilai") {
  const job = loadPersona("dosen").jobs.find((j) => j.id === jobId)!;
  enqueueRun(db, { personaId: "dosen", jobId, source: "manual", prompt: job.prompt, priority: 80 });
  const { claimed, done } = await step(never);
  const approval = listApprovals(db, "pending").find((a) => a.run_id === claimed.id)!;
  return { parent: claimed, done, approval };
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const toolResult = (id: string, text: string, isError = false) => ({
  type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: [{ type: "text", text }] }] },
});

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.runs.retryDelaysSec = [0, 0];
  });
  spec = mergeWithPack(
    {
      id: "dosen",
      name: "Dosen",
      browser_profiles: [
        {
          id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", check_url: "https://sso.example.ac.id/cek", sensitive: true,
          allowed_domains: ["univ.ac.id"], pages: [{ name: "Rekap nilai", url: "https://siakad.example.ac.id/nilai/rekap" }],
        },
        { id: "berita", label: "Portal", login_url: "https://portal.example.id/login", sensitive: false },
      ] as never,
      jobs: [
        { id: "rekap-nilai", title: "Rekap nilai kelas", prompt: "Rekap nilai semua kelas dari SIAKAD.", requires_profiles: ["siakad"], browse_clicks: true },
        { id: "baca-biasa", title: "Baca jadwal", prompt: "Baca jadwal kuliah.", requires_profiles: ["siakad"] },
        { id: "longgar", title: "Misi longgar", prompt: "Buka menu.", requires_profiles: ["siakad"], browse_clicks: true, approval: "none" },
      ] as never,
      policy: { approval: ["mcp__addon-x__kirim"], deny: [], auto: [] } as never,
    },
    getRolePack("dosen"),
  );
  writePersona(db, spec);
  // Pemilik sudah login ke SIAKAD: stasiun yang belum pernah login menahan misi (Fase Q, ADR-18).
  db.prepare("UPDATE browser_profiles SET session_status = 'active' WHERE id = 'siakad'").run();
});

describe("kebijakan tool per mode: normal / jelajah disetujui / approved", () => {
  const policy = (phase: RunPhase, browseProfiles?: string[], over: Partial<Parameters<typeof computeToolPolicy>[0]> = {}) =>
    computeToolPolicy({ persona: spec, phase, browseProfiles, addonIds: ["orca-konektor"], ...over });

  it("golongan tetap lengkap: izin jelajah hanya bagian dari tool tulis, sisanya persis daftar terkunci", () => {
    for (const t of BROWSER_BROWSE_TOOLS) expect(BROWSER_WRITE_TOOLS).toContain(t);
    expect(BROWSER_WRITE_TOOLS.filter((t) => !(BROWSER_BROWSE_TOOLS as readonly string[]).includes(t)).sort()).toEqual([...LOCKED].sort());
    for (const t of BROWSER_BROWSE_TOOLS) expect(BROWSER_BLOCKED_TOOLS as readonly string[]).not.toContain(t);
    // Tidak ada nama di luar daftar tool versi yang dipin.
    const names = fixture.tools.map((t) => t.name);
    for (const t of [...BROWSER_BROWSE_TOOLS, ...LOCKED]) expect(names).toContain(t);
    // Tombol keyboard tidak ikut dibuka: press_key bisa mengetik huruf dan mengirim form dengan Enter, dan daftar tool
    // tidak bisa menyaring argumennya. Yang dibuka persis dua tool.
    expect([...BROWSER_BROWSE_TOOLS]).toEqual(["browser_click", "browser_select_option"]);
    expect(BROWSER_BROWSE_TOOLS as readonly string[]).not.toContain("browser_press_key");
    expect(BROWSER_WRITE_TOOLS).toContain("browser_press_key");
  });

  it("tombol keyboard: tertutup di normal, dry, dan jelajah; hanya fase approved yang membukanya", () => {
    const key = `${SIAKAD}browser_press_key`;
    for (const p of [policy("normal"), policy("dry"), policy("normal", ["siakad"]), policy("dry", ["siakad"])]) {
      expect(p.disallowed).toContain(key);
      expect(p.allowed).not.toContain(key);
    }
    expect(policy("approved").allowed).toContain(key);
    expect(policy("approved").disallowed).not.toContain(key);
  });

  it("stasiun sensitif: normal menutup semua tulis, jelajah membuka klik saja, approved membuka semua", () => {
    const normal = policy("normal");
    const browse = policy("normal", ["siakad"]);
    const approved = policy("approved");
    for (const t of BROWSER_WRITE_TOOLS) {
      expect(normal.disallowed, `normal/${t}`).toContain(SIAKAD + t);
      expect(normal.allowed).not.toContain(SIAKAD + t);
      expect(approved.allowed, `approved/${t}`).toContain(SIAKAD + t);
      expect(approved.disallowed).not.toContain(SIAKAD + t);
    }
    for (const t of BROWSER_BROWSE_TOOLS) {
      expect(browse.allowed, `jelajah/${t}`).toContain(SIAKAD + t);
      expect(browse.disallowed).not.toContain(SIAKAD + t);
    }
    for (const t of LOCKED) {
      expect(browse.disallowed, `jelajah/${t}`).toContain(SIAKAD + t);
      expect(browse.allowed).not.toContain(SIAKAD + t);
    }
    for (const p of [normal, browse, approved]) {
      for (const t of BROWSER_READ_TOOLS) expect(p.allowed).toContain(SIAKAD + t);
      expect(p.disallowed).toContain(`${SIAKAD}browser_run_code_unsafe`);
      expect(p.allowed).not.toContain("mcp__playwright-siakad");
    }
  });

  it("stasiun tidak sensitif tidak berubah di ketiga mode", () => {
    for (const p of [policy("normal"), policy("normal", ["siakad"]), policy("approved")]) {
      for (const t of BROWSER_WRITE_TOOLS) expect(p.allowed).toContain(BERITA + t);
      expect(p.disallowed).toContain(`${BERITA}browser_run_code_unsafe`);
    }
  });

  it("izin jelajah tidak membuka gerbang lain: pagar berkas, pola approval, konektor, dan web tetap seperti fase normal", () => {
    const normal = policy("normal", undefined, { privateData: true });
    const browse = policy("normal", ["siakad"], { privateData: true });
    const added = BROWSER_BROWSE_TOOLS.map((t) => SIAKAD + t);
    // Satu-satunya beda dengan fase normal: dua tool (klik dan pilih) di stasiun yang disetujui.
    expect(browse.allowed.filter((t) => !normal.allowed.includes(t)).sort()).toEqual([...added].sort());
    expect(normal.disallowed.filter((t) => !browse.disallowed.includes(t)).sort()).toEqual([...added].sort());
    expect(browse.disallowed.filter((t) => !normal.disallowed.includes(t))).toEqual([]);
    for (const rule of fenceRules("dosen")) expect(browse.disallowed).toContain(rule);
    expect(browse.disallowed).toContain("mcp__addon-x__kirim");
    for (const t of ORCA_WRITE_TOOLS) expect(browse.disallowed).toContain(`mcp__addon-orca-konektor__${t}`);
    for (const t of EGRESS_TOOLS) expect(browse.disallowed).toContain(t);
    expect(browse.disallowed).toContain("Bash");
    // Obrolan bersitus sensitif (S4) tetap menggerbang web walau ada izin jelajah.
    const chat = policy("normal", ["siakad"], { chatWebGated: true });
    for (const t of EGRESS_TOOLS) expect(chat.disallowed).toContain(t);
  });

  it("izin jelajah hanya berlaku di fase normal, hanya untuk stasiun yang disebut, dan tidak untuk id yang tidak ada", () => {
    const dry = policy("dry", ["siakad"]);
    for (const t of BROWSER_WRITE_TOOLS) expect(dry.disallowed).toContain(SIAKAD + t);
    for (const ids of [["berita"], ["tidak-ada"], []]) {
      const p = policy("normal", ids);
      for (const t of BROWSER_WRITE_TOOLS) expect(p.disallowed, ids.join()).toContain(SIAKAD + t);
      expect(p.allowed.filter((t) => t.includes("tidak-ada"))).toEqual([]);
    }
  });
});

describe("peta halaman: validasi alamat", () => {
  const siakad = () => spec.browser_profiles[0]!;
  const withPages = (pages: unknown[]) =>
    PersonaSpecSchema.safeParse({ ...spec, browser_profiles: [{ ...siakad(), pages }, spec.browser_profiles[1]] });

  it("menerima host stasiun, host cek sesi, dan subdomain allowed_domains", () => {
    for (const url of ["https://siakad.example.ac.id/nilai?kelas=A", "https://sso.example.ac.id/profil", "https://univ.ac.id/", "https://elearning.univ.ac.id/kelas/12"]) {
      expect(stationPageProblem(siakad(), url), url).toBeNull();
      expect(withPages([{ name: "Halaman", url }]).success, url).toBe(true);
    }
  });

  it("menolak host di luar stasiun, CDN aset, skema lain, dan alamat berisi sandi", () => {
    const bad: [string, RegExp][] = [
      ["https://evil.example.com/kumpul", /di luar situs stasiun/],
      ["https://siakad.example.ac.id.evil.com/", /di luar situs stasiun/],
      ["https://eviluniv.ac.id/", /di luar situs stasiun/],
      ["https://cdnjs.cloudflare.com/ajax/libs/x.js", /di luar situs stasiun/],
      ["https://siakad.example.ac.id:8443/nilai", /di luar situs stasiun/],
      ["javascript:alert(1)", /https/],
      ["file:///etc/passwd", /https/],
      ["https://budi:rahasia@siakad.example.ac.id/nilai", /kata sandi/],
    ];
    for (const [url, why] of bad) {
      expect(stationPageProblem(siakad(), url), url).toMatch(why);
      const parsed = withPages([{ name: "Halaman", url }]);
      expect(parsed.success, url).toBe(false);
    }
    expect(withPages([{ name: "", url: "https://siakad.example.ac.id/a" }]).success).toBe(false);
    expect(withPages([{ name: "A", url: "bukan alamat" }]).success).toBe(false);
    const twice = withPages([{ name: "A", url: "https://siakad.example.ac.id/a" }, { name: "B", url: "https://siakad.example.ac.id/a" }]);
    expect(twice.success).toBe(false);
    expect(JSON.stringify(twice.error?.issues)).toContain("sudah ada di daftar");
  });

  it("validateReferences menolak hal yang sama bila spec dirakit tanpa Zod, dan izin klik tanpa stasiun", () => {
    const bent = structuredClone(spec);
    bent.browser_profiles[0]!.pages.push({ name: "Titipan", url: "https://evil.example.com/x" });
    expect(() => validateReferences(bent)).toThrow(/stasiun siakad: halaman "Titipan".*di luar situs stasiun/);
    expect(() => writePersona(db, bent)).toThrow(/di luar situs stasiun/);
    const loose = structuredClone(spec);
    loose.jobs.find((j) => j.id === "rekap-nilai")!.requires_profiles = [];
    expect(() => validateReferences(loose)).toThrow(/izin klik menu butuh stasiun/);
  });

  it("peta halaman tidak melebarkan pagar domain browser", () => {
    const before = allowedHosts({ ...siakad(), pages: [] } as never);
    expect(allowedHosts(siakad())).toEqual(before);
  });

  it("CLAUDE.md persona memuat alamat langsung dan menyebut tool station_pages", () => {
    const text = fs.readFileSync(path.join(personaDir("dosen"), "CLAUDE.md"), "utf8");
    expect(text).toContain('Halaman langsung "Rekap nilai": https://siakad.example.ac.id/nilai/rekap');
    expect(text).toContain("mcp__claudia__station_pages");
  });

  it("wawancara: halaman keliru dibuang tanpa menggagalkan persona; izin klik tanpa stasiun dimatikan", () => {
    const obj = {
      browser_profiles: [{
        id: "toko", label: "Seller Center", login_url: "https://seller.example.co.id/login", sensitive: true,
        pages: [
          { name: "Pesanan", url: "https://seller.example.co.id/pesanan" },
          { name: "Pesanan", url: "https://seller.example.co.id/pesanan" },
          { name: "Luar", url: "https://lain.example.com/pesanan" },
          { name: "", url: "https://seller.example.co.id/kosong" },
          { url: "ngawur" },
        ],
      }],
      jobs: [
        { id: "a", title: "A", prompt: "p", requires_profiles: ["toko"], browse_clicks: true },
        { id: "b", title: "B", prompt: "p", requires_profiles: [], browse_clicks: true },
      ],
    } as never as Partial<PersonaSpec>;
    sanitizeStationHints(obj);
    expect(obj.browser_profiles![0]!.pages).toEqual([{ name: "Pesanan", url: "https://seller.example.co.id/pesanan" }]);
    expect(obj.jobs![0]!.browse_clicks).toBe(true);
    expect(obj.jobs![1]!.browse_clicks).toBeUndefined();
    expect(() => mergeWithPack({ ...obj, id: "toko", name: "Toko" }, getRolePack("umum"))).not.toThrow();
  });
});

describe("peta halaman: pemilik menempel alamat di layar Stasiun", () => {
  it("menambah, menamai otomatis, menolak alamat luar dengan alasan yang terbaca, dan menghapus", () => {
    const page = addStationPage(db, "dosen", "siakad", { url: " https://siakad.example.ac.id/kelas/daftar-mahasiswa.php?kelas=A " });
    expect(page).toEqual({ name: "Daftar mahasiswa", url: "https://siakad.example.ac.id/kelas/daftar-mahasiswa.php?kelas=A" });
    expect(addStationPage(db, "dosen", "siakad", { url: "https://elearning.univ.ac.id/", name: "E-learning" }).name).toBe("E-learning");
    expect(() => addStationPage(db, "dosen", "siakad", { url: "https://evil.example.com/x" })).toThrow(/di luar situs stasiun.*SIAKAD/);
    expect(() => addStationPage(db, "dosen", "siakad", { url: "https://elearning.univ.ac.id/" })).toThrow(/sudah ada/);
    expect(() => addStationPage(db, "dosen", "tidak-ada", { url: "https://siakad.example.ac.id/x" })).toThrow(/tidak ada di persona/);
    // Lewat writePersona: versi yang berlaku adalah yang di-commit.
    expect(loadPersona("dosen").browser_profiles[0]!.pages.map((p) => p.name)).toEqual(["Rekap nilai", "Daftar mahasiswa", "E-learning"]);
    expect(audits("station.page_add").at(-1)).toMatchObject({ actor: "owner", object: "dosen/siakad", name: "E-learning" });
    const forAgent = stationPagesFor(loadPersona("dosen"));
    expect(forAgent[0]).toMatchObject({ id: "siakad", server: "playwright-siakad", sensitive: true });
    expect(forAgent[0]!.pages).toHaveLength(3);

    removeStationPage(db, "dosen", "siakad", "https://elearning.univ.ac.id/");
    expect(() => removeStationPage(db, "dosen", "siakad", "https://elearning.univ.ac.id/")).toThrow(/tidak ada di daftar/);
    expect(loadPersona("dosen").browser_profiles[0]!.pages).toHaveLength(2);
  });

  it("alamat langsung dibuka dengan tool baca: tidak butuh izin dan tidak membuka tool tulis", () => {
    const p = computeToolPolicy({ persona: loadPersona("dosen"), phase: "normal" });
    expect(p.allowed).toContain(`${SIAKAD}browser_navigate`);
    expect(p.disallowed).toContain(`${SIAKAD}browser_click`);
  });
});

describe("jelajah sekali izin: alur run", () => {
  it("misi ber-browse_clicks meminta SATU izin di awal, tanpa memanggil Claude", async () => {
    const { parent, done, approval } = await askBrowse();
    expect(done.status).toBe("waiting_approval");
    expect(done.session_id).toBeNull();
    expect(listApprovals(db, "pending").filter((a) => a.run_id === parent.id)).toHaveLength(1);
    expect(approval.action).toBe("Izinkan Claudia mengklik menu di SIAKAD untuk misi ini");
    expect(JSON.parse(approval.browse_profiles!)).toEqual(["siakad"]);
    // Pratinjau menyebut misi, stasiun, apa yang terbuka dan terkunci, serta batasnya.
    for (const part of ["Misi: Rekap nilai kelas (Dosen)", "Stasiun: SIAKAD (siakad.example.ac.id)", "Dibuka: klik dan memilih dari daftar", "Tetap terkunci: mengetik, tombol keyboard, mengisi form", "tidak diulang otomatis", "setiap klik"]) {
      expect(approval.preview_json).toContain(part);
    }
    expect(approval.summary).toMatch(/satu klik tetap bisa memicu aksi.*bukan jaminan/);
    // Batas waktu menjawab sengaja pendek.
    const ttlMs = new Date(approval.expires_at).getTime() - Date.now();
    expect(config.runs.browseApprovalTtlHours).toBe(2);
    expect(ttlMs).toBeGreaterThan(1.9 * 3_600_000);
    expect(ttlMs).toBeLessThanOrEqual(2 * 3_600_000);
    expect(config.runs.browseApprovalTtlHours).toBeLessThan(config.runs.approvalTtlHours);
    decideApproval(db, approval.id, "rejected", "uji");
  });

  it("disetujui → satu run lanjutan fase normal dengan klik saja, pagar lain utuh, setiap klik dicatat", async () => {
    const { parent, approval } = await askBrowse();
    const { resumeRunId } = decideApproval(db, approval.id, "approved", "uji");
    expect(getRun(db, parent.id)!.status).toBe("succeeded");
    const child = getRun(db, resumeRunId!)!;
    expect(child).toMatchObject({ phase: "normal", status: "queued", parent_run_id: parent.id, job_id: "rekap-nilai", max_retries: 0, source: "approval", prompt: parent.prompt, resume_session_id: null });
    expect(browseGrant(child)).toEqual(["siakad"]);
    expect(isOneShot(child)).toBe(true);
    expect(isOneShot(parent)).toBe(false);

    const { claimed, done } = await step(async (i) => {
      for (const t of BROWSER_BROWSE_TOOLS) {
        expect(i.allowedTools).toContain(SIAKAD + t);
        expect(i.disallowedTools).not.toContain(SIAKAD + t);
      }
      for (const t of LOCKED) {
        expect(i.disallowedTools).toContain(SIAKAD + t);
        expect(i.allowedTools).not.toContain(SIAKAD + t);
      }
      expect(i.disallowedTools).toContain(`${SIAKAD}browser_run_code_unsafe`);
      for (const rule of fenceRules("dosen")) expect(i.disallowedTools).toContain(rule);
      for (const t of EGRESS_TOOLS) expect(i.disallowedTools).toContain(t);
      expect(i.disallowedTools).toContain("mcp__addon-x__kirim");
      // Pagar domain tetap: kedua browser dibatasi ke stasiunnya selama jelajah.
      const servers = JSON.parse(fs.readFileSync(i.mcpConfigPath!, "utf8")).mcpServers as Record<string, { args: string[] }>;
      for (const s of ["playwright-siakad", "playwright-berita"]) expect(servers[s]!.args).toContain("--allowed-origins");
      expect(servers["playwright-siakad"]!.args[servers["playwright-siakad"]!.args.indexOf("--allowed-origins") + 1]).toContain("siakad.example.ac.id");
      expect(i.appendSystemPrompt).toContain("mengizinkan KLIK di SIAKAD untuk run ini saja");
      expect(i.appendSystemPrompt).toContain("JANGAN mengklik apa pun yang menyimpan");
      expect(i.resumeSessionId ?? null).toBeNull();

      i.onEvent!(toolUse("t1", `${SIAKAD}browser_navigate`, { url: "https://siakad.example.ac.id/beranda" }) as never);
      i.onEvent!(toolResult("t1", "### Page\n- Page URL: https://siakad.example.ac.id/beranda\n- Page Title: Beranda") as never);
      i.onEvent!(toolUse("t2", `${SIAKAD}browser_click`, { element: "Menu Nilai", ref: "e12" }) as never);
      i.onEvent!(toolResult("t2", "### Page\n- Page URL: https://siakad.example.ac.id/nilai\n- Page Title: Nilai") as never);
      i.onEvent!(toolUse("t3", `${SIAKAD}browser_select_option`, { element: "Kelas", values: ["A"] }) as never);
      i.onEvent!(toolResult("t3", "ok") as never);
      // Percobaan menekan tombol ditolak Claude Code (tool tidak diizinkan); itu bukan klik dan tidak masuk jejak klik.
      i.onEvent!(toolUse("t5", `${SIAKAD}browser_press_key`, { key: "Enter" }) as never);
      i.onEvent!(toolResult("t5", "Tool tidak diizinkan", true) as never);
      // Klik di stasiun biasa bukan bagian dari izin ini dan tidak dicatat sebagai klik jelajah.
      i.onEvent!(toolUse("t4", `${BERITA}browser_click`, { element: "Berita" }) as never);
      i.onEvent!(toolResult("t4", "- Page URL: https://portal.example.id/berita") as never);
      return ok();
    });
    expect(claimed.id).toBe(child.id);
    expect(done.status).toBe("succeeded");
    expect(getApproval(db, approval.id)!.status).toBe("executed");
    const clicks = audits("browse.click").filter((c) => c.actor === `run:${child.id}`);
    expect(clicks).toHaveLength(2);
    expect(clicks[0]).toMatchObject({ object: "siakad", tool: "browser_click", from: "https://siakad.example.ac.id/beranda", to: "https://siakad.example.ac.id/nilai", error: false });
    expect(clicks[0]!.input).toContain("Menu Nilai");
    expect(clicks[1]).toMatchObject({ tool: "browser_select_option", from: "https://siakad.example.ac.id/nilai", to: null });
    // Izin terpakai: tidak ada run lain yang ikut terbuka.
    expect(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE parent_run_id = ?").get(parent.id)).toEqual({ n: 1 });
  });

  it("ditolak → run ditolak dan tidak ada run lanjutan", async () => {
    const { parent, approval } = await askBrowse();
    const out = decideApproval(db, approval.id, "rejected", "uji", "jangan dulu");
    expect(out.resumeRunId).toBeUndefined();
    expect(getRun(db, parent.id)!.status).toBe("rejected");
    expect(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE parent_run_id = ?").get(parent.id)).toEqual({ n: 0 });
    expect(claimNextRun(db, 9)).toBeUndefined();
  });

  it("tidak dijawab sampai batas waktu → kedaluwarsa, tidak ada run lanjutan", async () => {
    const { parent, approval } = await askBrowse();
    // Belum lewat dua jam: masih menunggu.
    expect(expireApprovals(db, new Date(Date.now() + 1.5 * 3_600_000))).toBe(0);
    expect(expireApprovals(db, new Date(Date.now() + 2.1 * 3_600_000))).toBe(1);
    expect(getApproval(db, approval.id)!.status).toBe("expired");
    expect(getRun(db, parent.id)!.status).toBe("expired");
    expect(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE parent_run_id = ?").get(parent.id)).toEqual({ n: 0 });
    expect(() => decideApproval(db, approval.id, "approved", "uji")).toThrow(/sudah diputuskan/);
  });

  it("izin yang sudah terlalu lama tidak dipakai: run lanjutan gagal tanpa memanggil Claude", async () => {
    const { approval } = await askBrowse();
    const { resumeRunId } = decideApproval(db, approval.id, "approved", "uji");
    db.prepare("UPDATE runs SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 3 * 3_600_000).toISOString(), resumeRunId!);
    const { done } = await step(never);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/lewat batas waktunya/);
  });

  it("run jelajah yang terputus atau kena kuota TIDAK diulang otomatis", async () => {
    for (const outcome of ["error", "rate_limited", "timeout"] as const) {
      const { approval } = await askBrowse();
      const { resumeRunId } = decideApproval(db, approval.id, "approved", "uji");
      const { done } = await step(async () => ok({ outcome, error: "putus", exitCode: 1 }));
      expect(done.id).toBe(resumeRunId);
      expect(done.status, outcome).toBe("failed");
      expect(done.error).toMatch(/tidak diulang otomatis/);
      expect(claimNextRun(db, 9), outcome).toBeUndefined();
    }
  });

  it("pemilik mencabut opsi sebelum run lanjutan jalan → klik tetap terkunci", async () => {
    const { approval } = await askBrowse();
    decideApproval(db, approval.id, "approved", "uji");
    setMissionBrowse(db, "dosen", "rekap-nilai", false);
    const { done } = await step(async (i) => {
      for (const t of BROWSER_WRITE_TOOLS) expect(i.disallowedTools).toContain(SIAKAD + t);
      expect(i.appendSystemPrompt).not.toContain("mengizinkan KLIK");
      return ok();
    });
    expect(done.status).toBe("succeeded");
    setMissionBrowse(db, "dosen", "rekap-nilai", true);
    expect(loadPersona("dosen").jobs.find((j) => j.id === "rekap-nilai")!.browse_clicks).toBe(true);
  });

  it("aksi yang mengirim data tetap lewat approval biasa: jelajah → minta izin aksi → fase approved", async () => {
    const { approval } = await askBrowse();
    const { resumeRunId } = decideApproval(db, approval.id, "approved", "uji");
    const first = await step(async (i) => {
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Simpan nilai kelas A", summary: "30 mahasiswa", ttlHours: 24 });
      return ok({ sessionId: "sess-lanjut" });
    });
    expect(first.done.id).toBe(resumeRunId);
    expect(first.done.status).toBe("waiting_approval");
    // Izin jelajah sudah terpakai; yang menunggu sekarang approval aksi biasa.
    expect(getApproval(db, approval.id)!.status).toBe("executed");
    const action = listApprovals(db, "pending").find((a) => a.run_id === resumeRunId)!;
    expect(action.browse_profiles).toBeNull();
    const next = decideApproval(db, action.id, "approved", "uji");
    const grand = getRun(db, next.resumeRunId!)!;
    expect(grand).toMatchObject({ phase: "approved", resume_session_id: "sess-lanjut", browse_profiles: null });
    expect(grand.prompt).toContain("DISETUJUI");
    const { done } = await step(async (i) => {
      for (const t of BROWSER_WRITE_TOOLS) expect(i.allowedTools).toContain(SIAKAD + t);
      return ok();
    });
    expect(done.status).toBe("succeeded");
    expect(getApproval(db, action.id)!.status).toBe("executed");
  });

  it("misi tanpa opsi, uji coba, dan misi approval:none tidak pernah meminta izin jelajah", async () => {
    const persona = loadPersona("dosen");
    const job = (id: string) => persona.jobs.find((j) => j.id === id)!;
    expect(browseStationsFor(persona, job("rekap-nilai")).map((s) => s.id)).toEqual(["siakad"]);
    expect(browseStationsFor(persona, job("baca-biasa"))).toEqual([]);
    expect(browseStationsFor(persona, job("longgar"))).toEqual([]);
    expect(browseStationsFor(persona, undefined)).toEqual([]);

    const before = listApprovals(db).length;
    enqueueRun(db, { personaId: "dosen", jobId: "baca-biasa", source: "manual", prompt: "baca", priority: 80 });
    const plain = await step(async (i) => {
      for (const t of BROWSER_WRITE_TOOLS) expect(i.disallowedTools).toContain(SIAKAD + t);
      expect(i.appendSystemPrompt).toContain("mcp__claudia__station_pages");
      return ok();
    });
    expect(plain.done.status).toBe("succeeded");

    enqueueRun(db, { personaId: "dosen", jobId: "rekap-nilai", source: "manual", phase: "dry", prompt: "[DRY-RUN] rekap", priority: 80, maxRetries: 0 });
    const dry = await step(async (i) => {
      for (const t of BROWSER_WRITE_TOOLS) expect(i.disallowedTools).toContain(SIAKAD + t);
      return ok();
    });
    expect(dry.done.status).toBe("succeeded");

    enqueueRun(db, { personaId: "dosen", jobId: "longgar", source: "manual", prompt: "buka menu", priority: 80 });
    const loose = await step(async (i) => {
      // Perilaku lama: pemilik sendiri yang melonggarkan misi ini.
      for (const t of BROWSER_WRITE_TOOLS) expect(i.allowedTools).toContain(SIAKAD + t);
      return ok();
    });
    expect(loose.done.status).toBe("succeeded");
    expect(listApprovals(db).length).toBe(before);
  });

  it("run biasa tidak bisa membawa izin jelajah untuk stasiun yang tidak diminta misinya", async () => {
    // Kolom browse_profiles hanya diisi dari keputusan approval; isi yang tidak cocok dengan misi diabaikan.
    enqueueRun(db, { personaId: "dosen", jobId: "baca-biasa", source: "manual", prompt: "baca", priority: 80, maxRetries: 0, browseProfiles: ["siakad"] });
    const { done } = await step(async (i) => {
      for (const t of BROWSER_WRITE_TOOLS) expect(i.disallowedTools).toContain(SIAKAD + t);
      return ok();
    });
    expect(done.status).toBe("succeeded");
  });
});

describe("jejak jelajah", () => {
  it("mencatat klik dan pilihan dengan alamat sebelum dan sesudah; tool lain dan stasiun lain tidak dicatat", () => {
    const clicks: BrowseClick[] = [];
    const watch = createBrowseWatch(["siakad"], (c) => clicks.push(c));
    watch(null);
    watch({ type: "system" });
    watch(toolUse("a", `${SIAKAD}browser_select_option`, { element: "Kelas", values: ["A"] }));
    watch(toolResult("a", "Galat: unsur tidak ditemukan", true));
    watch(toolUse("b", `${SIAKAD}browser_snapshot`, {}));
    watch(toolResult("b", "- Page URL: https://siakad.example.ac.id/kelas"));
    watch(toolUse("c", `${SIAKAD}browser_click`, { element: "Hapus" }));
    watch({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c", content: "- Page URL: https://siakad.example.ac.id/kelas/hapus?id=3" }] } });
    // Bukan bagian dari izin jelajah: tombol keyboard, stasiun lain, tool bukan browser.
    watch(toolUse("k", `${SIAKAD}browser_press_key`, { key: "a" }));
    watch(toolResult("k", "Tool tidak diizinkan", true));
    watch(toolUse("z", `${BERITA}browser_click`, { element: "Berita" }));
    watch(toolResult("z", "- Page URL: https://portal.example.id/berita"));
    watch(toolUse("y", "Read", { file_path: "x" }));
    expect(clicks).toEqual([
      { station: "siakad", tool: "browser_select_option", input: '{"element":"Kelas","values":["A"]}', from: null, to: null, error: true },
      { station: "siakad", tool: "browser_click", input: '{"element":"Hapus"}', from: "https://siakad.example.ac.id/kelas", to: "https://siakad.example.ac.id/kelas/hapus?id=3", error: false },
    ]);
  });
});

describe("opsi per misi dan penjelasan untuk pemilik", () => {
  it("menyalakan opsi butuh stasiun sensitif; stasiun bisa dipilih saat menyalakan", () => {
    expect(() => setMissionBrowse(db, "dosen", "tidak-ada", true)).toThrow(/Misi tidak ditemukan/);
    expect(() => setMissionBrowse(db, "dosen", "longgar", true)).toThrow(/sudah berjalan tanpa izin/);
    const free = spec.jobs.find((j) => j.requires_profiles.length === 0)!;
    expect(() => setMissionBrowse(db, "dosen", free.id, true)).toThrow(/Pilih dulu stasiun sensitif/);
    expect(() => setMissionBrowse(db, "dosen", free.id, true, "berita")).toThrow(/Pilih dulu stasiun sensitif/);
    expect(() => setMissionBrowse(db, "dosen", free.id, true, "tidak-ada")).toThrow(/tidak ada di persona/);
    // Percobaan yang gagal tidak mengubah persona.
    expect(loadPersona("dosen").jobs.find((j) => j.id === free.id)!.requires_profiles).toEqual([]);
    const on = setMissionBrowse(db, "dosen", free.id, true, "siakad");
    expect(on).toMatchObject({ browse_clicks: true, requires_profiles: ["siakad"] });
    expect(setMissionBrowse(db, "dosen", free.id, false).browse_clicks).toBeUndefined();
    expect(fs.readFileSync(path.join(personaDir("dosen"), "persona.yaml"), "utf8")).toContain("browse_clicks: true");
  });

  it("teks kartu izin dan penjelasan menyebut kedua pilihan dan batasnya dengan jujur", () => {
    const persona = loadPersona("dosen");
    const text = browseApprovalText(persona, persona.jobs.find((j) => j.id === "rekap-nilai")!, [persona.browser_profiles[0]!], 2);
    expect(text.action).toContain("mengklik menu di SIAKAD");
    expect(text.preview).toContain("paling lama 2 jam");
    expect(STATION_READING.options.map((o) => o.title)).toEqual(["Halaman yang sering dibuka", "Izinkan klik untuk membuka menu (tanpa mengisi form)"]);
    expect(STATION_READING.limit).toMatch(/satu klik tetap bisa memicu aksi.*bukan jaminan/);
    const all = JSON.stringify(STATION_READING);
    expect(all).not.toMatch(/semua data tetap di Mac/i);
    expect(all).not.toMatch(/tidak mungkin|dijamin aman|pasti aman/i);
  });

  it("doctor menunjuk stasiun sensitif yang belum punya jalan baca, lengkap dengan dua pilihannya", () => {
    const check = () => securityChecks(db).find((c) => c.id === "stasiun-baca")!;
    expect(check()).toMatchObject({ status: "ok" });
    expect(stationReadingRows().find((r) => r.stationId === "siakad")).toMatchObject({ personaName: "Dosen", pages: 2, browseMissions: ["Rekap nilai kelas"] });

    const bare = loadPersona("dosen");
    bare.browser_profiles[0]!.pages = [];
    for (const j of bare.jobs) delete j.browse_clicks;
    writePersona(db, bare);
    const warn = check();
    expect(warn.status).toBe("warn");
    expect(warn.detail).toContain("SIAKAD (Dosen)");
    expect(warn.fix).toContain("Halaman yang sering dibuka");
    expect(warn.fix).toContain("Izinkan klik untuk membuka menu (tanpa mengisi form)");
    expect(warn.fix).toContain("Jangan mematikan tanda sensitif");
    writePersona(db, spec);
    expect(check().status).toBe("ok");
  });
});
