import {
  initHome, updateConfig, getRolePack, mergeWithPack, writePersona, Worker, Scheduler, type DB, type Config,
} from "@claudia/core";
import { buildServer } from "../../src/server.js";
import { liveConfig } from "../../src/context.js";

/** Perlengkapan bersama security*.test.ts: home baru, claude palsu, persona "dosen", dan server API. */
export interface SecurityFixture {
  db: DB;
  cfg: Config;
  app: ReturnType<typeof buildServer>;
  call: (method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, body?: unknown) => ReturnType<ReturnType<typeof buildServer>["inject"]>;
}

export function securityFixture(): SecurityFixture {
  const { db } = initHome();
  const cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, mergeWithPack({ id: "dosen", name: "Dosen" }, getRolePack("dosen")));
  const config = liveConfig(cfg);
  const app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  const auth = { authorization: `Bearer ${cfg.apiToken}` };
  const json = { "content-type": "application/json" };
  const call: SecurityFixture["call"] = (method, url, body) =>
    app.inject({ method, url, headers: { ...auth, ...(body === undefined ? {} : json) }, payload: body === undefined ? undefined : JSON.stringify(body) });
  return { db, cfg, app, call };
}
