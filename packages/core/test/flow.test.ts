import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll, vi } from "vitest";
import {
  initHome, updateConfig, loadConfig, getRolePack, mergeWithPack, writePersona, loadPersona, personaDir,
  enqueueRun, claimNextRun, executeRun, getRun, transition, requestApproval, decideApproval, listApprovals,
  expireApprovals, recoverInterrupted, Scheduler, kvSet, kvGet, PAUSE_KEY, runClaude, addKnowledge, searchKnowledge,
  startInterview, interviewTurn, generateFromInterview, getInterview, getApproval, markExecuting, Worker,
  events, stepThrottle, tx, type ClaudiaEvent,
  type ClaudeInvocation, type ClaudeResult, type DB, type Config,
} from "../src/index.js";

let db: DB;
let config: Config;

const okResult = (over: Partial<ClaudeResult> = {}): ClaudeResult => ({
  outcome: "success", sessionId: "sess-1", resultText: "selesai", tokensIn: 10, tokensOut: 5, costUsd: 0,
  exitCode: 0, durationMs: 5, ...over,
});

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.runs.retryDelaysSec = [0, 0];
  });
  const pack = getRolePack("dosen");
  const spec = mergeWithPack(
    {
      id: "dosen",
      name: "Dosen",
      browser_profiles: [{ id: "siakad", label: "SIAKAD", login_url: "https://siakad.example.ac.id/login", sensitive: true }],
    },
    pack,
  );
  spec.jobs.find((j) => j.id === "input-nilai")!.requires_profiles = ["siakad"];
  // C2: misi bawaan role pack mati sampai pemilik menyalakannya; di sini pemilik menyalakan rekap mingguan.
  spec.jobs.find((j) => j.id === "rekap-tugas-mingguan")!.enabled = true;
  writePersona(db, spec);
  // Pemilik sudah login ke SIAKAD (stasiun `unknown` menahan misi).
  db.prepare("UPDATE browser_profiles SET session_status = 'active' WHERE id = 'siakad'").run();
});

/** Ambil run berikutnya dan eksekusi dengan pemanggil Claude buatan. */
async function step(impl: (inv: ClaudeInvocation) => Promise<ClaudeResult>) {
  const run = claimNextRun(db, 2)!;
  expect(run).toBeTruthy();
  return { claimed: run, done: await executeRun({ db, config, runClaudeImpl: impl }, run) };
}

describe("persona", () => {
  it("menghasilkan file dari role pack dan menyinkronkan job", () => {
    const dir = personaDir("dosen");
    for (const f of ["persona.yaml", "CLAUDE.md", "rules/aturan.md", ".claude/settings.json", ".claude/agents/asisten-nilai.md", ".mcp.json"]) {
      expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
    }
    const claude = fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8");
    expect(claude).toContain("playwright-siakad");
    const settings = JSON.parse(fs.readFileSync(path.join(dir, ".claude/settings.json"), "utf8"));
    expect(settings.enabledPlugins["caveman@caveman"]).toBe(false);
    const jobs = db.prepare("SELECT id, cron FROM jobs WHERE persona_id = 'dosen'").all() as { id: string; cron: string }[];
    expect(jobs.find((j) => j.id === "rekap-tugas-mingguan")?.cron).toBe("0 7 * * 1");
    expect(loadPersona("dosen").agents.length).toBeGreaterThanOrEqual(2);
  });
  it("menolak referensi yang tidak konsisten", () => {
    expect(() =>
      mergeWithPack({ id: "x", name: "X", jobs: [{ id: "j", title: "J", prompt: "p", agent: "tidak-ada" } as never] }),
    ).toThrow(/agent "tidak-ada" tidak ada/);
  });
});

describe("runner nyata dengan claude palsu", () => {
  const inv = (mode: string, timeoutSec = 10): ClaudeInvocation => ({
    bin: process.env.FAKE_CLAUDE!, cwd: personaDir("dosen"), prompt: "uji", allowedTools: ["Read"], disallowedTools: [],
    timeoutSec, logPath: path.join(process.env.CLAUDIA_HOME!, "runs", `fake-${mode}.jsonl`), env: { FAKE_MODE: mode },
  });
  it("sukses: membaca session, token, dan hasil", async () => {
    const r = await runClaude(inv("success"));
    expect(r.outcome).toBe("success");
    expect(r.sessionId).toMatch(/^sess-/);
    expect(r.tokensIn).toBe(105);
    expect(r.resultText).toContain("OK: uji");
  });
  it("kuota habis terdeteksi", async () => expect((await runClaude(inv("ratelimit"))).outcome).toBe("rate_limited"));
  it("login habis terdeteksi", async () => expect((await runClaude(inv("auth"))).outcome).toBe("auth_required"));
  it("crash menjadi error", async () => expect((await runClaude(inv("crash"))).outcome).toBe("error"));
  it("timeout menghentikan proses", async () => {
    const t0 = Date.now();
    const r = await runClaude(inv("hang", 1));
    expect(r.outcome).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(8000);
  });
  it("binary tidak ada → spawn_failed, bukan exception", async () => {
    const r = await runClaude({ ...inv("success"), bin: "/tidak/ada/claude" });
    expect(r.outcome).toBe("spawn_failed");
  });
});

describe("alur approval end-to-end", () => {
  it("run → minta izin → disetujui → dilanjutkan di sesi yang sama → selesai", async () => {
    enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "manual", prompt: "input nilai kelas A" });
    const first = await step(async (i) => {
      // Saat berjalan, agent meminta approval lewat MCP.
      const runId = Number(i.env!.CLAUDIA_RUN_ID);
      await requestApproval(db, { runId, action: "Input nilai kelas A", summary: "30 mahasiswa", preview: "| NIM | Nilai |", ttlHours: 24 });
      // Pastikan tool tulis SIAKAD diblokir pada fase normal.
      expect(i.disallowedTools).toContain("mcp__playwright-siakad__browser_click");
      expect(fs.existsSync(i.mcpConfigPath!)).toBe(true);
      return okResult({ sessionId: "sess-nilai" });
    });
    expect(first.done.status).toBe("waiting_approval");
    expect(fs.existsSync(path.join(process.env.CLAUDIA_HOME!, "runs", `${first.claimed.id}.mcp.json`))).toBe(false);

    const [a] = listApprovals(db, "pending");
    const { resumeRunId } = decideApproval(db, a!.id, "approved", "uji", "pakai bobot baru");
    expect(getRun(db, first.claimed.id)!.status).toBe("succeeded");
    const resume = getRun(db, resumeRunId!)!;
    expect(resume.phase).toBe("approved");
    expect(resume.resume_session_id).toBe("sess-nilai");
    expect(resume.prompt).toContain("DISETUJUI");
    expect(resume.prompt).toContain("pakai bobot baru");

    const second = await step(async (i) => {
      expect(i.resumeSessionId).toBe("sess-nilai");
      expect(i.disallowedTools).not.toContain("mcp__playwright-siakad__browser_click");
      markExecuting(db, a!.id);
      return okResult({ sessionId: "sess-nilai" });
    });
    expect(second.done.status).toBe("succeeded");
    expect(getApproval(db, a!.id)!.status).toBe("executed");
  });

  it("ditolak → run ditolak, tidak ada run lanjutan", async () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "kirim email" });
    const r = await step(async (i) => {
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Kirim email", summary: "ke 30 mahasiswa", ttlHours: 24 });
      return okResult();
    });
    const a = listApprovals(db, "pending")[0]!;
    const out = decideApproval(db, a.id, "rejected", "uji");
    expect(out.resumeRunId).toBeUndefined();
    expect(getRun(db, r.claimed.id)!.status).toBe("rejected");
  });

  it("kedaluwarsa → run expired", async () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "publikasi" });
    const r = await step(async (i) => {
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Publikasi", summary: "-", ttlHours: 1 });
      return okResult();
    });
    expect(expireApprovals(db, new Date(Date.now() + 2 * 3_600_000))).toBe(1);
    expect(getRun(db, r.claimed.id)!.status).toBe("expired");
  });

  it("eksekusi approval terputus TIDAK diulang otomatis", async () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "submit" });
    await step(async (i) => {
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Submit", summary: "-", ttlHours: 24 });
      return okResult({ sessionId: "s-x" });
    });
    const a = listApprovals(db, "pending")[0]!;
    const { resumeRunId } = decideApproval(db, a.id, "approved", "uji");
    const r = await step(async () => {
      markExecuting(db, a.id);
      return okResult({ outcome: "error", error: "putus", exitCode: 1 });
    });
    expect(r.claimed.id).toBe(resumeRunId);
    expect(getRun(db, resumeRunId!)!.status).toBe("failed");
    expect(getApproval(db, a.id)!.status).toBe("uncertain");
  });
});

describe("event bus", () => {
  const record = () => {
    const seen: ClaudiaEvent[] = [];
    const off = events.on((e) => seen.push(e));
    return { seen, off };
  };

  it("urutan event alur approval: mulai → izin → menunggu → diputuskan → lanjut → selesai", async () => {
    const { seen, off } = record();
    try {
      enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "manual", prompt: "nilai B" });
      const first = await step(async (i) => {
        i.onEvent?.({ type: "assistant", message: { content: [{ type: "text", text: "Membuka SIAKAD" }] } });
        await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Input nilai B", summary: "-", ttlHours: 24 });
        return okResult({ sessionId: "sess-ev" });
      });
      const a = listApprovals(db, "pending")[0]!;
      const { resumeRunId } = decideApproval(db, a.id, "approved", "uji");
      await step(async () => {
        markExecuting(db, a.id);
        return okResult({ sessionId: "sess-ev" });
      });
      const id = first.claimed.id;
      expect(seen.map((e) => e.type)).toEqual([
        "run.started", "run.step", "approval.created", "run.finished",
        "approval.decided", "run.finished", "run.started", "run.finished",
      ]);
      expect(seen[0]!.data).toEqual({ id, personaId: "dosen", jobId: "input-nilai", stationIds: ["siakad"], source: "manual", phase: "normal", title: "nilai B" });
      expect(seen[1]!.data).toEqual({ id, kind: "teks", text: "Membuka SIAKAD" });
      expect(seen[3]!.data).toEqual({ id, status: "waiting_approval", personaId: "dosen" });
      expect(seen[4]!.data).toEqual({ id: a.id, status: "approved" });
      expect(seen[5]!.data).toEqual({ id, status: "succeeded", personaId: "dosen" });
      expect(seen[6]!.data).toMatchObject({ id: resumeRunId, phase: "approved", title: "Lanjutan setelah izin: Input nilai B" });
      expect(seen[7]!.data).toEqual({ id: resumeRunId, status: "succeeded", personaId: "dosen" });
    } finally {
      off();
    }
  });

  it("event tidak dikirim bila transaksi dibatalkan", () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "rollback" });
    const { seen, off } = record();
    try {
      expect(() =>
        tx(db, () => {
          transition(db, run.id, "canceled");
          throw new Error("batal");
        }),
      ).toThrow("batal");
      expect(seen).toEqual([]);
      expect(getRun(db, run.id)!.status).toBe("queued");
      transition(db, run.id, "canceled");
      expect(seen.map((e) => e.type)).toEqual(["run.finished"]);
    } finally {
      off();
    }
  });

  it("kedaluwarsa, jeda/lanjut worker, dan listener yang error tidak mengganggu core", async () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "ev-exp" });
    await step(async (i) => {
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "X", summary: "-", ttlHours: 1 });
      return okResult();
    });
    const bad = events.on(() => {
      throw new Error("listener rusak");
    });
    const { seen, off } = record();
    try {
      expect(expireApprovals(db, new Date(Date.now() + 2 * 3_600_000))).toBe(1);
      const w = new Worker({ db, config: () => config });
      w.pause("uji");
      w.resume();
      expect(seen.map((e) => e.type)).toEqual(["approval.decided", "run.finished", "worker.paused", "worker.resumed"]);
      expect(seen[0]!.data).toMatchObject({ status: "expired" });
      expect(seen[1]!.data).toMatchObject({ status: "expired" });
    } finally {
      off();
      bad();
    }
  });

  it("run.step dibatasi 1/detik/run", async () => {
    vi.useFakeTimers();
    const { seen, off } = record();
    try {
      const t = stepThrottle(999);
      t.push({ kind: "teks", text: "1" });
      t.push({ kind: "teks", text: "2" });
      t.push({ kind: "teks", text: "3" });
      expect(seen.map((e) => (e.data as { text: string }).text)).toEqual(["1"]);
      vi.advanceTimersByTime(1000);
      expect(seen.map((e) => (e.data as { text: string }).text)).toEqual(["1", "3"]);
      t.push({ kind: "teks", text: "4" });
      t.stop();
      vi.advanceTimersByTime(2000);
      expect(seen).toHaveLength(2);
    } finally {
      off();
      vi.useRealTimers();
    }
  });
});

describe("pemulihan & retry", () => {
  it("error sementara diulang lalu gagal permanen setelah jatah habis", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "x", maxRetries: 1 });
    const fail = async () => okResult({ outcome: "error", error: "boom", exitCode: 1 });
    await step(fail);
    expect(getRun(db, run.id)!.status).toBe("queued");
    await step(fail);
    const final = getRun(db, run.id)!;
    expect(final.status).toBe("failed");
    expect(final.attempt).toBe(2);
  });

  it("kuota habis → ditunda tanpa menghabiskan jatah retry", async () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "y" });
    await step(async () => okResult({ outcome: "rate_limited", error: "limit" }));
    const r = getRun(db, run.id)!;
    expect(r.status).toBe("queued");
    expect(r.attempt).toBe(0);
    expect(new Date(r.not_before).getTime()).toBeGreaterThan(Date.now() + 60_000);
    transition(db, run.id, "canceled");
  });

  it("login Claude habis → worker dijeda", async () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "z" });
    await step(async () => okResult({ outcome: "auth_required", error: "login" }));
    expect(kvGet(db, PAUSE_KEY)).toMatch(/Login Claude/);
    const w = new Worker({ db, config: () => config });
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "tidak jalan" });
    expect(w.pump()).toBe(0);
    w.resume();
    expect(kvGet(db, PAUSE_KEY)).toBe("");
    db.prepare("UPDATE runs SET status = 'canceled' WHERE status = 'queued'").run();
  });

  it("run 'running' saat daemon mati dipulihkan", () => {
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "w" });
    claimNextRun(db, 4);
    db.prepare("UPDATE runs SET pid = 999999 WHERE id = ?").run(run.id);
    expect(recoverInterrupted({ db, config })).toBe(1);
    expect(getRun(db, run.id)!.status).toBe("queued");
    transition(db, run.id, "canceled");
  });

  it("profil login kedaluwarsa → run terblokir, bukan gagal", async () => {
    db.prepare("UPDATE browser_profiles SET session_status = 'expired' WHERE id = 'siakad'").run();
    const run = enqueueRun(db, { personaId: "dosen", jobId: "input-nilai", source: "manual", prompt: "n" });
    await step(async () => {
      throw new Error("tidak boleh dipanggil");
    });
    expect(getRun(db, run.id)!.status).toBe("blocked");
    db.prepare("UPDATE browser_profiles SET session_status = 'active' WHERE id = 'siakad'").run();
    transition(db, run.id, "canceled");
  });

  it("batas paralel dipatuhi", () => {
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "a" });
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "b" });
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "c" });
    expect(claimNextRun(db, 2)).toBeTruthy();
    expect(claimNextRun(db, 2)).toBeTruthy();
    expect(claimNextRun(db, 2)).toBeUndefined();
    db.prepare("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','running')").run();
  });
});

describe("scheduler", () => {
  it("catch-up: jadwal yang terlewat saat Mac mati diantre sekali", () => {
    const s = new Scheduler({ db, config: () => loadConfig() });
    const mon0800 = new Date("2026-12-07T08:00:00+07:00");
    kvSet(db, "scheduler.last_tick", new Date("2026-12-06T22:00:00+07:00").toISOString());
    db.prepare("UPDATE jobs SET last_scheduled_at = NULL").run();
    expect(s.tick(mon0800)).toBe(1);
    const run = db.prepare("SELECT * FROM runs WHERE job_id = 'rekap-tugas-mingguan' ORDER BY id DESC").get() as { source: string };
    expect(run.source).toBe("catchup");
    expect(s.tick(new Date(mon0800.getTime() + 20_000))).toBe(0); // tidak dobel
  });
});

describe("knowledge", () => {
  it("menyimpan dan mencari dokumen", () => {
    addKnowledge(db, "dosen", "rubrik-esai.md", Buffer.from("# Rubrik esai\nArgumentasi 40%, struktur 30%, bahasa 30%"), "rubrik tugas esai");
    addKnowledge(db, "shared", "kontak.txt", Buffer.from("Kantor prodi: lantai 3"));
    const r = searchKnowledge(db, "dosen", "rubrik argumentasi");
    expect(r[0]?.title).toBe("rubrik-esai.md");
    expect(searchKnowledge(db, "dosen", "prodi lantai")[0]?.title).toBe("kontak.txt");
    expect(searchKnowledge(db, "dosen", "\" OR 1=1 --")).toEqual([]);
    expect(() => addKnowledge(db, "dosen", "../../evil", Buffer.from("x"))).not.toThrow();
    expect(fs.existsSync(path.join(personaDir("dosen"), "knowledge", "evil"))).toBe(true);
  });
});

describe("interview → persona", () => {
  it("claude palsu menamatkan semua babak lalu menghasilkan persona tanpa pembungkus", async () => {
    const iv = startInterview(db, { personaId: "latihan", personaName: "Dosen Latihan", rolePack: "dosen" });
    const stages = getRolePack("dosen").stages;
    for (const stage of stages) {
      const question = await interviewTurn({ db, config }, iv.id, "Mari lanjutkan.");
      expect(question.stage).toBe(stage.n);
      expect(question.reply).toContain("?");
      const answer = await interviewTurn({ db, config }, iv.id, "Saya menyiapkan bahan kelas setiap Senin.");
      expect(answer.stage).toBe(stage.n + 1);
      expect(answer.finished).toBe(stage === stages.at(-1));
      expect(answer.reply).not.toContain("BABAK_SELESAI");
    }
    expect(Object.keys(JSON.parse(getInterview(db, iv.id)!.summaries_json))).toHaveLength(stages.length);
    const generated = await generateFromInterview({ db, config }, iv.id);
    expect(getInterview(db, iv.id)!.status).toBe("done");
    expect(loadPersona("latihan").name).toBe("Dosen Latihan");
    expect(generated.spec.jobs.some((j) => j.id === "ringkasan-latihan")).toBe(true);
    expect(generated.dryRunIds.length).toBeGreaterThan(0);
    for (const id of generated.dryRunIds) expect(getRun(db, id)!.phase).toBe("dry");
    db.prepare("UPDATE runs SET status = 'canceled' WHERE persona_id = 'latihan'").run();
  });
  it("babak bergerak dengan penanda, lalu ekstraksi menghasilkan persona valid", async () => {
    const iv = startInterview(db, { personaId: "toko", personaName: "Toko Kopi", rolePack: "bisnis" });
    const t1 = await interviewTurn({ db, config, runClaudeImpl: async () => okResult({ resultText: "Halo! Ceritakan usahamu." }) }, iv.id, "mulai");
    expect(t1.stage).toBe(1);
    const t2 = await interviewTurn(
      { db, config, runClaudeImpl: async () => okResult({ resultText: "Sekarang ceritakan harimu.\n[[SLOT:siapa_dilayani=terisi|pekerja kantor sekitar]]\n[[SLOT:konteks_usaha=terisi|kedai kopi, 2 karyawan]]\n<ringkasan>Kedai kopi, 2 karyawan</ringkasan>\n[[BABAK_SELESAI:1]]" }) },
      iv.id,
      "Kedai kopi kecil",
    );
    expect(t2.stage).toBe(2);
    expect(t2.reply).not.toContain("BABAK_SELESAI");

    const contract = (approval_points: string[] = []) => ({
      sources: ["ekspor pesanan di knowledge/pesanan.csv"], steps: ["Buka daftar pesanan", "Rangkum"], output: "Tabel ringkas",
      recipient: "pemilik", approval_points, on_failure: "Laporkan ke pemilik",
    });
    const json = {
      name: "Toko Kopi",
      summary: "Kedai kopi kecil",
      browser_profiles: [{ id: "seller", label: "Seller center", login_url: "https://seller.example.com/login" }],
      jobs: [
        { id: "rekap-harian", title: "Rekap harian", trigger: "schedule", schedule: "setiap hari 21:00", agent: "rekap-penjualan", prompt: "rekap", requires_profiles: ["seller"], contract: contract() },
        { id: "balas", title: "Balas pelanggan", trigger: "manual", agent: "layanan-pelanggan", prompt: "balas", approval: "required", contract: contract(["kirim balasan"]) },
        { id: "pesanan-masuk", title: "Pesanan masuk", trigger: "event", event: { source: "webhook", max_per_hour: 20 }, prompt: "Rangkum pesanan masuk", approval: "required", contract: contract() },
      ],
    };
    let calls = 0;
    const g = await generateFromInterview(
      {
        db, config,
        runClaudeImpl: async () => {
          calls++;
          // percobaan pertama sengaja rusak untuk menguji umpan balik validasi
          return okResult({ resultText: calls === 1 ? "{ bukan json" : "```json\n" + JSON.stringify(json) + "\n```" });
        },
      },
      iv.id,
      { enableJobs: ["rekap-harian"] },
    );
    expect(calls).toBe(2);
    expect(g.spec.id).toBe("toko");
    expect(g.spec.jobs.find((j) => j.id === "balas")!.enabled).toBe(false);
    expect(g.spec.jobs.find((j) => j.id === "pesanan-masuk")!.event).toEqual({ source: "webhook", max_per_hour: 20 });
    expect(db.prepare("SELECT * FROM hooks WHERE persona_id = 'toko'").all()).toEqual([]);
    expect(g.spec.agents.map((a) => a.id)).toContain("layanan-pelanggan");
    expect(g.dryRunIds.length).toBe(1);
    expect(getRun(db, g.dryRunIds[0]!)!.phase).toBe("dry");
    expect(fs.existsSync(path.join(personaDir("toko"), ".git"))).toBe(true);
  });
});

describe("worker sungguhan dengan proses claude palsu", () => {
  it("menjalankan run lewat proses, menyimpan log", async () => {
    db.prepare("UPDATE runs SET status = 'canceled' WHERE status IN ('queued','running')").run();
    const run = enqueueRun(db, { personaId: "dosen", source: "web", prompt: "halo dari worker" });
    const w = new Worker({ db, config: () => loadConfig(), tickMs: 50 });
    w.start();
    for (let i = 0; i < 100 && getRun(db, run.id)!.status !== "succeeded"; i++) await new Promise((r) => setTimeout(r, 100));
    await w.stop(1000);
    const done = getRun(db, run.id)!;
    expect(done.status).toBe("succeeded");
    expect(done.result_text).toContain("OK: halo dari worker");
    expect(fs.existsSync(done.log_path!)).toBe(true);
  });
});
