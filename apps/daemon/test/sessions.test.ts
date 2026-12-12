import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  initHome, updateConfig, Worker, Scheduler, PersonaSpecSchema, writePersona, loadPersona,
  type Config, type DB,
} from "@claudia/core";
import { buildServer } from "../src/server.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;
const open = vi.fn(async () => ({ via: "terminal" as const, message: "Sesi Claude dibuka di Terminal Mac mini." }));
const status = vi.fn(() => ({ orcaAvailable: true, computerUseEnabled: false, checks: [] }));

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((config) => { config.claudeBin = process.env.FAKE_CLAUDE!; });
  writePersona(db, PersonaSpecSchema.parse({ id: "sesi", name: "Sesi" }));
  const config = () => cfg;
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test", sessionDeps: { open, status } });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

describe("API sesi interaktif", () => {
  it("sesi dan status remote memerlukan token", async () => {
    expect((await app.inject({ method: "POST", url: "/api/personas/sesi/session", payload: { via: "terminal" } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/remote/status" })).statusCode).toBe(401);
    expect(open).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });
  it("404 persona hilang; validasi via sebelum launcher", async () => {
    expect((await app.inject({ method: "POST", url: "/api/personas/hilang/session", headers: auth, payload: { via: "terminal" } })).statusCode).toBe(404);
    for (const payload of [{}, { via: "web" }, { via: "orca", command: "anything" }]) {
      expect((await app.inject({ method: "POST", url: "/api/personas/sesi/session", headers: auth, payload })).statusCode).toBe(400);
    }
    expect(open).not.toHaveBeenCalled();
  });
  it.each(["terminal", "orca"])("membuka %s melalui launcher yang diinjeksi", async (via) => {
    const response = await app.inject({ method: "POST", url: "/api/personas/sesi/session", headers: auth, payload: { via } });
    expect(response.statusCode).toBe(200);
    expect(response.json().message).toContain("Terminal Mac mini");
    expect(open).toHaveBeenLastCalledWith(db, "sesi", { via, config: cfg });
    expect(response.body).not.toContain(cfg.apiToken);
  });
  it("remote status hanya mengembalikan pemeriksaan publik", async () => {
    const response = await app.inject({ url: "/api/remote/status", headers: auth });
    expect(response.json()).toEqual({ orcaAvailable: true, computerUseEnabled: false, checks: [] });
    expect(status).toHaveBeenCalledWith({ claudeBin: cfg.claudeBin });
  });
  it("editor memakai route YAML dan writePersona; validasi tidak meninggalkan perubahan", async () => {
    const spec = loadPersona("sesi");
    const put = (computer_use: unknown) => app.inject({ method: "PUT", url: "/api/personas/sesi/yaml", headers: auth,
      payload: { yaml: JSON.stringify({ ...spec, policy: { ...spec.policy, computer_use } }) } });
    expect((await put({ enabled: true, apps: [] })).statusCode).toBe(400);
    expect(loadPersona("sesi").policy.computer_use.enabled).toBe(false);
    expect((await put({ enabled: true, apps: ["Pages"] })).statusCode).toBe(200);
    expect(loadPersona("sesi").policy.computer_use).toEqual({ enabled: true, apps: ["Pages"] });
  });
});
