import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, defaultConfig, PersonaSpecSchema, writePersona, enqueueRun, transition, paths, buildArgs,
  OrcaDelegator, orcaClient, orcaEnv, detectOrca, computeToolPolicy, orcaConnector, orcaBotProposal, OrcaRuntime, directReadOnly, getDelegation, OrcaGoogleSignIn, type DB,
} from "../src/index.js";
import { fakeOrca } from "./orca-fixture.js";
let db: DB;
let counter = 0;
beforeAll(() => { ({ db } = initHome()); });
function setup(state: Record<string, unknown> = {}) {
  const fake = fakeOrca(state);
  const config = defaultConfig(); config.orca.enabled = true;
  const spec = PersonaSpecSchema.parse({ id: `bantuan-${++counter}`, name: "Asisten" }); writePersona(db, spec);
  const run = enqueueRun(db, { personaId: spec.id, source: "web", prompt: "Analisis saja" });
  transition(db, run.id, "running");
  const call = orcaClient({ bin: fake.bin, cwd: fake.dir });
  return { fake, config, spec, run, call, delegate: new OrcaDelegator(db, () => config, directReadOnly({ bin: fake.bin })) };
}
const task = { agent: "codex" as const, task: "Analisis manfaat jadwal mingguan", timeoutMin: 1 };
async function settle(delegate: OrcaDelegator, id: string) {
  for (let n = 0; n < 100; n++) {
    await new Promise((resolve) => setTimeout(resolve, 20)); await delegate.tick();
    if (getDelegation(db, id)?.status !== "running") return;
  }
  throw new Error("fake agent tidak selesai");
}

describe("mesin bantuan CLI palsu", () => {
  it("deteksi, env allowlist dan error tidak menampilkan output mentah", async () => {
    const s = setup(); expect(detectOrca(s.fake.bin)).toBe(true); expect(detectOrca(path.join(s.fake.dir, "missing"))).toBe(false);
    expect(orcaEnv({ PATH: "/bin", CLAUDIA_TOKEN: "private", ORCA_TERMINAL_HANDLE: "private", ANTHROPIC_API_KEY: "private" })).toEqual({ PATH: "/bin" });
    await s.call(["bot", "list"]);
    expect(s.fake.calls().at(-1)?.args).toContain("--json");
    expect(s.fake.calls().at(-1)?.envKeys).not.toContain("CLAUDIA_HOME");
    s.fake.state({ fail: "invalid_argument" }); await expect(s.call(["bot", "list"])).rejects.toThrow(/konteks bot/);
    s.fake.state({ invalidJson: true }); await expect(s.call(["bot", "list"])).rejects.toThrow(/Mesin bantuan/);
  });
  it("hasil worker kembali, cap dan log terpakai; spec stdin tanpa konfigurasi/rahasia", async () => {
    const s = setup(); const row = await s.delegate.submit(s.run.id, task); const waiting = s.delegate.wait(row);
    await settle(s.delegate, row.id); const done = await waiting;
    expect(done.status).toBe("succeeded"); expect(done.result).toContain("Hasil kajian");
    const calls = s.fake.calls(); const start = calls.find((c) => c.args.includes("exec") && !c.args.includes("--help"))!;
    expect(start.input).toContain("Tidak ada alat"); expect(start.args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--ask-for-approval", "never"]));
    expect(start.args).toEqual(expect.arrayContaining(["shell_tool", "unified_exec", "hooks", "apps", "plugins", "browser_use"]));
    expect(start.input.includes(s.config.apiToken)).toBe(false);
    expect(start.files).toEqual([]); expect(fs.existsSync(start.cwd)).toBe(false);
    expect(calls.some((c) => c.args.includes("worker-start"))).toBe(false);
    expect(fs.readFileSync(path.join(paths().runs, `${s.run.id}.jsonl`), "utf8")).toContain("bantuan hari ini 1/5");
    expect(JSON.stringify(done).includes(s.config.apiToken)).toBe(false);
  });
  it("cap khusus persona atomik; deaktivasi/dry/rahasia ditolak sebelum start", async () => {
    const s = setup(); s.config.orca.personaCaps[s.spec.id] = 1;
    const results = await Promise.allSettled([s.delegate.submit(s.run.id, task), s.delegate.submit(s.run.id, task)]);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await settle(s.delegate, (results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string }>).value.id);
    expect(s.fake.calls().filter((c) => c.args.includes("exec") && !c.args.includes("--help"))).toHaveLength(1);
    const no = setup(); no.config.orca.enabled = false;
    await expect(no.delegate.submit(no.run.id, task)).rejects.toThrow(/belum diaktifkan/);
    no.config.orca.enabled = true;
    await expect(no.delegate.submit(no.run.id, { ...task, task: `Periksa ${no.config.apiToken}` })).rejects.toThrow(/rahasia/);
    db.prepare("UPDATE runs SET phase='dry' WHERE id=?").run(no.run.id);
    await expect(no.delegate.submit(no.run.id, task)).rejects.toThrow(/Uji coba/);
    expect(no.fake.calls()).toHaveLength(0);
  });
  it("timeout membatalkan proses; agent tanpa pagar ditolak sebelum peluncuran", async () => {
    const s = setup({ agentWait: true }); const row = await s.delegate.submit(s.run.id, task);
    await vi.waitFor(() => expect(s.fake.calls().some((c) => c.args.includes("exec") && !c.args.includes("--help"))).toBe(true), { timeout: 5000 });
    await s.delegate.tick(row.deadline + 1);
    expect((await s.delegate.wait(row)).status).toBe("uncertain");
    await s.delegate.tick(row.deadline + 2);
    expect(s.fake.calls().filter((c) => c.args.includes("exec") && !c.args.includes("--help"))).toHaveLength(1);
    for (const agent of ["gemini", "antigravity", "opencode"] as const) await expect(s.delegate.submit(s.run.id, { ...task, agent })).rejects.toThrow(/pagar alat/);
    const old = setup({ oldAgent: true }); const denied = await old.delegate.submit(old.run.id, task); await settle(old.delegate, denied.id);
    expect((await old.delegate.wait(denied)).status).toBe("failed");
    expect(old.fake.calls().filter((c) => c.args.includes("exec") && !c.args.includes("--help"))).toHaveLength(0);
  });
  it("daemon terputus tidak mengulang proses bantuan", async () => {
    const s = setup({ agentWait: true }); const row = await s.delegate.submit(s.run.id, task);
    s.delegate.stop();
    const recovered = new OrcaDelegator(db, () => s.config, directReadOnly({ bin: s.fake.bin }));
    recovered.start(60000);
    try { await recovered.tick(); expect((await recovered.wait(row)).status).toBe("uncertain"); }
    finally { recovered.stop(); }
    expect(s.fake.calls().filter((c) => c.args.includes("worker-start"))).toHaveLength(0);
  });
  it("konektor berargumen tetap; ref flag ditolak, pesan dikirim lewat stdin", async () => {
    const s = setup(); await orcaConnector(s.call, { tool: "gmail_search", query: "from:sam", limit: 5 });
    await orcaConnector(s.call, { tool: "gmail_read", ref: "gmail:thread:1", offset: 0 });
    await orcaConnector(s.call, { tool: "slack_read", ref: "#general", limit: 20 });
    await orcaConnector(s.call, { tool: "slack_post", ref: "#general", text: "Draf\naman $(nothing)", approvalId: 1 });
    expect(s.fake.calls().at(-1)?.input).toBe("Draf\naman $(nothing)");
    await expect(orcaConnector(s.call, { tool: "slack_read", ref: "--download", limit: 20 })).rejects.toThrow();
    expect(s.fake.calls().filter((c) => c.args[0] === "slack")).toHaveLength(2);
  });
  it.each(["normal", "dry", "approved"] as const)("policy kirim di fase %s, termasuk approval:none", (phase) => {
    const persona = PersonaSpecSchema.parse({ id: "a", name: "A", policy: { auto: ["mcp__addon-orca-konektor__slack_post"] } });
    for (const approvalMode of ["none", "policy", "required"] as const) {
      const policy = computeToolPolicy({ persona, phase, approvalMode, addonIds: ["orca-konektor"] });
      const name = "mcp__addon-orca-konektor__slack_post";
      expect(policy.disallowed.includes(name)).toBe(phase !== "approved");
      const args = buildArgs({ bin: "claude", cwd: "/tmp", prompt: "x", ...{ allowedTools: policy.allowed, disallowedTools: policy.disallowed }, timeoutSec: 60, logPath: "/tmp/log" });
      expect(args[args.indexOf("--disallowedTools") + 1]?.includes(name)).toBe(phase !== "approved");
      if (phase === "dry") expect(policy.disallowed).toContain("mcp__claudia__orca_delegate");
    }
  });
  it("proposal membaca baris pertama SOUL dan tidak membuat bot", () => {
    const s = setup(); fs.writeFileSync(path.join(paths().personas, s.spec.id, "SOUL.md"), "Tujuan persona ini.\nIsi kedua");
    const proposal = orcaBotProposal(s.spec);
    expect(proposal.purpose).toBe("Tujuan persona ini."); expect(proposal.creationSupported).toBe(false);
    expect(proposal.soul).toContain("X-Hub-Signature-256"); expect(s.fake.calls()).toHaveLength(0);
  });
  it("runtime memakai yang sudah aktif; headless palsu bind localhost tanpa pairing", async () => {
    const s = setup(); const runtime = new OrcaRuntime(() => s.config, s.call, s.fake.bin);
    await runtime.sync(); expect(runtime.state).toMatchObject({ running: true, owned: false });
    expect(s.fake.calls().some((c) => c.args[0] === "serve")).toBe(false);
    s.fake.state({ runtime: false }); await runtime.sync();
    try {
      await vi.waitFor(() => expect(s.fake.calls().filter((c) => c.args[0] === "serve")).toHaveLength(1), { timeout: 5000 });
      const serves = s.fake.calls().filter((c) => c.args[0] === "serve");
      expect(serves).toHaveLength(1); expect(serves[0]?.args).toEqual(["serve", "--supervise", "--bind", "127.0.0.1", "--refuse-public", "--no-pairing"]);
      await runtime.sync(); expect(s.fake.calls().filter((c) => c.args[0] === "serve")).toHaveLength(1);
    } finally { runtime.stop(); }
  });
  it("login Gmail URL + callback tervalidasi, satu kali, tidak masuk audit/DB", async () => {
    const fake = fakeOrca(); const statuses: string[] = []; const login = new OrcaGoogleSignIn(fake.bin, 5000, (status) => statuses.push(status));
    const state = login.start();
    try {
      await vi.waitFor(() => expect(login.current()?.url).toMatch(/^https:\/\/accounts.google.com/), { timeout: 5000 });
      expect(login.current()?.url).toMatch(/^https:\/\/accounts.google.com/);
      expect(() => login.start()).toThrow(/masih berjalan/);
      for (const callback of ["https://evil.example/?code=x&state=fake-state", "http://127.0.0.1:5678/callback?code=x&state=wrong"])
        expect(() => login.submit(state.id, callback)).toThrow(/tidak cocok/);
      login.submit(state.id, "http://127.0.0.1:5678/callback?code=x&state=fake-state");
      expect(() => login.submit(state.id, "http://127.0.0.1:5678/callback?code=x&state=fake-state")).toThrow(/sudah dikirim/);
      await vi.waitFor(() => expect(login.current()?.status).toBe("connected"), { timeout: 5000 });
      expect(login.current()?.status).toBe("connected"); expect(login.current()?.url).toBeUndefined(); expect(statuses).toContain("callback-diterima");
    } finally { login.stop(); }
  });
});
