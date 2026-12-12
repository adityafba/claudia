import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { DB } from "../db.js";
import { tx, audit } from "../db.js";
import { loadPersona } from "../persona/store.js";

export type Marketplace = "shopee" | "tokopedia" | "tiktok" | "lazada";
export interface ImportedOrder {
  date: string;
  orderId: string;
  product: string;
  qty: number;
  price: number;
  status: string;
  marketplace: Marketplace;
  lineKey: string;
}
const aliases = {
  date: [
    "waktu pesanan dibuat",
    "waktu pembuatan pesanan",
    "tanggal pemesanan",
    "tanggal pesanan",
    "order date",
    "created time",
    "create time",
    "order creation date",
    "waktu dibuat",
  ],
  orderId: ["no pesanan", "nomor pesanan", "no invoice", "nomor invoice", "order id", "order number", "order no"],
  product: ["nama produk", "nama barang", "product name", "item name", "nama item"],
  qty: ["jumlah", "jumlah produk", "kuantitas", "quantity", "qty", "sku quantity", "jumlah barang"],
  price: [
    "harga setelah diskon",
    "harga jual",
    "harga satuan",
    "harga produk",
    "unit price",
    "sku unit sale price",
    "sku unit original price",
    "paid price",
    "item unit price",
    "harga",
  ],
  status: ["status pesanan", "order status", "status", "status order"],
  line: [
    "sku id",
    "seller sku",
    "sku reference no",
    "nomor referensi sku",
    "nomor referensi sku induk",
    "order item id",
    "sku",
    "nama variasi",
    "variation",
  ],
};
const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** RFC4180-style CSV, with quoted delimiters/newlines and Indonesian semicolon exports. */
export function parseOrderCsv(input: string): string[][] {
  input = input.replace(/^\uFEFF/, "");
  const first = input.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (char === '"') {
      if (quoted && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted || !cell) quoted = !quoted;
      else cell += char;
    } else if (char === delimiter && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((s) => s.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
    if (rows.length > 50001 || cell.length > 20000 || row.length > 300)
      throw new Error("Berkas pesanan melewati batas 50.000 baris atau 300 kolom.");
  }
  if (quoted) throw new Error("Tanda kutip CSV belum ditutup.");
  row.push(cell);
  if (row.some((s) => s.trim())) rows.push(row);
  return rows;
}
function money(value: string): number {
  let s = value.replace(/Rp|IDR|\s/gi, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("Harga harus angka positif dalam rupiah.");
  const n = Number(s);
  if (!Number.isFinite(n) || n > 1e12) throw new Error("Harga terlalu besar.");
  return n;
}
function orderDate(value: string): string {
  // No locale-dependent Date.parse: Indonesian exports use day/month/year.
  let match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  let y: number, m: number, d: number;
  if (match) [, y, m, d] = match.map(Number) as [number, number, number, number];
  else {
    match = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (!match) throw new Error("Tanggal harus tanggal/bulan/tahun atau tahun-bulan-tanggal.");
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    throw new Error("Tanggal pesanan tidak valid.");
  return date.toISOString().slice(0, 10);
}
export function mapOrderRows(rows: string[][], marketplace?: Marketplace): ImportedOrder[] {
  const headerIndex = rows
    .slice(0, 30)
    .findIndex(
      (r) =>
        aliases.orderId.some((a) => r.some((c) => normalize(c) === a)) &&
        aliases.product.some((a) => r.some((c) => normalize(c) === a)),
    );
  if (headerIndex < 0)
    throw new Error("Kolom nomor pesanan dan nama produk belum ditemukan. Pilih ekspor rincian pesanan.");
  const header = rows[headerIndex]!.map(normalize);
  const columns = Object.fromEntries(
    Object.entries(aliases).map(([field, names]) => [
      field,
      names.map((name) => header.indexOf(name)).find((index) => index >= 0) ?? -1,
    ]),
  ) as Record<keyof typeof aliases, number>;
  for (const key of ["date", "orderId", "product", "qty", "price", "status"] as const)
    if (columns[key] < 0)
      throw new Error(
        `Kolom ${key === "price" ? "harga satuan" : key === "date" ? "tanggal" : key === "qty" ? "jumlah" : key} belum ditemukan.`,
      );
  const detected: Marketplace | undefined =
    header.includes("sku unit original price") || header.includes("sku unit sale price")
      ? "tiktok"
      : header.includes("no invoice") || header.includes("nomor invoice")
        ? "tokopedia"
        : header.includes("paid price") || header.includes("order item id")
          ? "lazada"
          : header.includes("waktu pesanan dibuat") || header.includes("nomor referensi sku")
            ? "shopee"
            : undefined;
  const source = marketplace ?? detected;
  if (!source) throw new Error("Pilih asal toko untuk berkas ini.");
  const result: ImportedOrder[] = [];
  const occurrences = new Map<string, number>();
  for (const [index, row] of rows.slice(headerIndex + 1).entries()) {
    if (!row.some((s) => s.trim())) continue;
    const get = (key: keyof typeof aliases) => (row[columns[key]] ?? "").trim();
    try {
      const orderId = get("orderId"),
        product = get("product"),
        status = get("status"),
        qty = Number(get("qty"));
      if (
        !orderId ||
        !product ||
        !status ||
        orderId.length > 200 ||
        product.length > 2000 ||
        status.length > 200 ||
        !Number.isInteger(qty) ||
        qty < 1 ||
        qty > 1000000
      )
        throw new Error("Nomor pesanan, produk, status atau jumlah tidak valid.");
      const base = `${orderId}\0${product}\0${get("line")}`;
      const occurrence = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, occurrence);
      result.push({
        date: orderDate(get("date")),
        orderId,
        product,
        qty,
        price: money(get("price")),
        status,
        marketplace: source,
        lineKey: createHash("sha256").update(`${base}\0${occurrence}`).digest("hex"),
      });
    } catch (e) {
      throw new Error(`Baris ${headerIndex + index + 2}: ${(e as Error).message}`);
    }
  }
  if (!result.length) throw new Error("Berkas belum berisi pesanan.");
  return result;
}
export async function parseOrderExport(
  name: string,
  data: Buffer,
  marketplace?: Marketplace,
): Promise<ImportedOrder[]> {
  if (data.length > 10 * 1024 * 1024) throw new Error("Berkas pesanan maksimal 10 MB.");
  if (/\.csv$/i.test(name))
    return mapOrderRows(
      parseOrderCsv(data.toString(data[0] === 0xff && data[1] === 0xfe ? "utf16le" : "utf8")),
      marketplace,
    );
  if (!/\.xlsx$/i.test(name)) throw new Error("Pilih berkas CSV atau XLSX.");
  // Bound ZIP expansion before the reader allocates worksheet XML.
  let uncompressed = 0,
    entries = 0;
  for (let offset = 0; offset + 46 <= data.length; offset++)
    if (data.readUInt32LE(offset) === 0x02014b50) {
      uncompressed += data.readUInt32LE(offset + 24);
      entries++;
      if (uncompressed > 64 * 1024 * 1024 || entries > 2000)
        throw new Error("Isi Excel terlalu besar setelah dibuka. Ekspor maksimal 50.000 baris per berkas.");
      const nameLength = data.readUInt16LE(offset + 28);
      const entryName = data.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(entryName)) {
        try {
          const localOffset = data.readUInt32LE(offset + 42);
          if (data.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("ZIP");
          const start = localOffset + 30 + data.readUInt16LE(localOffset + 26) + data.readUInt16LE(localOffset + 28);
          const compressed = data.subarray(start, start + data.readUInt32LE(offset + 20));
          const method = data.readUInt16LE(offset + 10);
          const xml =
            method === 0
              ? compressed
              : method === 8
                ? inflateRawSync(compressed, { maxOutputLength: 64 * 1024 * 1024 })
                : undefined;
          if (!xml) throw new Error("ZIP");
          // The reader returns cached formula values. Reject formula cells before reading instead.
          if (/<(?:[\w.-]+:)?f(?:\s|\/?>)/.test(xml.toString("utf8"))) throw new Error("formula");
        } catch (error) {
          if ((error as Error).message === "formula")
            throw new Error("Ekspor pesanan harus berisi nilai, bukan rumus Excel.");
          throw new Error("Berkas Excel tidak dapat dibaca.");
        }
      }
      offset += 45 + data.readUInt16LE(offset + 28) + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    }
  const { readSheet } = await import("read-excel-file/node");
  let sheet;
  try {
    sheet = await readSheet(data, 1);
  } catch {
    throw new Error("Berkas Excel tidak dapat dibaca.");
  }
  if (sheet.length > 50001 || sheet.some((row) => row.length > 300))
    throw new Error("Berkas Excel maksimal 50.000 baris dan 300 kolom.");
  const rows = sheet.map((row) =>
    row.map((cell) => (cell instanceof Date ? cell.toISOString().slice(0, 10) : cell === null ? "" : String(cell))),
  );
  return mapOrderRows(rows, marketplace);
}
export function importOrders(db: DB, personaId: string, rows: ImportedOrder[]) {
  loadPersona(personaId);
  return tx(db, () => {
    const stmt =
      db.prepare(`INSERT INTO orders(persona_id,date,order_id,product,qty,price,status,marketplace,line_key) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(persona_id,marketplace,order_id,line_key) DO UPDATE SET date=excluded.date,product=excluded.product,qty=excluded.qty,price=excluded.price,status=excluded.status`);
    for (const r of rows)
      stmt.run(personaId, r.date, r.orderId, r.product, r.qty, r.price, r.status, r.marketplace, r.lineKey);
    audit(db, "owner", "orders.import", personaId, { rows: rows.length, marketplace: rows[0]?.marketplace });
    return { imported: rows.length, marketplace: rows[0]?.marketplace };
  });
}
export function queryOrders(
  db: DB,
  personaId: string,
  groupBy: "day" | "product" | "status" = "day",
  from?: string,
  to?: string,
) {
  for (const date of [from, to])
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || orderDate(date) !== date))
      throw new Error("Tanggal rekap tidak valid.");
  const column = { day: "date", product: "product", status: "status" }[groupBy];
  if (!column) throw new Error("Pengelompokan tidak valid.");
  return db
    .prepare(
      `SELECT ${column} AS label, count(DISTINCT marketplace || ':' || order_id) AS orders, sum(qty) AS qty, round(sum(qty*price),2) AS gross
    FROM orders WHERE persona_id=? AND date>=? AND date<=? GROUP BY ${column} ORDER BY ${column} LIMIT 366`,
    )
    .all(personaId, from ?? "0000-01-01", to ?? "9999-12-31");
}
