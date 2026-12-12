import { describe, it, expect, beforeAll } from "vitest";
import { initHome, updateConfig, Worker, Scheduler, type DB, type Config } from "@claudia/core";
import { buildServer } from "../src/server.js";
import { liveConfig } from "../src/context.js";

let db: DB;
let cfg: Config;
let app: ReturnType<typeof buildServer>;
let auth: Record<string, string>;

beforeAll(() => {
  ({ db } = initHome());
  cfg = updateConfig((c) => { c.claudeBin = process.env.FAKE_CLAUDE!; });
  const config = liveConfig(cfg);
  app = buildServer({ db, config, worker: new Worker({ db, config }), scheduler: new Scheduler({ db, config }), startedAt: new Date(), version: "test" });
  auth = { authorization: `Bearer ${cfg.apiToken}` };
});

function parseSse(body: string): { event: string; data: Record<string, unknown> }[] {
  return body
    .split("\n\n")
    .filter((b) => b.trim())
    .map((b) => {
      const event = /^event: (.+)$/m.exec(b)?.[1] ?? "message";
      const data = JSON.parse(/^data: (.+)$/m.exec(b)?.[1] ?? "{}");
      return { event, data };
    });
}

describe("API wawancara J2", () => {
  it("tanpa role pack, stream giliran, pilih peran, lampiran, ringkasan", async () => {
    const created = await app.inject({ method: "POST", url: "/api/interviews", headers: auth, payload: { personaId: "jualan", personaName: "Jualan" } });
    expect(created.statusCode).toBe(200);
    const id = created.json().id as string;
    expect(created.json().role_pack).toBe("umum");

    const res = await app.inject({ method: "POST", url: `/api/interviews/${id}/message?stream=1`, headers: auth, payload: { text: "Halo, mari mulai." } });
    expect(res.headers["content-type"]).toContain("text/event-stream");
    const evs = parseSse(res.body);
    expect(evs[0]!.event).toBe("start");
    const deltas = evs.filter((e) => e.event === "delta");
    expect(deltas.length).toBeGreaterThan(1);
    const done = evs.find((e) => e.event === "done")!;
    expect(deltas.map((e) => e.data.text).join("")).toBe(done.data.reply);
    expect(String(done.data.reply)).not.toContain("[[");

    const sync = await app.inject({ method: "POST", url: `/api/interviews/${id}/message`, headers: auth, payload: { text: "Saya jual baju di Shopee." } });
    expect(sync.json().stage).toBe(2);
    const detail = (await app.inject({ url: `/api/interviews/${id}`, headers: auth })).json();
    expect(detail.state.roles.status).toBe("menunggu");
    expect(detail.stages[0].coverage).toBe(100);

    const role = detail.state.roles.proposed.find((r: { id: string }) => r.id === "manajer-marketplace");
    const chosen = await app.inject({ method: "POST", url: `/api/interviews/${id}/roles`, headers: auth, payload: { roles: [{ ...role, title: "Manajer toko online" }] } });
    expect(chosen.json().roles.chosen[0].title).toBe("Manajer toko online");
    const empty = await app.inject({ method: "POST", url: `/api/interviews/${id}/roles`, headers: auth, payload: { roles: [] } });
    expect(empty.statusCode).toBe(400);

    const att = await app.inject({ method: "POST", url: `/api/interviews/${id}/attachments`, headers: auth, payload: { name: "pesanan.csv", dataBase64: Buffer.from("a,b\n1,2").toString("base64") } });
    expect(att.json().attachments[0].name).toBe("pesanan.csv");

    const err = await app.inject({ method: "POST", url: `/api/interviews/tidak-ada/message?stream=1`, headers: auth, payload: { text: "x" } });
    expect(err.statusCode).toBe(404);
  });

  it("Ajari lagi hanya untuk persona yang ada; formulir misi", async () => {
    const missing = await app.inject({ method: "POST", url: "/api/interviews", headers: auth, payload: { personaId: "belum-ada", update: true } });
    expect(missing.statusCode).toBe(404);
    const miss = await app.inject({ method: "POST", url: "/api/personas/belum-ada/missions", headers: auth, payload: { what: "Rekap email", source: "x.txt", needsApproval: false } });
    expect(miss.statusCode).toBe(404);
  });
});
