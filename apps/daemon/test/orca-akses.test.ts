import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DB } from "@claudia/core";
import { orcaFixture } from "./helpers/orca.js";

// Bagian dari tes API mesin bantuan (lihat orca.test.ts), dipisah supaya berjalan paralel.
let f: ReturnType<typeof orcaFixture>;
let db: DB;
let app: ReturnType<typeof orcaFixture>["app"];
let headers: Record<string, string>;
beforeAll(() => { f = orcaFixture(); ({ db, app, headers } = f); });
afterAll(async () => { await app.close(); });
const running = () => f.running();
const post = (url: string, payload: unknown) => f.post(url, payload);

describe("API mesin bantuan, executable palsu saja", () => {
  it("pemilik menyambungkan Gmail dari Claudia, callback asing ditolak dan tidak dicatat", async () => {
    expect((await app.inject({ method: "POST", url: "/api/orca/google/connect" })).statusCode).toBe(401);
    const start = await post("/api/orca/google/connect", {}); expect(start.statusCode).toBe(200);
    const id = start.json().id;
    await vi.waitFor(async () => expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().url).toContain("accounts.google.com"), { timeout: 5000 });
    const status = await app.inject({ url: "/api/orca/google/connect", headers }); expect(status.json().url).toContain("accounts.google.com");
    expect((await post("/api/orca/google/callback", { id, callback: "https://evil.example/?code=x&state=fake-state" })).statusCode).toBe(400);
    expect((await post("/api/orca/google/callback", { id, callback: "http://127.0.0.1:5678/callback?code=fake-code&state=fake-state" })).statusCode).toBe(200);
    await vi.waitFor(async () => expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().status).toBe("connected"), { timeout: 5000 });
    expect((await app.inject({ url: "/api/orca/google/connect", headers })).json().status).toBe("connected");
    const rows = db.prepare("SELECT detail FROM audit_log WHERE action='orca.gmail-login'").all();
    expect(JSON.stringify(rows)).not.toContain("fake-code"); expect(JSON.stringify(rows)).not.toContain("fake-state");
  });
  it("akses sambungan dipilih di Claudia dan benar-benar dicabut dari tool persona", async () => {
    const set = (enabled: boolean) => app.inject({ method: "PUT", url: "/api/personas/tim/orca-connectors", headers, payload: { enabled } });
    expect((await set(false)).statusCode).toBe(200);
    const run = running();
    expect((await post("/internal/orca/connector", { runId: run.id, input: { tool: "gmail_read", ref: "gmail:thread:1", offset: 0 } })).statusCode).toBe(403);
    expect((await set(true)).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/orca", headers })).json().connectorPersonaIds).toContain("tim");
    expect((await post("/internal/orca/connector", { runId: run.id, input: { tool: "gmail_read", ref: "gmail:thread:1", offset: 0 } })).statusCode).toBe(200);
  });
});
