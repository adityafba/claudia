/**
 * Tabel lokal (F1, C5): baca Excel/CSV, hitung secara pasti (saring, kelompok, jumlah, rata-rata, bobot), dan tulis
 * hasil CSV/XLSX. Semua hitungan terjadi di kode, tanpa jaringan dan tanpa menebak di kepala model.
 * Pembaca .xlsx: read-excel-file (lihat docs/09-keputusan.md ADR-18). Penulis .xlsx: XML OOXML minimal + fflate.
 */
import fs from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

export type Cell = string | number | boolean | null;

export interface Sheet {
  name: string;
  rows: Cell[][];
}

export interface Table {
  /** lembar yang dibaca */
  sheet: string;
  /** semua lembar di berkas */
  sheets: string[];
  header: string[];
  rows: Cell[][];
}

export const TABLE_EXT = [".xlsx", ".csv", ".tsv"] as const;
export const MAX_TABLE_ROWS = 50_000;
export const MAX_TABLE_COLS = 200;

export class TableError extends Error {}

function dateText(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const iso = d.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 16).replace("T", " ");
}

function normCell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return dateText(v) || null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const s = String(v);
  return s.trim() === "" ? null : s;
}

/** Pisah CSV dengan tanda kutip; pemisah ditebak dari baris pertama (`;` lazim di Excel berbahasa Indonesia). */
export function parseCsv(text: string, delimiter?: string): Cell[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const d =
    delimiter ??
    ([";", "\t", ","] as const)
      .map((c) => ({ c, n: firstLine.replace(/"[^"]*"/g, "").split(c).length - 1 }))
      .sort((a, b) => b.n - a.n)[0]!.c;
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cur = "";
  let quoted = false;
  let wasQuoted = false;
  const pushCell = () => {
    row.push(wasQuoted ? cur : normCell(cur));
    cur = "";
    wasQuoted = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
      continue;
    }
    if (ch === '"' && cur === "") {
      quoted = true;
      wasQuoted = true;
    } else if (ch === d) pushCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      pushCell();
      rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) {
    pushCell();
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => (typeof c === "string" && c.trim() === "" ? null : c)));
}

/** Baca semua lembar sebuah berkas tabel (.xlsx, .csv, .tsv). */
export async function readSheets(file: string): Promise<Sheet[]> {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".xls") throw new TableError("Berkas .xls (Excel lama) belum bisa dibaca. Buka di Excel lalu simpan sebagai .xlsx.");
  if (ext === ".csv" || ext === ".tsv") {
    return [{ name: path.basename(file, ext), rows: parseCsv(fs.readFileSync(file, "utf8"), ext === ".tsv" ? "\t" : undefined) }];
  }
  if (ext !== ".xlsx") throw new TableError(`Jenis berkas ${ext || "(tanpa akhiran)"} bukan tabel. Pakai .xlsx atau .csv.`);
  const { default: readXlsxFile } = await import("read-excel-file/node");
  let sheets: { sheet: string; data: unknown[][] }[];
  try {
    sheets = (await readXlsxFile(fs.readFileSync(file))) as { sheet: string; data: unknown[][] }[];
  } catch (e) {
    throw new TableError(`Berkas Excel tidak bisa dibaca (${(e as Error).message}). Coba simpan ulang sebagai .xlsx.`);
  }
  return sheets.map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(normCell)) }));
}

const emptyRow = (r: Cell[]) => r.every((c) => c === null);

/** Jadikan satu lembar sebagai tabel: baris berisi pertama = judul kolom, baris kosong di ujung dibuang. */
export function sheetToTable(sheet: Sheet, sheets: string[] = [sheet.name]): Table {
  const rows = sheet.rows.slice();
  while (rows.length && emptyRow(rows[0]!)) rows.shift();
  while (rows.length && emptyRow(rows[rows.length - 1]!)) rows.pop();
  if (!rows.length) return { sheet: sheet.name, sheets, header: [], rows: [] };
  const width = Math.min(MAX_TABLE_COLS, Math.max(...rows.map((r) => r.length)));
  const seen = new Map<string, number>();
  const header = Array.from({ length: width }, (_, i) => {
    const raw = rows[0]![i];
    const base = raw === null || raw === undefined ? `Kolom ${i + 1}` : String(raw).trim().replace(/\s+/g, " ") || `Kolom ${i + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n > 1 ? `${base} (${n})` : base;
  });
  const body = rows
    .slice(1, MAX_TABLE_ROWS + 1)
    .filter((r) => !emptyRow(r))
    .map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
  return { sheet: sheet.name, sheets, header, rows: body };
}

/** Baca satu lembar (bawaan: lembar pertama yang berisi). `sheet` = nama atau nomor mulai 1. */
export async function readTable(file: string, opts: { sheet?: string | number } = {}): Promise<Table> {
  const sheets = await readSheets(file);
  const names = sheets.map((s) => s.name);
  let pick: Sheet | undefined;
  if (typeof opts.sheet === "number") pick = sheets[opts.sheet - 1];
  else if (opts.sheet) pick = sheets.find((s) => s.name.toLowerCase() === String(opts.sheet).toLowerCase());
  else pick = sheets.find((s) => s.rows.some((r) => !emptyRow(r))) ?? sheets[0];
  if (!pick) throw new TableError(`Lembar "${opts.sheet}" tidak ada. Lembar yang ada: ${names.join(", ")}.`);
  return sheetToTable(pick, names);
}

/** Teks untuk Arsip (pencarian): tiap lembar sebagai CSV, dibatasi supaya indeks tetap kecil. */
export function sheetsToText(sheets: Sheet[], maxRows = 5_000): string {
  return sheets
    .map((s) => {
      const rows = s.rows.filter((r) => !emptyRow(r)).slice(0, maxRows);
      return `## Lembar: ${s.name}\n${rows.map((r) => r.map(csvField).join(",")).join("\n")}`;
    })
    .join("\n\n");
}

/* ---------------- angka ---------------- */

/**
 * Angka dari isi sel, termasuk format Indonesia: "1.250.000", "85,5", "Rp 12.000", "75%".
 * "1.250" dibaca seribu dua ratus lima puluh (titik = pemisah ribuan bila diikuti tepat tiga angka).
 */
export function parseNumber(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[\s ]/g, "").replace(/^(rp\.?|idr)/i, "").replace(/%$/, "");
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s);
  if (neg) s = s.slice(1, -1);
  let out: number | null = null;
  if (/^[-+]?\d+$/.test(s)) out = Number(s);
  else if (/^[-+]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) out = Number(s.replace(/\./g, "").replace(",", "."));
  else if (/^[-+]?\d+,\d+$/.test(s)) out = Number(s.replace(",", "."));
  else if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) out = Number(s.replace(/,/g, ""));
  else if (/^[-+]?\d*\.\d+$/.test(s)) out = Number(s);
  if (out === null || !Number.isFinite(out)) return null;
  return neg ? -out : out;
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function columnIndex(t: Pick<Table, "header">, name: string): number {
  const want = name.trim().toLowerCase();
  const i = t.header.findIndex((h) => h.toLowerCase() === want);
  if (i < 0) throw new TableError(`Kolom "${name}" tidak ada. Kolom yang ada: ${t.header.join(", ")}.`);
  return i;
}

/* ---------------- kueri pasti (C5) ---------------- */

export type FilterOp = "=" | "!=" | ">" | ">=" | "<" | "<=" | "contains" | "empty" | "not_empty";
export type AggFn = "count" | "sum" | "avg" | "min" | "max";

export interface TableQuery {
  filter?: { column: string; op: FilterOp; value?: string | number }[];
  /** kolom baru = jumlah berbobot, mis. nilai akhir = 0.3*Tugas + 0.3*UTS + 0.4*UAS */
  derive?: { as: string; weights: Record<string, number>; round?: number }[];
  /** kolom baru berupa label dari ambang, mis. huruf mutu: [{min: 85, label: "A"}, {min: 70, label: "B"}] */
  bands?: { column: string; as: string; scale: { min: number; label: string }[] }[];
  groupBy?: string[];
  aggregate?: { fn: AggFn; column?: string; as?: string }[];
  sort?: { column: string; dir?: "asc" | "desc" }[];
  columns?: string[];
  limit?: number;
  offset?: number;
}

export interface QueryResult {
  header: string[];
  rows: Cell[][];
  /** jumlah baris hasil sebelum limit/offset */
  total: number;
  /** catatan hitungan: sel yang bukan angka dan diabaikan, dsb. */
  notes: string[];
}

function cmp(a: Cell, b: Cell): number {
  const na = parseNumber(a);
  const nb = parseNumber(b);
  if (na !== null && nb !== null) return na - nb;
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return String(a).localeCompare(String(b), "id", { numeric: true, sensitivity: "base" });
}

function matches(cell: Cell, op: FilterOp, value: string | number | undefined): boolean {
  if (op === "empty") return cell === null;
  if (op === "not_empty") return cell !== null;
  if (op === "contains") return cell !== null && String(cell).toLowerCase().includes(String(value ?? "").toLowerCase());
  const n = parseNumber(cell);
  const v = typeof value === "number" ? value : parseNumber(value ?? null);
  if (op === "=" || op === "!=") {
    const eq = n !== null && v !== null ? n === v : String(cell ?? "").trim().toLowerCase() === String(value ?? "").trim().toLowerCase();
    return op === "=" ? eq : !eq;
  }
  if (n === null || v === null) return false;
  return op === ">" ? n > v : op === ">=" ? n >= v : op === "<" ? n < v : n <= v;
}

/** Jalankan kueri secara pasti. Urutan: turunan → huruf → saring → kelompok/agregat → urut → pilih kolom → halaman. */
export function queryTable(t: Table, q: TableQuery): QueryResult {
  const notes: string[] = [];
  let header = t.header.slice();
  let rows = t.rows.map((r) => r.slice());

  for (const d of q.derive ?? []) {
    const parts = Object.entries(d.weights).map(([col, w]) => ({ i: columnIndex({ header }, col), col, w }));
    if (!parts.length) throw new TableError(`Kolom turunan "${d.as}" butuh minimal satu bobot.`);
    let missing = 0;
    rows = rows.map((r) => {
      let sum = 0;
      let ok = true;
      for (const p of parts) {
        const n = parseNumber(r[p.i] ?? null);
        if (n === null) ok = false;
        else sum += n * p.w;
      }
      if (!ok) missing++;
      return [...r, ok ? round(sum, d.round ?? 2) : null];
    });
    header = [...header, d.as];
    if (missing) notes.push(`${missing} baris tanpa angka lengkap untuk "${d.as}" dibiarkan kosong.`);
  }

  for (const b of q.bands ?? []) {
    const i = columnIndex({ header }, b.column);
    const scale = b.scale.slice().sort((x, y) => y.min - x.min);
    rows = rows.map((r) => {
      const n = parseNumber(r[i] ?? null);
      return [...r, n === null ? null : (scale.find((s) => n >= s.min)?.label ?? null)];
    });
    header = [...header, b.as];
  }

  for (const f of q.filter ?? []) {
    const i = columnIndex({ header }, f.column);
    rows = rows.filter((r) => matches(r[i] ?? null, f.op, f.value));
  }

  if (q.groupBy?.length || q.aggregate?.length) {
    const keys = (q.groupBy ?? []).map((g) => ({ i: columnIndex({ header }, g), name: header[columnIndex({ header }, g)]! }));
    const aggs = (q.aggregate?.length ? q.aggregate : [{ fn: "count" as const }]).map((a) => {
      if (a.fn !== "count" && !a.column) throw new TableError(`Agregat ${a.fn} butuh nama kolom.`);
      const i = a.column ? columnIndex({ header }, a.column) : -1;
      const label = a.as ?? (a.fn === "count" ? "Jumlah baris" : `${AGG_LABEL[a.fn]} ${header[i]}`);
      return { ...a, i, label };
    });
    const groups = new Map<string, { key: Cell[]; rows: Cell[][] }>();
    for (const r of rows) {
      const key = keys.map((k) => r[k.i] ?? null);
      const id = JSON.stringify(key);
      const g = groups.get(id) ?? { key, rows: [] };
      g.rows.push(r);
      groups.set(id, g);
    }
    if (!keys.length && !groups.size) groups.set("[]", { key: [], rows: [] });
    let skipped = 0;
    const out = [...groups.values()].map((g) => [
      ...g.key,
      ...aggs.map((a) => {
        if (a.fn === "count") return a.i < 0 ? g.rows.length : g.rows.filter((r) => r[a.i] !== null).length;
        const nums: number[] = [];
        for (const r of g.rows) {
          const n = parseNumber(r[a.i] ?? null);
          if (n === null) {
            if (r[a.i] !== null) skipped++;
          } else nums.push(n);
        }
        if (!nums.length) return null;
        if (a.fn === "sum") return round(nums.reduce((x, y) => x + y, 0), 4);
        if (a.fn === "avg") return round(nums.reduce((x, y) => x + y, 0) / nums.length, 2);
        return a.fn === "min" ? Math.min(...nums) : Math.max(...nums);
      }),
    ]);
    if (skipped) notes.push(`${skipped} sel bukan angka diabaikan dalam hitungan.`);
    header = [...keys.map((k) => k.name), ...aggs.map((a) => a.label)];
    rows = out;
  }

  if (q.sort?.length) {
    const sorts = q.sort.map((s) => ({ i: columnIndex({ header }, s.column), dir: s.dir === "desc" ? -1 : 1 }));
    rows.sort((a, b) => {
      for (const s of sorts) {
        const x = a[s.i] ?? null;
        const y = b[s.i] ?? null;
        // Sel kosong selalu di akhir, ke arah mana pun urutannya.
        if (x === null || y === null) {
          if (x !== y) return x === null ? 1 : -1;
          continue;
        }
        const c = cmp(x, y);
        if (c) return c * s.dir;
      }
      return 0;
    });
  }

  if (q.columns?.length) {
    const idx = q.columns.map((c) => columnIndex({ header }, c));
    header = idx.map((i) => header[i]!);
    rows = rows.map((r) => idx.map((i) => r[i] ?? null));
  }

  const total = rows.length;
  const offset = Math.max(0, q.offset ?? 0);
  const limit = Math.min(Math.max(1, q.limit ?? 200), 1_000);
  return { header, rows: rows.slice(offset, offset + limit), total, notes };
}

const AGG_LABEL: Record<AggFn, string> = { count: "Jumlah", sum: "Total", avg: "Rata-rata", min: "Terkecil", max: "Terbesar" };

/* ---------------- ringkasan otomatis (nilai pertama) ---------------- */

export interface ColumnProfile {
  name: string;
  kind: "angka" | "teks" | "kosong";
  filled: number;
  empty: number;
  distinct: number;
}

export interface NumberStats {
  column: string;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
}

export interface TableProfile {
  sheet: string;
  sheets: string[];
  rows: number;
  columns: ColumnProfile[];
  numbers: NumberStats[];
  group: { by: string; header: string[]; rows: Cell[][] } | null;
  /** baris yang perlu dicek pemilik (sel kosong atau bukan angka di kolom angka) */
  issues: { row: number; column: string; value: Cell; problem: string }[];
}

const ID_COLUMN = /^(no\.?|nomor|no urut|nim|nip|nik|id|kode|sku|resi|telp|telepon|hp|wa|no\.? ?(hp|telp|wa|pesanan|resi|order|invoice))$/i;
const MAIN_HINT = /total|omzet|nilai|akhir|bayar|pendapatan|jumlah \(rp\)|^jumlah$/i;
const GROUP_HINT = /kelas|status|produk|kategori|kota|toko|jenis|prodi|kanal|channel|bulan|cabang|marketplace|platform|metode|kurir|label/i;

/** Ringkasan pasti sebuah tabel: kolom, statistik kolom angka, satu rekap per kelompok, dan baris yang perlu dicek. */
export function profileTable(t: Table): TableProfile {
  const columns: ColumnProfile[] = t.header.map((name, i) => {
    const vals = t.rows.map((r) => r[i] ?? null).filter((v) => v !== null);
    const nums = vals.filter((v) => parseNumber(v) !== null).length;
    // 60%: kolom angka dengan beberapa salah ketik tetap dikenali, dan salah ketiknya masuk "Perlu dicek".
    const kind = !vals.length ? "kosong" : nums / vals.length >= 0.6 ? "angka" : "teks";
    return { name, kind, filled: vals.length, empty: t.rows.length - vals.length, distinct: new Set(vals.map((v) => String(v).trim().toLowerCase())).size };
  });
  const numberCols = columns.filter((c) => c.kind === "angka" && !ID_COLUMN.test(c.name.trim()));
  const numbers: NumberStats[] = numberCols.map((c) => {
    const i = t.header.indexOf(c.name);
    const nums = t.rows.map((r) => parseNumber(r[i] ?? null)).filter((n): n is number => n !== null);
    const sum = nums.reduce((a, b) => a + b, 0);
    return { column: c.name, count: nums.length, sum: round(sum, 4), avg: nums.length ? round(sum / nums.length, 2) : 0, min: nums.length ? Math.min(...nums) : 0, max: nums.length ? Math.max(...nums) : 0 };
  });
  const groupable = columns.filter(
    (c) => c.kind === "teks" && c.distinct >= 2 && c.distinct <= Math.min(20, Math.max(2, Math.floor(t.rows.length / 2))) && c.filled >= t.rows.length * 0.8,
  );
  const by = groupable.find((c) => GROUP_HINT.test(c.name)) ?? groupable.sort((a, b) => a.distinct - b.distinct)[0];
  let group: TableProfile["group"] = null;
  if (by) {
    // Paling banyak dua kolom angka, utamakan yang biasanya bermakna dijumlah (total, omzet, nilai).
    const main = [...numberCols.filter((c) => MAIN_HINT.test(c.name)), ...numberCols.filter((c) => !MAIN_HINT.test(c.name))].slice(0, 2);
    const r = queryTable(t, {
      groupBy: [by.name],
      aggregate: [{ fn: "count" }, ...main.flatMap((m) => [{ fn: "sum" as const, column: m.name }, { fn: "avg" as const, column: m.name }])],
      sort: [{ column: "Jumlah baris", dir: "desc" }],
      limit: 50,
    });
    group = { by: by.name, header: r.header, rows: r.rows };
  }
  const issues: TableProfile["issues"] = [];
  for (const c of numberCols) {
    const i = t.header.indexOf(c.name);
    t.rows.forEach((r, n) => {
      const v = r[i] ?? null;
      if (issues.length >= 50) return;
      if (v === null) issues.push({ row: n + 2, column: c.name, value: null, problem: "kosong" });
      else if (parseNumber(v) === null) issues.push({ row: n + 2, column: c.name, value: v, problem: "bukan angka" });
    });
  }
  return { sheet: t.sheet, sheets: t.sheets, rows: t.rows.length, columns, numbers, group, issues };
}

const fmt = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n);

/** Ringkasan singkat dalam Bahasa Indonesia sehari-hari (untuk layar, chat, dan prompt). */
export function profileText(p: TableProfile): string {
  const lines = [`${fmt(p.rows)} baris data di lembar "${p.sheet}" (${p.columns.length} kolom: ${p.columns.map((c) => c.name).join(", ")}).`];
  for (const n of p.numbers.slice(0, 6)) {
    lines.push(`- ${n.column}: total ${fmt(n.sum)}, rata-rata ${fmt(n.avg)}, terkecil ${fmt(n.min)}, terbesar ${fmt(n.max)} (${fmt(n.count)} angka).`);
  }
  if (p.group) {
    lines.push(`Per ${p.group.by}:`);
    for (const r of p.group.rows.slice(0, 8)) {
      lines.push(`- ${r[0] ?? "(kosong)"}: ${p.group.header.slice(1).map((h, i) => `${h} ${typeof r[i + 1] === "number" ? fmt(r[i + 1] as number) : "-"}`).join(", ")}`);
    }
  }
  lines.push(p.issues.length ? `Perlu dicek: ${p.issues.length}${p.issues.length >= 50 ? "+" : ""} sel kosong atau bukan angka (lihat lembar "Perlu dicek").` : "Tidak ada sel angka yang kosong atau salah ketik.");
  return lines.join("\n");
}

/** Lembar-lembar berkas hasil ringkasan otomatis. */
export function profileSheets(p: TableProfile): Sheet[] {
  const out: Sheet[] = [
    {
      name: "Ringkasan",
      rows: [
        ["Kolom", "Banyak angka", "Total", "Rata-rata", "Terkecil", "Terbesar"],
        ...p.numbers.map((n) => [n.column, n.count, n.sum, n.avg, n.min, n.max] as Cell[]),
        [],
        ["Jumlah baris data", p.rows],
        ["Lembar", p.sheet],
      ],
    },
  ];
  if (p.group) out.push({ name: `Per ${p.group.by}`, rows: [p.group.header, ...p.group.rows] });
  out.push({
    name: "Perlu dicek",
    rows: [["Baris", "Kolom", "Isi", "Masalah"], ...p.issues.map((i) => [i.row, i.column, i.value, i.problem] as Cell[])],
  });
  return out;
}

/* ---------------- tulis CSV / XLSX ---------------- */

/** Satu sel CSV. Teks yang diawali = + - @ diberi tanda kutip tunggal supaya tidak dijalankan sebagai rumus. */
export function csvField(c: Cell): string {
  if (c === null) return "";
  if (typeof c === "number" || typeof c === "boolean") return String(c);
  let s = c;
  if (/^[=+\-@\t\r]/.test(s) && parseNumber(s) === null) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Cell[][]): string {
  return "﻿" + rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

const XML_BAD = /[^\x09\x0a\x0d\x20-퟿-�\u{10000}-\u{10ffff}]/gu;
const xml = (s: string) => s.replace(XML_BAD, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function sheetName(raw: string, used: Set<string>): string {
  let base = raw.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Lembar";
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 27)} (${n})`;
  used.add(name.toLowerCase());
  return name;
}

/** Buku kerja .xlsx minimal (teks dan angka, baris pertama tebal). Teks tidak pernah menjadi rumus. */
export function writeXlsx(sheets: Sheet[]): Uint8Array {
  if (!sheets.length) throw new TableError("Tidak ada lembar untuk ditulis.");
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ),
  };
  sheets.forEach((s, si) => {
    const rows = s.rows.slice(0, MAX_TABLE_ROWS + 1);
    const body = rows
      .map((r, ri) => {
        const cells = r
          .slice(0, MAX_TABLE_COLS)
          .map((c, ci) => {
            if (c === null || c === undefined) return "";
            const ref = `${colName(ci)}${ri + 1}`;
            const st = ri === 0 ? ' s="1"' : "";
            if (typeof c === "number" && Number.isFinite(c)) return `<c r="${ref}"${st}><v>${c}</v></c>`;
            if (typeof c === "boolean") return `<c r="${ref}"${st} t="b"><v>${c ? 1 : 0}</v></c>`;
            return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${xml(String(c))}</t></is></c>`;
          })
          .join("");
        return `<row r="${ri + 1}">${cells}</row>`;
      })
      .join("");
    files[`xl/worksheets/sheet${si + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`,
    );
  });
  return zipSync(files, { level: 6 });
}
