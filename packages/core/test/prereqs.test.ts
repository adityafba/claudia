import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { checkPrereqs, prerequisiteList, prereqContext, preparePrereqs, type PrereqCommand, type PrereqSpawn } from "../src/prereqs.js";
import { readManifest } from "../src/install-manifest.js";

function machine() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-prereqs-"));
  const formulae = new Set<string>();
  const files = new Set<string>();
  const installed = new Set<string>(["brew", "npx", "git"]);
  const plugins = new Set<string>();
  const markets = new Set<string>();
  const probe = vi.fn((cmd: PrereqCommand) => {
    const [bin, ...args] = cmd;
    if (bin === "brew" && args[0] === "list") return { ok: args.includes("-1"), out: [...formulae].join("\n") };
    if (args[0] === "plugin") return { ok: true, out: [...(args[1] === "marketplace" ? markets : plugins)].join("\n") };
    return { ok: installed.has(bin), out: bin === "claude" && installed.has(bin) ? "2.1.90" : "" };
  });
  const context = () => prereqContext({ home, dataHome: home, env: {}, probe, exists: (f) => files.has(f) });
  const spawn = vi.fn<PrereqSpawn>(async ([bin, ...args]) => {
    if (bin === "/bin/bash") installed.add("claude");
    if (bin === "brew") {
      const name = args.at(-1)!;
      formulae.add(name);
      if (name === "poppler") { installed.add("pdftotext"); formulae.add("cairo"); }
      if (name === "whisper-cpp") installed.add("whisper-cli");
      if (name === "ffmpeg") installed.add("ffmpeg");
      if (name === "google-chrome") files.add("/Applications/Google Chrome.app");
    }
    if (bin === "claude" && args[0] === "plugin") {
      if (args[1] === "marketplace") markets.add(args[3]!.split("/").at(-1)!);
      else plugins.add(args[2]!);
    }
    if (bin === "npx") {
      const dir = path.join(home, "cache/npm/_npx/fake/node_modules/@playwright/mcp");
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: "0.0.87" }));
      files.add(path.join(home, "cache/npm"));
    }
    return true;
  });
  return { home, context, spawn, probe, formulae, installed, files, plugins, markets, manifestFile: path.join(home, "manifest.json") };
}

describe("perlengkapan bersama", () => {
  it("pemeriksaan tidak memasang, rencana resmi tetap berupa argumen array, login tidak membaca rahasia", async () => {
    const m = machine();
    const list = prerequisiteList(m.context());
    expect(list.find((p) => p.id === "claude")!.commands).toEqual([["/bin/bash", "-c", "curl -fsSL https://claude.ai/install.sh | bash"]]);
    expect(list.find((p) => p.id === "speech-model")!.required).toBe(false);
    checkPrereqs(m.context());
    await preparePrereqs({ context: m.context, spawnImpl: m.spawn, dryRun: true, optional: true });
    expect(m.spawn).not.toHaveBeenCalled();
    expect(m.probe.mock.calls.every(([cmd]) => !cmd.includes("-w"))).toBe(true);
    expect(fs.existsSync(m.manifestFile)).toBe(false);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("CLI AI pilihan diperiksa tanpa menjalankan atau membuka akunnya", () => {
    const m = machine();
    m.files.add("/fake/bin/codex"); m.files.add("/fake/bin/gemini");
    const status = checkPrereqs({ ...m.context(), env: { PATH: "/fake/bin" } });
    expect(status.filter((item) => ["codex", "gemini"].includes(item.id)).every((item) => item.ready)).toBe(true);
    expect(m.probe.mock.calls.some(([cmd]) => ["codex", "gemini"].includes(cmd[0]))).toBe(false);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("memasang berurutan, hanya mencatat tambahan baru, aman diulang", async () => {
    const m = machine();
    m.formulae.add("milik-pemilik");
    const options = { context: m.context, spawnImpl: m.spawn, manifestFile: m.manifestFile };
    const events = await preparePrereqs(options);
    expect(events.some((e) => e.state === "error")).toBe(false);
    const commands = m.spawn.mock.calls.map(([cmd]) => cmd.join(" "));
    expect(commands.findIndex((c) => c.includes("claude.ai"))).toBeLessThan(commands.findIndex((c) => c.includes("plugin install")));
    expect(commands.findIndex((c) => c.includes("brew install poppler"))).toBeLessThan(commands.findIndex((c) => c.includes("@playwright/mcp")));
    expect(commands.some((c) => c.includes("whisper-cpp"))).toBe(true);
    expect(events.find((e) => e.id === "claude-login")!.state).toBe("action");
    const manifest = readManifest(m.manifestFile)!;
    expect(manifest).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "claude_code", value: "native" }), expect.objectContaining({ kind: "brew_formula", value: "cairo", dep_of: "poppler" }), expect.objectContaining({ kind: "claude_plugin", value: "caveman@caveman" })]));
    expect(manifest.some((e) => e.value === "milik-pemilik")).toBe(false);
    m.spawn.mockClear();
    await preparePrereqs(options);
    expect(m.spawn).not.toHaveBeenCalled();
    expect(readManifest(m.manifestFile)).toEqual(manifest);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("mode coba melewati plugin dan semua cask, termasuk Codex", async () => {
    const m = machine();
    const context = () => ({ ...m.context(), env: { CLAUDIA_COBA: "1" } });
    await preparePrereqs({ context, spawnImpl: m.spawn, manifestFile: m.manifestFile, optional: true, downloadImpl: async () => {} });
    expect(m.spawn.mock.calls.some(([cmd]) => cmd.includes("--cask") || cmd.includes("plugin"))).toBe(false);
    expect(m.probe.mock.calls.some(([cmd]) => cmd.includes("plugin"))).toBe(false);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("model suara dipilih sendiri, memakai whisper-cpp dan ffmpeg lebih dahulu", async () => {
    const m = machine();
    const download = vi.fn(async () => { m.files.add(path.join(m.home, "models/ggml-small.bin")); });
    const result = await preparePrereqs({ context: m.context, spawnImpl: m.spawn, downloadImpl: download, manifestFile: m.manifestFile, id: "speech-model" });
    expect(m.spawn.mock.calls.map(([cmd]) => cmd)).toEqual([["brew", "install", "whisper-cpp"], ["brew", "install", "ffmpeg"]]);
    expect(download).toHaveBeenCalledWith("small", expect.any(Function));
    expect(result.at(-1)?.state).toBe("ready");
    expect(readManifest(m.manifestFile)).toContainEqual(expect.objectContaining({ kind: "new_file", value: path.join(m.home, "models/ggml-small.bin") }));
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("dua jendela pemasangan tidak saling menimpa manifest", async () => {
    const m = machine();
    let unblock: (() => void) | undefined;
    const pending = preparePrereqs({ context: m.context, manifestFile: m.manifestFile, id: "claude",
      spawnImpl: async () => { await new Promise<void>((resolve) => { unblock = resolve; }); return false; } });
    await expect(preparePrereqs({ context: m.context, manifestFile: m.manifestFile, id: "claude", spawnImpl: m.spawn })).rejects.toThrow("jendela lain");
    unblock!(); await pending;
    expect(fs.existsSync(path.join(m.home, ".prereqs-install.lock"))).toBe(false);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("alat milik pemilik dan inventaris tidak terbaca tidak diklaim", async () => {
    const m = machine();
    m.formulae.add("poppler");
    // Binary missing, but Homebrew already owns the package: no new formula is recorded.
    await preparePrereqs({ context: m.context, manifestFile: m.manifestFile, id: "poppler", spawnImpl: m.spawn });
    expect(readManifest(m.manifestFile)?.some((e) => e.value === "poppler") ?? false).toBe(false);
    const context = () => ({ ...m.context(), probe: (cmd: PrereqCommand) => cmd.includes("--cask") ? { ok: false, out: "" } : m.probe(cmd) });
    await preparePrereqs({ context, manifestFile: m.manifestFile, id: "chrome", spawnImpl: m.spawn });
    expect(readManifest(m.manifestFile)?.some((e) => e.kind === "brew_cask") ?? false).toBe(false);
    fs.rmSync(m.home, { recursive: true, force: true });
  });
  it("kegagalan pemasangan menghentikan kebutuhan turunannya dan nama asing ditolak", async () => {
    const m = machine(); m.installed.delete("brew");
    const result = await preparePrereqs({ context: m.context, spawnImpl: m.spawn, id: "poppler" });
    expect(result.map((e) => e.state)).toEqual(["action", "action"]);
    expect(m.spawn).not.toHaveBeenCalled();
    await expect(preparePrereqs({ context: m.context, spawnImpl: m.spawn, id: "../bahaya" })).rejects.toThrow("tidak dikenal");
    fs.rmSync(m.home, { recursive: true, force: true });
  });
});
