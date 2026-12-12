import {
  initHome, loadConfig, updateConfig, Worker, Scheduler, PersonaSpecSchema, writePersona, configureAddon,
  enqueueRun, transition, orcaClient, detectOrca, directReadOnly, type DB, type RunRow,
} from "@claudia/core";
import { fakeOrca } from "../../../../packages/core/test/orca-fixture.js";
import { buildServer } from "../../src/server.js";

/**
 * Perlengkapan bersama orca*.test.ts: executable orca palsu, persona "tim" dengan add-on orca-konektor, dan server.
 * Setiap berkas memanggilnya sekali di beforeAll (home, persona, dan orca palsu sendiri).
 */
export function orcaFixture() {
  const fake = fakeOrca({ bots: [{ id: "bot_demo", name: "Demo", purpose: "Membantu analisis" }] });
  const { db } = initHome();
  updateConfig((cfg) => { cfg.orca.enabled = true; cfg.orca.manageRuntime = false; cfg.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, PersonaSpecSchema.parse({ id: "tim", name: "Tim", addons: ["orca-konektor"] }));
  configureAddon(db, "orca-konektor", {}, ["tim"]);
  const config = () => loadConfig();
  const app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test",
    orcaDeps: { call: orcaClient({ bin: fake.bin, cwd: fake.dir }), readOnly: directReadOnly({ bin: fake.bin }), detected: () => detectOrca(fake.bin), pollMs: 20, bin: fake.bin } });
  const headers = { authorization: `Bearer ${config().apiToken}` };
  const running = (phase: "normal" | "dry" | "approved" = "normal"): RunRow => {
    const run = enqueueRun(db, { personaId: "tim", source: "web", prompt: "Analisis", phase }); return transition(db, run.id, "running");
  };
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, headers, payload: payload as object });
  return { fake, db: db as DB, app, headers, running, post };
}
