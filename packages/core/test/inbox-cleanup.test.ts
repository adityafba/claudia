import fs from "node:fs";
import { createHmac } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  initHome,
  writePersona,
  mergeWithPack,
  configureCustomerConnection,
  getCustomerConnection,
  receiveCustomerMessage,
  inboxSecretKey,
  secrets,
  setSecretStore,
  personaDir,
  resyncPersonas,
  type DB,
  type CustomerConnection,
} from "../src/index.js";

let db: DB;
const originalStore = secrets();
const connections: CustomerConnection[] = [];
const keys = (connection: CustomerConnection) => [
  ...["verifyToken", "appSecret", "token", "salt"].map((field) => inboxSecretKey(connection.id, field)),
  ...(
    db.prepare("SELECT customer_hash FROM customer_conversations WHERE connection_id=?").all(connection.id) as {
      customer_hash: string;
    }[]
  ).map((customer) => inboxSecretKey(connection.id, `customer.${customer.customer_hash}`)),
];

beforeAll(() => {
  ({ db } = initHome());
  for (const [index, id] of ["hapus-toko", "tetap-toko"].entries()) {
    writePersona(db, mergeWithPack({ id, name: id }));
    const setup = configureCustomerConnection(db, id, {
      enabled: true,
      phoneNumberId: `123${index}`,
      token: "synthetic-token",
      appSecret: "synthetic-app-secret",
      verifyToken: "synthetic-verify-token",
    });
    const connection = getCustomerConnection(db, setup.id)!;
    connections.push(connection);
    receiveCustomerMessage(db, connection, {
      handle: "628000000001",
      externalId: `synthetic-${index}`,
      text: "Stok?",
      timestamp: Date.now() / 1000,
    });
  }
});
afterAll(() => {
  setSecretStore(originalStore);
  db.close();
});

describe("pembersihan rahasia pelanggan", () => {
  it("konfigurasi gagal tidak meninggalkan kunci sambungan yang tidak terlacak", () => {
    writePersona(db, mergeWithPack({ id: "gagal-toko", name: "Gagal" }));
    const written: string[] = [];
    setSecretStore({
      kind: "file",
      get: (key) => originalStore.get(key),
      set: (key, value) => {
        written.push(key);
        originalStore.set(key, value);
      },
      delete: (key) => originalStore.delete(key),
    });
    try {
      expect(() =>
        configureCustomerConnection(db, "gagal-toko", {
          enabled: true,
          phoneNumberId: connections[0]!.phone_number_id!,
          token: "synthetic-token",
          appSecret: "synthetic-app-secret",
          verifyToken: "synthetic-verify-token",
        }),
      ).toThrow("UNIQUE");
      expect(written).toEqual([]);
    } finally {
      setSecretStore(originalStore);
    }
  });

  it("transaksi gagal tidak meninggalkan tujuan pelanggan yang tidak terlacak", () => {
    const connection = connections[1]!;
    const handle = "628000000002";
    const hash = createHmac("sha256", secrets().get(inboxSecretKey(connection.id, "salt"))!)
      .update(handle)
      .digest("hex");
    db.exec(
      "CREATE TRIGGER fail_customer_run BEFORE INSERT ON customer_runs BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END",
    );
    try {
      expect(() =>
        receiveCustomerMessage(db, connection, {
          handle,
          externalId: "synthetic-failed",
          text: "Halo",
          timestamp: Date.now() / 1000,
        }),
      ).toThrow("synthetic rollback");
      expect(secrets().get(inboxSecretKey(connection.id, `customer.${hash}`))).toBeUndefined();
    } finally {
      db.exec("DROP TRIGGER fail_customer_run");
    }
  });

  it("folder persona dihapus: sinkronisasi mencabut semua kunci dan tujuan, persona lain tetap utuh; kegagalan dapat diulang", () => {
    const removed = connections[0]!;
    const removedKeys = keys(removed);
    const preserved = keys(connections[1]!).map((key) => [key, secrets().get(key)]);
    expect(removedKeys).toHaveLength(5);
    expect(removedKeys.every((key) => !!secrets().get(key))).toBe(true);
    fs.rmSync(personaDir(removed.persona_id), { recursive: true });
    setSecretStore({
      kind: "file",
      get: (key) => originalStore.get(key),
      set: (key, value) => originalStore.set(key, value),
      delete: () => {
        throw new Error("synthetic secret that must never leak");
      },
    });
    try {
      const failed = resyncPersonas(db).failed;
      expect(failed).toContainEqual({ id: removed.persona_id, error: expect.stringContaining("belum dapat dihapus") });
      expect(JSON.stringify(failed)).not.toContain("synthetic secret");
      expect(getCustomerConnection(db, removed.id)?.enabled).toBe(0);
    } finally {
      setSecretStore(originalStore);
    }
    expect(resyncPersonas(db).failed).toEqual([]);
    expect(removedKeys.every((key) => secrets().get(key) === undefined)).toBe(true);
    expect(preserved.every(([key, value]) => secrets().get(key!) === value)).toBe(true);
  });
});
