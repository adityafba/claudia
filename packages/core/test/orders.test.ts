import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  initHome,
  writePersona,
  mergeWithPack,
  parseOrderCsv,
  mapOrderRows,
  parseOrderExport,
  importOrders,
  queryOrders,
  type DB,
  type Marketplace,
} from "../src/index.js";
let db: DB;
beforeAll(() => {
  ({ db } = initHome());
  writePersona(db, mergeWithPack({ id: "orders", name: "Pesanan" }));
  writePersona(db, mergeWithPack({ id: "other", name: "Lain" }));
});
afterAll(() => db.close());
describe("impor pesanan", () => {
  for (const marketplace of ["shopee", "tokopedia", "tiktok", "lazada"] as Marketplace[])
    it(`memetakan ekspor sintetis ${marketplace} dan menolak kolom pelanggan`, async () => {
      const file = fileURLToPath(new URL(`./fixtures/orders/${marketplace}.csv`, import.meta.url));
      const rows = await parseOrderExport(`${marketplace}.csv`, fs.readFileSync(file));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ date: "2026-12-01", product: "Kopi uji", qty: 2, price: 25000, marketplace });
      expect(JSON.stringify(rows)).not.toContain("628000000000");
      importOrders(db, "orders", rows);
      importOrders(db, "orders", rows);
      expect(queryOrders(db, "orders", "product").find((r) => r.label === "Kopi uji")?.gross).toBeGreaterThanOrEqual(
        50000,
      );
    });
  it("membaca Excel bernilai dan menolak rumus tanpa mengevaluasinya", async () => {
    const readFixture = (name: string) => fs.readFileSync(new URL(`./fixtures/orders/${name}`, import.meta.url));
    const rows = await parseOrderExport("uji.xlsx", readFixture("values.xlsx"), "shopee");
    expect(rows[0]).toMatchObject({ product: "Teh uji", date: "2026-12-02", qty: 3, price: 10000 });
    await expect(parseOrderExport("formula.xlsx", readFixture("formula.xlsx"), "shopee")).rejects.toThrow("rumus");
  });
  it("menangani CSV kutipan/newline, satu pesanan beberapa produk, pembaruan status dan isolasi persona", () => {
    const csv =
      'No. Pesanan;Status Pesanan;Waktu Pesanan Dibuat;Nama Produk;Jumlah;Harga Setelah Diskon\nA;Selesai;2026-12-02;"Kopi; spesial\nbaru";2;"25.000,50"\nA;Batal;2026-12-02;Teh;1;10000';
    const rows = mapOrderRows(parseOrderCsv(csv), "shopee");
    expect(rows[0]!.product).toBe("Kopi; spesial\nbaru");
    expect(rows[0]!.price).toBe(25000.5);
    importOrders(db, "orders", rows);
    importOrders(
      db,
      "orders",
      rows.map((r) => ({ ...r, status: "Diperbarui" })),
    );
    expect(queryOrders(db, "orders", "status").find((r) => r.label === "Diperbarui")).toMatchObject({
      orders: 1,
      qty: 3,
      gross: 60001,
    });
    expect(queryOrders(db, "other")).toEqual([]);
    expect(() => queryOrders(db, "orders", "day", "2026-02-30")).toThrow();
  });
  it("gagal atomik untuk kolom hilang, tanggal mustahil, jumlah negatif, harga total yang tidak dipetakan", async () => {
    const headers = "No. Pesanan,Status Pesanan,Waktu Pesanan Dibuat,Nama Produk,Jumlah,Harga Setelah Diskon\n";
    for (const row of [
      "A,Selesai,2026-02-30,Kopi,1,10000",
      "A,Selesai,2026-12-01,Kopi,-1,10000",
      "A,Selesai,2026-12-01,Kopi,1,-100",
    ])
      await expect(parseOrderExport("bad.csv", Buffer.from(headers + row), "shopee")).rejects.toThrow("Baris 2");
    await expect(
      parseOrderExport(
        "total.csv",
        Buffer.from(headers.replace("Harga Setelah Diskon", "Total Pembayaran") + "A,Selesai,2026-12-01,Kopi,1,10000"),
        "shopee",
      ),
    ).rejects.toThrow("harga satuan");
    await expect(parseOrderExport("old.xls", Buffer.from("bad"))).rejects.toThrow("CSV atau XLSX");
    expect(() => parseOrderCsv('"unclosed')).toThrow("kutip");
  });
});
