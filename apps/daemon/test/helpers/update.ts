import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { initHome, Worker, Scheduler, type DB, type Config } from "@claudia/core";
import { buildServer } from "../../src/server.js";
import { liveConfig } from "../../src/context.js";

/**
 * Perlengkapan bersama tes API pembaruan (update-*.test.ts): repo git asal (bare) dengan rilis v0.1.0, folder
 * aplikasi hasil clone, dan server dengan proses terlepas yang direkam. Dipecah per berkas supaya rantai git
 * yang panjang berjalan paralel; setiap berkas punya CLAUDIA_HOME dan repo sendiri.
 */
export const g = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export interface UpdateFixture {
  root: string;
  remote: string;
  work: string;
  appDir: string;
  db: DB;
  config: Config;
  app: ReturnType<typeof buildServer>;
  auth: Record<string, string>;
  spawned: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[];
  release: (version: string, subject: string, tag?: string) => void;
  get: (url: string) => ReturnType<ReturnType<typeof buildServer>["inject"]>;
  send: (method: "POST" | "PUT", url: string, payload?: unknown) => ReturnType<ReturnType<typeof buildServer>["inject"]>;
  cleanup: () => void;
}

export function updateFixture(): UpdateFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-update-api-"));
  const remote = path.join(root, "remote.git");
  const work = path.join(root, "work");
  const appDir = path.join(root, "app");
  const spawned: UpdateFixture["spawned"] = [];

  const release = (version: string, subject: string, tag?: string) => {
    fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "claudia", version }) + "\n");
    fs.writeFileSync(path.join(work, "CHANGELOG.txt"), `${version} ${subject}\n`);
    g(work, "add", "-A");
    g(work, "-c", "user.email=t@example.com", "-c", "user.name=Tester", "commit", "-q", "-m", subject);
    if (tag) g(work, "tag", tag);
    g(work, "push", "-q", remote, "main", "--tags");
  };

  g(root, "init", "-q", "--bare", "--initial-branch=main", remote);
  g(root, "init", "-q", "--initial-branch=main", work);
  release("0.1.0", "Rilis awal", "v0.1.0");
  g(root, "clone", "--quiet", remote, appDir);

  const { db, config } = initHome();
  const cfg = liveConfig(config);
  const app = buildServer({
    db, config: cfg, worker: new Worker({ db, config: cfg }), scheduler: new Scheduler({ db, config: cfg }),
    startedAt: new Date(), version: "0.1.0", commit: "abc1234",
    updateDeps: {
      appDir,
      cliPath: "/app/apps/cli/dist/main.js",
      spawnDetached: (cmd, args, env) => (spawned.push({ cmd, args, env }), { pid: process.pid }),
    },
  });
  const auth = { authorization: `Bearer ${config.apiToken}` };
  return {
    root, remote, work, appDir, db, config, app, auth, spawned, release,
    get: (url) => app.inject({ url, headers: auth }),
    send: (method, url, payload = {}) => app.inject({ method, url, headers: auth, payload: payload as object }),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
