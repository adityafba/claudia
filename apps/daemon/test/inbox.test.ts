import { createHmac } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import {
  initHome,
  writePersona,
  mergeWithPack,
  Worker,
  Scheduler,
  getRun,
  transition,
  createCustomerDraft,
  decideApproval,
  type DB,
  type Config,
} from "@claudia/core";
import { buildServer } from "../src/server.js";
let db: DB, config: Config, app: ReturnType<typeof buildServer>, auth: Record<string, string>, path: string;
const send = vi.fn(async () => {});
let counter = 0;
beforeAll(async () => {
  ({ db, config } = initHome());
  writePersona(db, mergeWithPack({ id: "toko", name: "Toko" }));
  writePersona(db, mergeWithPack({ id: "lain", name: "Lain" }));
  const cfg = () => config;
  app = buildServer({
    db,
    config: cfg,
    worker: new Worker({ db, config: cfg }),
    scheduler: new Scheduler({ db, config: cfg }),
    startedAt: new Date(),
    version: "test",
    inboxDeps: { connectors: [{ channel: "whatsapp-cloud", send }] },
  });
  auth = { authorization: `Bearer ${config.apiToken}` };
  const setup = await app.inject({
    method: "PUT",
    url: "/api/inbox/toko/connection",
    headers: auth,
    payload: {
      enabled: true,
      phoneNumberId: "123",
      token: "secret-token",
      appSecret: "test-app-secret",
      verifyToken: "test-verify-token-long",
    },
  });
  expect(setup.statusCode).toBe(200);
  path = setup.json().webhookPath;
});
afterAll(async () => {
  await app.close();
  db.close();
});
function payload(id = `message-${counter++}`) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "123" },
              messages: [
                {
                  id,
                  from: "628111110000",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "Ada stok kopi?" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}
function incoming(
  body = payload(),
  signature = `sha256=${createHmac("sha256", "test-app-secret").update(body).digest("hex")}`,
) {
  return app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    payload: body,
  });
}
describe("rute kotak masuk", () => {
  it("verifikasi Meta tanpa token lokal, API tetap autentikasi dan rahasia tidak kembali", async () => {
    const handshake = await app.inject({
      url: `${path}?hub.mode=subscribe&hub.verify_token=test-verify-token-long&hub.challenge=1234`,
    });
    expect(handshake.statusCode).toBe(200);
    expect(handshake.body).toBe("1234");
    expect(
      (await app.inject({ url: `${path}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1234` })).statusCode,
    ).toBe(403);
    expect((await app.inject({ url: "/api/inbox/toko" })).statusCode).toBe(401);
    const response = await app.inject({ url: "/api/inbox/toko", headers: auth });
    expect(response.statusCode).toBe(200);
    for (const secret of ["secret-token", "test-app-secret", "test-verify-token-long"])
      expect(response.body).not.toContain(secret);
  });
  it("menerima byte bertanda tangan, menolak invalid/replay lama/nomor salah/besar, duplikat tidak menambah run", async () => {
    const body = payload("duplicate");
    expect((await incoming(body)).json()).toMatchObject({ accepted: 1 });
    expect((await incoming(body)).json()).toMatchObject({ accepted: 0, duplicates: 1 });
    expect((await incoming(body, `sha256=${"0".repeat(64)}`)).statusCode).toBe(401);
    const old = JSON.parse(payload());
    old.entry[0].changes[0].value.messages[0].timestamp = "0";
    expect((await incoming(JSON.stringify(old))).statusCode).toBe(400);
    const wrong = JSON.parse(payload());
    wrong.entry[0].changes[0].value.metadata.phone_number_id = "999";
    expect((await incoming(JSON.stringify(wrong))).statusCode).toBe(403);
    expect((await incoming("x".repeat(1024 * 1024 + 1))).statusCode).toBe(413);
    expect(send).not.toHaveBeenCalled();
  });
  it("tampilan percakapan terisolasi dan alur edit → keputusan → tool kirim memeriksa teks persis", async () => {
    await incoming();
    const run = db.prepare("SELECT id FROM runs WHERE source='customer' ORDER BY id DESC LIMIT 1").get()!;
    transition(db, Number(run.id), "running");
    const draft = await createCustomerDraft(db, Number(run.id), "Stok perlu diperiksa.");
    transition(db, Number(run.id), "waiting_approval");
    const inbox = await app.inject({ url: "/api/inbox/toko", headers: auth });
    const c = inbox.json().conversations[0];
    expect(inbox.body).not.toContain("628111110000");
    expect((await app.inject({ url: `/api/inbox/lain/conversations/${c.id}`, headers: auth })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/inbox/drafts/${draft.approval_id}`,
          headers: auth,
          payload: { text: "Stok kopi tersedia." },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/approvals/${draft.approval_id}/decide`,
          headers: auth,
          payload: { decision: "approved", expectedPreview: "preview lama" },
        })
      ).statusCode,
    ).toBe(409);
    const decision = decideApproval(db, draft.approval_id!, "approved", "owner");
    transition(db, decision.resumeRunId!, "running");
    const request = {
      runId: decision.resumeRunId,
      approvalId: draft.approval_id,
      draftId: draft.id,
      text: "Stok kopi tersedia.",
    };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/internal/inbox/reply",
          headers: auth,
          payload: { ...request, text: "Teks berbeda" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: "POST", url: "/internal/inbox/reply", headers: auth, payload: request })).statusCode,
    ).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await app.inject({ method: "POST", url: "/internal/inbox/reply", headers: auth, payload: request })).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/inbox/drafts/${draft.approval_id}`,
          headers: auth,
          payload: { text: "Ubah setelah kirim" },
        })
      ).statusCode,
    ).toBe(400);
  });
  it("impor CSV dan rekap terikat persona dari run, run pelanggan tidak bisa membaca data pesanan", async () => {
    const csv =
      "No. Pesanan,Status Pesanan,Waktu Pesanan Dibuat,Nama Produk,Jumlah,Harga Setelah Diskon\nSYNTHETIC,Selesai,2026-12-01,Kopi,2,25000";
    const imported = await app.inject({
      method: "POST",
      url: "/api/orders/toko/import",
      headers: auth,
      payload: { name: "pesanan.csv", base64: Buffer.from(csv).toString("base64"), marketplace: "shopee" },
    });
    expect(imported.statusCode).toBe(200);
    expect(imported.json().imported).toBe(1);
    expect((await app.inject({ url: "/api/orders/toko", headers: auth })).json().summary[0].gross).toBe(50000);
    expect((await app.inject({ url: "/api/orders/lain", headers: auth })).json().summary).toEqual([]);
    const run = db.prepare("SELECT id FROM runs WHERE source='customer' ORDER BY id DESC LIMIT 1").get()!;
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/internal/orders/query",
          headers: auth,
          payload: { runId: Number(run.id), groupBy: "day" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/internal/orders/query",
          headers: auth,
          payload: { runId: Number(run.id), groupBy: "day", persona: "lain" },
        })
      ).statusCode,
    ).toBe(400);
  });
  it("menonaktifkan koneksi menutup webhook dan tidak mengubah kanal pemilik", async () => {
    const before = { ...config.channels };
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/inbox/toko/connection",
          headers: auth,
          payload: { enabled: false },
        })
      ).statusCode,
    ).toBe(200);
    expect((await incoming()).statusCode).toBe(401);
    expect(config.channels).toEqual(before);
    expect(getRun(db, 1)?.chat_ref ?? null).toBe(null);
  });
});
