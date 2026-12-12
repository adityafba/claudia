import fs from "node:fs";
import path from "node:path";
import { paths, writeFileAtomic } from "./paths.js";

/**
 * Manifest instalasi: daftar apa saja yang DITAMBAH atau DIUBAH installer (dan `claudia plugins` /
 * `claudia service install`) di Mac ini, supaya `claudia uninstall --bersih` bisa mengembalikan
 * keadaan semula tanpa menyentuh apa pun yang sudah ada sebelum Claudia.
 *
 * Tata letak file sengaja satu entri per baris (dibagi dengan `manifest_add` di install.sh, yang
 * menambah entri dengan bash murni sebelum Node terpasang):
 *
 *   {"version":1,"entries":[
 *   {"kind":"brew_formula","value":"git","at":"…"}
 *   ,{"kind":"pmset","value":"sleep","prev":"c:1","at":"…"}
 *   ]}
 *
 * Urutan kunci: kind, value, lalu kunci lain, `at` terakhir. Entri unik per (kind, value); entri
 * pertama menang, jadi nilai "prev" asli tidak hilang saat installer dijalankan ulang.
 */
export interface ManifestEntry {
  kind: ManifestKind | string;
  value: string;
  prev?: string;
  at?: string;
  [key: string]: string | undefined;
}

export type ManifestKind =
  | "xcode_clt" | "homebrew" | "brew_formula" | "brew_cask"
  | "zprofile_line" | "fnm_node" | "fnm_default" | "claude_code"
  | "claude_marketplace" | "claude_plugin" | "pmset" | "tailscale_serve"
  | "shim" | "launch_agent" | "new_file" | "new_dir" | "new_cache";

export const MANIFEST_FILE = ".install-manifest.json";

export function manifestPath(home = paths().home): string {
  return path.join(home, MANIFEST_FILE);
}

/** null = tidak ada manifest (instalasi lama atau belum terpasang lewat install.sh). */
export function readManifest(file = manifestPath()): ManifestEntry[] | null {
  if (!fs.existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`Manifest instalasi rusak: ${file}. Periksa isinya atau hapus agar dipakai cara lama.`);
  }
  const entries = (data as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) throw new Error(`Manifest instalasi tidak dikenali: ${file}.`);
  return entries.filter(
    (e): e is ManifestEntry => !!e && typeof e === "object" && typeof (e as ManifestEntry).kind === "string" && typeof (e as ManifestEntry).value === "string",
  );
}

function serialize(e: ManifestEntry): string {
  const { kind, value, at, ...rest } = e;
  const ordered: Record<string, string> = { kind, value };
  for (const [k, v] of Object.entries(rest)) if (typeof v === "string") ordered[k] = v;
  if (at) ordered.at = at;
  return JSON.stringify(ordered);
}

export function writeManifest(entries: ManifestEntry[], file = manifestPath()): void {
  const body = entries.map((e, i) => (i === 0 ? "" : ",") + serialize(e)).join("\n");
  writeFileAtomic(file, `{"version":1,"entries":[\n${body}${body ? "\n" : ""}]}\n`, 0o600);
  fs.chmodSync(file, 0o600);
}

/** Tambah entri jika (kind, value) belum ada. Mengembalikan true jika ditambahkan. */
export function addManifestEntry(entry: ManifestEntry, file = manifestPath()): boolean {
  const entries = readManifest(file) ?? [];
  if (entries.some((e) => e.kind === entry.kind && e.value === entry.value)) return false;
  entries.push({ ...entry, at: entry.at ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z") });
  writeManifest(entries, file);
  return true;
}
