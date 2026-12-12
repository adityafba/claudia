/** Fixture bersama untuk tes pembaruan (`update-*.test.ts`). Tanpa jaringan. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeEach } from "vitest";
import {
  initHome, getRolePack, mergeWithPack, writePersona, openDb, currentRelease,
  type UpdateDeps, type TrialResult, type ServiceControl,
} from "../../src/index.js";
import { useDirectGit } from "./git.js";

useDirectGit();

export const g = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();

export interface Fixture {
  root: string;
  remote: string;
  work: string;
  app: string;
  release: (version: string, subject: string, tag?: string) => string;
  home: string;
}

function layout(root: string) {
  return {
    root,
    remote: path.join(root, "remote.git"),
    work: path.join(root, "work"),
    app: path.join(root, "home", "app"),
    home: path.join(root, "home"),
  };
}

function releaser(work: string) {
  return (version: string, subject: string, tag?: string) => {
    fs.writeFileSync(
      path.join(work, "package.json"),
      JSON.stringify({ name: "claudia", version, packageManager: "pnpm@10.28.0" }) + "\n",
    );
    fs.writeFileSync(path.join(work, "CHANGELOG.txt"), `${version} ${subject}\n`);
    g(work, "add", "-A");
    g(work, "commit", "-q", "-m", subject);
    if (tag) g(work, "tag", tag);
    g(work, "push", "-q", "origin", "main", "--tags");
    return g(work, "rev-parse", "HEAD");
  };
}

let template: string | undefined;

/**
 * Remote bare + working clone untuk membuat rilis + `app` (klon yang dipakai Claudia), dengan rilis awal v0.1.0.
 * Dibangun dengan git SEKALI per berkas tes; tiap tes mendapat salinan segar (isi identik).
 */
function buildTemplate(): string {
  const { root, remote, work, app, home } = layout(fs.mkdtempSync(path.join(os.tmpdir(), "claudia-update-tpl-")));
  fs.mkdirSync(home, { recursive: true });
  g(root, "init", "--bare", "--initial-branch=main", remote);
  g(root, "clone", "--quiet", remote, work);
  g(work, "config", "user.email", "t@example.com");
  g(work, "config", "user.name", "Tester");
  g(work, "checkout", "-q", "-b", "main");
  releaser(work)("0.1.0", "Rilis awal", "v0.1.0");
  g(root, "clone", "--quiet", remote, app);
  return root;
}

export function makeFixture(): Fixture {
  template ??= buildTemplate();
  const fx = layout(fs.mkdtempSync(path.join(os.tmpdir(), "claudia-update-")));
  fs.cpSync(template, fx.root, { recursive: true, preserveTimestamps: true });
  // URL origin di klon menunjuk ke remote templat; arahkan ke remote salinan ini.
  for (const repo of [fx.work, fx.app]) {
    const cfg = path.join(repo, ".git", "config");
    fs.writeFileSync(cfg, fs.readFileSync(cfg, "utf8").split(path.join(template, "remote.git")).join(fx.remote));
  }
  return { ...fx, release: releaser(fx.work) };
}

/** Pasang fixture segar + CLAUDIA_HOME per tes; `use` menerima fixture tes yang sedang berjalan. */
export function useUpdateFixture(use: (fx: Fixture) => void): void {
  let fx: Fixture | undefined;
  const savedHome = process.env.CLAUDIA_HOME;
  beforeEach(() => {
    fx = makeFixture();
    use(fx);
    process.env.CLAUDIA_HOME = fx.home;
    initHome().db.close();
  });
  afterEach(() => {
    process.env.CLAUDIA_HOME = savedHome;
    if (fx) fs.rmSync(fx.root, { recursive: true, force: true });
    fx = undefined;
  });
  afterAll(() => {
    if (template) fs.rmSync(template, { recursive: true, force: true });
    template = undefined;
  });
}

export const okTrial: TrialResult = {
  ok: true,
  migrations: { from: 3, to: 3 },
  doctor: { ok: 5, warn: 0, fail: 0, failed: [] },
  dryRun: { status: "skipped", detail: "uji" },
  warnings: [],
};

/** Layanan palsu; health memantulkan commit kode yang SEDANG ada di folder app (seolah daemon dimulai ulang dari situ). */
export function fakeDeps(app: string, over: Partial<UpdateDeps> = {}): Partial<UpdateDeps> & { calls: string[] } {
  const calls: string[] = [];
  const services: ServiceControl = {
    restart: async () => (calls.push("restart"), { restarted: true }),
    stop: async () => void calls.push("stop"),
    start: async () => void calls.push("start"),
  };
  return {
    calls,
    buildSteps: async () => [{ label: "Bangun palsu", cmd: process.execPath, args: ["-e", "require('fs').writeFileSync('built.txt','ok')"], timeoutMs: 20_000 }],
    selfTest: async () => okTrial,
    services,
    health: async () => ({ ok: true, version: "x", commit: (await currentRelease(app)).commit.slice(0, 7) }),
    sleep: async () => undefined,
    healthTimeoutMs: 200,
    healthIntervalMs: 1,
    ...over,
  };
}

export const pkgVersion = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version as string;

/** Persona minimal agar run bisa diantre (kunci asing runs.persona_id). */
export function seedPersona(db: ReturnType<typeof openDb>) {
  writePersona(db, mergeWithPack({ id: "x", name: "X" }, getRolePack("umum")));
}
