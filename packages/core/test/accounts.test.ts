import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, personaDir, paths,
  enqueueRun, claimNextRun, executeRun, getRun, requestApproval, decideApproval, listApprovals, getApproval, markExecuting,
  kvGet, kvSet, PAUSE_KEY, runClaude, registerChannel, unregisterChannel,
  prepareAccountDir, registerAccount, listAccounts, getAccount, setActiveAccount, setAccountCooldown, setAccountPaused,
  setAccountOrder, findAccount, addAccount, reloginAccount, removeAccount, pickAccount, maskEmail, readOauthIdentity,
  ACTIVE_ACCOUNT_KEY,
  type ClaudeAccount, type ClaudeInvocation, type ClaudeResult, type DB, type Config,
} from "../src/index.js";

let db: DB;
let config: Config;
const sent: string[] = [];
const dumpFile = path.join(process.env.CLAUDIA_HOME!, "env-dump.jsonl");

const okResult = (over: Partial<ClaudeResult> = {}): ClaudeResult => ({
  outcome: "success", sessionId: "sess-1", resultText: "selesai", tokensIn: 1, tokensOut: 1, costUsd: 0,
  exitCode: 0, durationMs: 1, ...over,
});

function setAuto(on: boolean) {
  config = updateConfig((c) => {
    c.accounts.autoSwitch = on;
  });
}

function mkAccount(label: string, mode?: string): ClaudeAccount {
  const id = crypto.randomUUID();
  const home = prepareAccountDir(id);
  if (mode) fs.writeFileSync(path.join(home, "fake-mode"), mode);
  return registerAccount(db, { id, label, home, identity: { email: `${label.toLowerCase()}@contoh.id`, orgUuid: "org-1" } });
}

function readDump(): { keys: string[]; configDir: string | null }[] {
  if (!fs.existsSync(dumpFile)) return [];
  return fs.readFileSync(dumpFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** Ambil run berikutnya lalu eksekusi (Claude palsu sebagai proses bila impl kosong). */
async function step(impl?: (inv: ClaudeInvocation) => Promise<ClaudeResult>) {
  const run = claimNextRun(db, 4, new Date(), { autoSwitch: config.accounts.autoSwitch });
  expect(run).toBeTruthy();
  return { claimed: run!, done: await executeRun({ db, config, runClaudeImpl: impl }, run!) };
}

beforeAll(() => {
  ({ db } = initHome());
  config = updateConfig((c) => {
    c.claudeBin = process.env.FAKE_CLAUDE!;
    c.runs.retryDelaysSec = [0, 0];
  });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  registerChannel({
    name: "uji",
    notifyOwner: async (t) => void sent.push(t),
    reply: async (_s, t) => void sent.push(t),
    approval: async () => {},
  });
});

beforeEach(() => {
  setAuto(false);
  sent.length = 0;
  fs.rmSync(dumpFile, { force: true });
  delete process.env.FAKE_ENV_DUMP;
});

afterEach(() => {
  db.prepare("UPDATE runs SET status = 'canceled' WHERE status NOT IN ('succeeded','failed','rejected','expired','canceled')").run();
  db.prepare("DELETE FROM claude_accounts").run();
  kvSet(db, ACTIVE_ACCOUNT_KEY, "");
  kvSet(db, PAUSE_KEY, "");
});

describe("tanpa akun terkelola (kompatibel mundur)", () => {
  it("run memakai akun sistem: tanpa CLAUDE_CONFIG_DIR, env auth dibuang", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      FAKE_ENV_DUMP: dumpFile,
      ANTHROPIC_API_KEY: "sk-uji",
      CLAUDE_CODE_OAUTH_TOKEN: "tok-uji",
      CLAUDE_CONFIG_DIR: "/tmp/warisan",
    });
    try {
      const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "sistem" });
      const { claimed, done } = await step();
      expect(claimed.id).toBe(run.id);
      expect(claimed.account_id).toBeNull();
      expect(done.status).toBe("succeeded");
      const [d] = readDump();
      expect(d!.configDir).toBeNull();
      expect(d!.keys).not.toContain("ANTHROPIC_API_KEY");
      expect(d!.keys).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
      expect(d!.keys).not.toContain("CLAUDE_CONFIG_DIR");
      expect(d!.keys).toContain("CLAUDIA_RUN_ID");
    } finally {
      for (const k of ["FAKE_ENV_DUMP", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"]) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});

describe("E1 — akun & spawn bersih", () => {
  it("(a) env anak tanpa variabel auth dan CLAUDE_CONFIG_DIR = home akun", async () => {
    const a = mkAccount("Utama");
    expect(fs.statSync(path.dirname(a.home)).mode & 0o777).toBe(0o700);
    expect(fs.statSync(a.home).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(path.dirname(a.home), "profile.json")).mode & 0o777).toBe(0o600);
    Object.assign(process.env, {
      FAKE_ENV_DUMP: dumpFile,
      ANTHROPIC_API_KEY: "sk-uji",
      CLAUDE_CODE_OAUTH_TOKEN: "tok-uji",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
      ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer x",
    });
    try {
      enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "akun" });
      const { claimed, done } = await step();
      expect(claimed.account_id).toBe(a.id);
      expect(done.status).toBe("succeeded");
      const [d] = readDump();
      expect(d!.configDir).toBe(a.home);
      for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"]) {
        expect(d!.keys).not.toContain(k);
      }
      expect(getAccount(db, a.id)!.last_ok_at).toBeTruthy();
    } finally {
      for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"]) delete process.env[k];
    }
  });

  it("maksimal 1 run berjalan per akun", () => {
    mkAccount("A");
    mkAccount("B");
    for (const p of ["1", "2", "3"]) enqueueRun(db, { personaId: "dosen", source: "manual", prompt: p });
    // pindah otomatis mati: hanya akun aktif yang dipakai
    const r1 = claimNextRun(db, 4, new Date(), { autoSwitch: false });
    expect(r1).toBeTruthy();
    expect(claimNextRun(db, 4, new Date(), { autoSwitch: false })).toBeUndefined();
    // pindah otomatis menyala: akun berikutnya ikut dipakai, tetap 1 run per akun
    const r2 = claimNextRun(db, 4, new Date(), { autoSwitch: true });
    expect(r2).toBeTruthy();
    expect(new Set([r1!.account_id, r2!.account_id]).size).toBe(2);
    expect(claimNextRun(db, 4, new Date(), { autoSwitch: true })).toBeUndefined();
  });

  it("pickAccount: akun aktif bila layak, lalu berputar menurut urutan; jeda/keluar/cooldown dilewati", () => {
    const a = mkAccount("A");
    const b = mkAccount("B");
    const c = mkAccount("C");
    const now = new Date();
    expect(pickAccount(db, now)!.id).toBe(a.id);
    setActiveAccount(db, b.id);
    expect(pickAccount(db, now)!.id).toBe(b.id);
    setAccountPaused(db, b.id, true);
    expect(pickAccount(db, now)!.id).toBe(c.id);
    expect(pickAccount(db, now, { rotate: false })).toBeNull();
    setAccountCooldown(db, c.id, new Date(now.getTime() + 60_000));
    expect(pickAccount(db, now)!.id).toBe(a.id);
    expect(pickAccount(db, now, { exclude: [a.id] })).toBeNull();
    setAccountOrder(db, [c.id, a.id, b.id]);
    expect(listAccounts(db).map((x) => x.label)).toEqual(["C", "A", "B"]);
    expect(() => setAccountOrder(db, [c.id, a.id])).toThrow(/semua akun/);
    expect(findAccount(db, "c").id).toBe(c.id);
    expect(() => findAccount(db, "tidak-ada")).toThrow(/tidak ditemukan/);
  });

  it("(e) run lanjutan (--resume) tetap memakai akun run asal; bila akun itu cooldown, run menunggu", async () => {
    setAuto(true);
    const a = mkAccount("A");
    const b = mkAccount("B");
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "kirim" });
    const first = await step(async (i) => {
      expect(i.configDir).toBe(a.home);
      await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Kirim", summary: "-", ttlHours: 24 });
      return okResult({ sessionId: "sess-asal" });
    });
    expect(first.claimed.account_id).toBe(a.id);
    setActiveAccount(db, b.id);
    const ap = listApprovals(db, "pending")[0]!;
    const { resumeRunId } = decideApproval(db, ap.id, "approved", "uji");

    // akun asal cooldown → run lanjutan menunggu (tidak pindah ke B), not_before = akhir cooldown
    const until = new Date(Date.now() + 3_600_000);
    setAccountCooldown(db, a.id, until);
    expect(claimNextRun(db, 4, new Date(), { autoSwitch: true })).toBeUndefined();
    expect(getRun(db, resumeRunId!)!.not_before).toBe(until.toISOString());

    db.prepare("UPDATE claude_accounts SET cooldown_until = NULL").run();
    db.prepare("UPDATE runs SET not_before = ? WHERE id = ?").run(new Date().toISOString(), resumeRunId!);
    const second = await step(async (i) => {
      expect(i.resumeSessionId).toBe("sess-asal");
      expect(i.configDir).toBe(a.home);
      return okResult({ sessionId: "sess-asal" });
    });
    expect(second.claimed.id).toBe(resumeRunId);
    expect(second.claimed.account_id).toBe(a.id);

    // chat: resume tanpa parent_run_id terikat lewat session_id
    enqueueRun(db, { personaId: "dosen", source: "chat", prompt: "lanjut", resumeSessionId: "sess-asal" });
    const chat = claimNextRun(db, 4, new Date(), { autoSwitch: true })!;
    expect(chat.account_id).toBe(a.id);
  });
});

describe("E2 — deteksi limit bertipe", () => {
  const inv = (mode: string, configDir?: string): ClaudeInvocation => ({
    bin: process.env.FAKE_CLAUDE!, cwd: personaDir("dosen"), prompt: "uji", allowedTools: [], disallowedTools: [],
    timeoutSec: 10, logPath: path.join(paths().runs, `fake-${mode}.jsonl`), env: { FAKE_MODE: mode, FAKE_RESETS_AT: "4102444800" },
    configDir,
  });
  it("rate_limit_event rejected, assistant rate_limit, result 429 → rate_limited (+resetsAt)", async () => {
    const ev = await runClaude(inv("ratelimit_event"));
    expect(ev.outcome).toBe("rate_limited");
    expect(ev.resetsAt).toBe(4102444800_000);
    const as = await runClaude(inv("assistant_ratelimit"));
    expect(as.outcome).toBe("rate_limited");
    expect(as.resetsAt).toBe(4102444800_000);
    const r429 = await runClaude(inv("result429"));
    expect(r429.outcome).toBe("rate_limited");
    expect(r429.resetsAt).toBeUndefined();
  });
  it("overloaded/529 bukan kuota; overage bukan limit; authentication_failed → auth_required", async () => {
    expect((await runClaude(inv("overloaded"))).outcome).toBe("error");
    expect((await runClaude(inv("overage"))).outcome).toBe("success");
    expect((await runClaude(inv("auth_failed"))).outcome).toBe("auth_required");
  });
  it("overloaded di akun → retry biasa, akun tidak cooldown", async () => {
    const a = mkAccount("A", "overloaded");
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "o" });
    await step();
    const r = getRun(db, run.id)!;
    expect(r.status).toBe("queued");
    expect(r.attempt).toBe(1);
    expect(getAccount(db, a.id)!.cooldown_until).toBeNull();
  });
});

describe("E2 — pindah akun", () => {
  it("(b) limit di akun A → cooldown A sampai resetsAt, run diantre ulang dan berjalan di B", async () => {
    setAuto(true);
    const a = mkAccount("A", "ratelimit_event");
    const b = mkAccount("B");
    process.env.FAKE_RESETS_AT = "4102444800";
    try {
      const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "pindah" });
      const first = await step();
      expect(first.claimed.account_id).toBe(a.id);
      const r = getRun(db, run.id)!;
      expect(r.status).toBe("queued");
      expect(r.attempt).toBe(0);
      expect(new Date(r.not_before).getTime()).toBeLessThanOrEqual(Date.now());
      expect(getAccount(db, a.id)!.cooldown_until).toBe(new Date(4102444800_000).toISOString());
      expect(kvGet(db, ACTIVE_ACCOUNT_KEY)).toBe(b.id);
      expect(sent.some((t) => t.includes("Energi akun A habis, Claudia pindah ke akun B"))).toBe(true);
      expect(sent.join("\n")).not.toContain("@contoh.id");
      const second = await step();
      expect(second.claimed.id).toBe(run.id);
      expect(second.claimed.account_id).toBe(b.id);
      expect(second.done.status).toBe("succeeded");
    } finally {
      delete process.env.FAKE_RESETS_AT;
    }
  });

  it("(c) semua akun limit → ditunda sampai reset paling awal, jatah retry utuh", async () => {
    setAuto(true);
    const a = mkAccount("A");
    const b = mkAccount("B");
    const tB = new Date(Date.now() + 2 * 3_600_000);
    const tA = Date.now() + 4 * 3_600_000;
    setAccountCooldown(db, b.id, tB);
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "habis" });
    const { claimed } = await step(async () => okResult({ outcome: "rate_limited", error: "limit", resetsAt: tA }));
    expect(claimed.account_id).toBe(a.id);
    const r = getRun(db, run.id)!;
    expect(r.status).toBe("queued");
    expect(r.attempt).toBe(0);
    expect(r.not_before).toBe(tB.toISOString());
    expect(getAccount(db, a.id)!.cooldown_until).toBe(new Date(tA).toISOString());
    // D2: tidak ada akun pengganti → satu kabar "energi habis" dengan perkiraan pulih
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Energi Claudia habis");
  });

  it("pindah otomatis mati → tidak pindah, ditunda sampai akun aktif pulih (fallback 5 jam)", async () => {
    const a = mkAccount("A");
    mkAccount("B");
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "mati" });
    await step(async () => okResult({ outcome: "rate_limited", error: "limit" }));
    const r = getRun(db, run.id)!;
    const cd = new Date(getAccount(db, a.id)!.cooldown_until!).getTime();
    expect(cd).toBeGreaterThan(Date.now() + 4.9 * 3_600_000);
    expect(r.not_before).toBe(new Date(cd).toISOString());
    expect(kvGet(db, ACTIVE_ACCOUNT_KEY)).toBe("");
    expect(claimNextRun(db, 4, new Date(Date.now() + 60_000), { autoSwitch: false })).toBeUndefined();
  });

  it("(d) fase approved yang kena limit atau login habis TIDAK diulang, di akun mana pun", async () => {
    setAuto(true);
    const a = mkAccount("A");
    mkAccount("B");
    for (const outcome of ["rate_limited", "auth_required"] as const) {
      db.prepare("UPDATE claude_accounts SET cooldown_until = NULL, signed_out_at = NULL").run();
      kvSet(db, ACTIVE_ACCOUNT_KEY, "");
      enqueueRun(db, { personaId: "dosen", source: "manual", prompt: `kirim-${outcome}` });
      await step(async (i) => {
        await requestApproval(db, { runId: Number(i.env!.CLAUDIA_RUN_ID), action: "Kirim", summary: outcome, ttlHours: 24 });
        return okResult({ sessionId: `s-${outcome}` });
      });
      const ap = listApprovals(db, "pending")[0]!;
      const { resumeRunId } = decideApproval(db, ap.id, "approved", "uji");
      // akun asal (A) dipakai lagi
      db.prepare("UPDATE claude_accounts SET cooldown_until = NULL, signed_out_at = NULL").run();
      const r = await step(async () => {
        markExecuting(db, ap.id);
        return okResult({ outcome, error: outcome });
      });
      expect(r.claimed.id).toBe(resumeRunId);
      expect(r.claimed.account_id).toBe(a.id);
      expect(getRun(db, resumeRunId!)!.status).toBe("failed");
      expect(getApproval(db, ap.id)!.status).toBe("uncertain");
      const requeued = db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status = 'queued'").get() as { n: number };
      expect(requeued.n).toBe(0);
    }
  });

  it("login akun habis → akun keluar, run pindah; bila tak ada akun lain, otomasi dijeda dengan perintah login", async () => {
    setAuto(true);
    const a = mkAccount("A", "auth_failed");
    const b = mkAccount("B", "auth_failed");
    const run = enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "login" });
    await step();
    expect(getAccount(db, a.id)!.signed_out_at).toBeTruthy();
    expect(getRun(db, run.id)!.status).toBe("queued");
    expect(kvGet(db, PAUSE_KEY)).toBe("");
    expect(kvGet(db, ACTIVE_ACCOUNT_KEY)).toBe(b.id);
    const second = await step();
    expect(second.claimed.account_id).toBe(b.id);
    expect(getRun(db, run.id)!.status).toBe("failed");
    expect(kvGet(db, PAUSE_KEY)).toContain("claudia akun login B");
    expect(sent.join("\n")).not.toContain("@contoh.id");
  });

  it("pindah otomatis mati + login habis → otomasi dijeda", async () => {
    mkAccount("A", "auth_failed");
    mkAccount("B");
    enqueueRun(db, { personaId: "dosen", source: "manual", prompt: "jeda" });
    await step();
    expect(kvGet(db, PAUSE_KEY)).toContain("claudia akun login A");
  });
});

describe("E3 — pendaftaran akun lewat login (claude palsu)", () => {
  const accountDirs = () => (fs.existsSync(paths().claudeAccounts) ? fs.readdirSync(paths().claudeAccounts) : []);
  afterEach(() => {
    delete process.env.FAKE_LOGIN_EMAIL;
    delete process.env.FAKE_LOGIN_EXIT;
  });

  it("tambah, tolak duplikat, tolak login tanpa data akun; folder gagal dihapus", async () => {
    const bin = process.env.FAKE_CLAUDE!;
    process.env.FAKE_LOGIN_EMAIL = "pemilik@contoh.id";
    const a = await addAccount(db, { bin, label: "Utama" });
    expect(a.email).toBe("pemilik@contoh.id");
    expect(readOauthIdentity(a.home)).toEqual({ email: "pemilik@contoh.id", orgUuid: "org-1" });
    expect(JSON.parse(fs.readFileSync(path.join(path.dirname(a.home), "profile.json"), "utf8"))).toEqual({ version: 1, accountId: a.id });
    const before = accountDirs().length;

    await expect(addAccount(db, { bin, label: "Kedua" })).rejects.toThrow(/sudah terdaftar sebagai "Utama"/);
    expect(accountDirs().length).toBe(before);

    delete process.env.FAKE_LOGIN_EMAIL;
    await expect(addAccount(db, { bin, label: "Kosong" })).rejects.toThrow(/data akun tidak ditemukan/);
    process.env.FAKE_LOGIN_EXIT = "1";
    await expect(addAccount(db, { bin, label: "Batal" })).rejects.toThrow(/Login tidak selesai/);
    expect(accountDirs().length).toBe(before);
    await expect(addAccount(db, { bin, label: "utama" })).rejects.toThrow(/sudah dipakai/);
    delete process.env.FAKE_LOGIN_EXIT;

    process.env.FAKE_LOGIN_EMAIL = "kedua@contoh.id";
    const b = await addAccount(db, { bin });
    expect(b.label).toBe("akun-2");
    expect(listAccounts(db).map((x) => x.order_idx)).toEqual([0, 1]);

    // login ulang membersihkan status keluar
    db.prepare("UPDATE claude_accounts SET signed_out_at = ? WHERE id = ?").run(new Date().toISOString(), b.id);
    expect((await reloginAccount(db, "akun-2", { bin })).signed_out_at).toBeNull();

    const audit = db.prepare("SELECT action, detail FROM audit_log WHERE action LIKE 'akun.%'").all() as { detail: string | null }[];
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain("@contoh.id");

    removeAccount(db, "akun-2", { deleteFolder: true });
    expect(fs.existsSync(path.dirname(b.home))).toBe(false);
    removeAccount(db, "Utama");
    expect(fs.existsSync(a.home)).toBe(true);
    expect(maskEmail("pemilik@contoh.id")).toBe("p***@contoh.id");
  });
});
