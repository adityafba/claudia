import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { z } from "zod";
import { appRoot, paths, ID_PATTERN } from "./paths.js";
import { type DB, nowIso, audit } from "./db.js";
import { secrets, secretKeys } from "./secrets.js";

const FieldSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]+$/),
  label: z.string(),
  type: z.enum(["text", "secret", "select", "url", "cli-login"]),
  options: z.array(z.string()).optional(),
  default: z.string().optional(),
  help: z.string().optional(),
  /** kondisi sederhana: "auth == subscription" */
  when: z.string().optional(),
  /** untuk cli-login: perintah login resmi yang dijalankan */
  command: z.array(z.string()).optional(),
  required: z.boolean().default(true),
});

export const AddonManifestSchema = z.object({
  id: z.string().regex(ID_PATTERN),
  name: z.string(),
  version: z.string().default("0.1.0"),
  description: z.string(),
  category: z.string().default("lainnya"),
  cost_note: z.string().optional(),
  permissions: z.array(z.string()).default([]),
  requires: z.array(FieldSchema).default([]),
  installs: z
    .object({
      /** server MCP: perintah + argumen; {{field}} diganti nilai isian, rahasia lewat env */
      mcp: z
        .object({
          command: z.string(),
          args: z.array(z.string()).default([]),
          env: z.record(z.string()).default({}),
        })
        .optional(),
      /** skill yang disalin ke persona (relatif terhadap folder add-on) */
      skills: z.array(z.string()).default([]),
    })
    .default({}),
  /** skrip uji koneksi (relatif); harus exit 0 bila berhasil */
  test: z.array(z.string()).optional(),
});

export type AddonManifest = z.infer<typeof AddonManifestSchema> & { dir: string; builtin: boolean };
export type AddonField = z.infer<typeof FieldSchema>;

export function addonDirs(): { dir: string; builtin: boolean }[] {
  return [
    { dir: path.join(appRoot(), "addons"), builtin: true },
    { dir: paths().addons, builtin: false },
  ];
}

export function listAddonManifests(): AddonManifest[] {
  const out = new Map<string, AddonManifest>();
  for (const { dir, builtin } of addonDirs()) {
    if (!fs.existsSync(dir)) continue;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const file = path.join(dir, d.name, "addon.yaml");
      if (!fs.existsSync(file)) continue;
      try {
        const m = AddonManifestSchema.parse(YAML.parse(fs.readFileSync(file, "utf8")));
        out.set(m.id, { ...m, dir: path.join(dir, d.name), builtin });
      } catch {
        // manifest rusak dilewati; doctor yang melaporkan
      }
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getAddonManifest(id: string): AddonManifest {
  const m = listAddonManifests().find((x) => x.id === id);
  if (!m) throw new Error(`Add-on "${id}" tidak ditemukan.`);
  return m;
}

export interface AddonRow {
  id: string;
  version: string;
  enabled: number;
  persona_ids: string;
  settings_json: string;
  last_test_ok: number | null;
  last_test_at: string | null;
}

export function getAddonRow(db: DB, id: string): AddonRow | undefined {
  return db.prepare("SELECT * FROM addons WHERE id = ?").get(id) as AddonRow | undefined;
}

function fieldActive(f: AddonField, values: Record<string, string>): boolean {
  if (!f.when) return true;
  const m = f.when.match(/^\s*([a-z0-9_]+)\s*==\s*([\w.-]+)\s*$/);
  if (!m) return true;
  return values[m[1]!] === m[2];
}

/**
 * Simpan isian koneksi add-on. Nilai bertipe secret masuk Keychain;
 * nilai lain disimpan di database (bukan di folder persona).
 */
export function configureAddon(db: DB, id: string, values: Record<string, string>, personaIds: string[]): void {
  const m = getAddonManifest(id);
  const settings: Record<string, string> = {};
  const merged: Record<string, string> = {};
  for (const f of m.requires) merged[f.key] = values[f.key] ?? f.default ?? "";
  for (const f of m.requires) {
    if (!fieldActive(f, merged)) continue;
    const v = merged[f.key] ?? "";
    if (f.type === "cli-login") continue;
    const alreadyStored = f.type === "secret" && !v && !!secrets().get(secretKeys.addon(id, f.key));
    if (f.required && !v && !alreadyStored) throw new Error(`Isian "${f.label}" wajib diisi.`);
    if (f.type === "select" && f.options && v && !f.options.includes(v)) {
      throw new Error(`Pilihan "${v}" tidak tersedia untuk ${f.label}.`);
    }
    if (f.type === "secret") {
      if (v) secrets().set(secretKeys.addon(id, f.key), v);
    } else {
      settings[f.key] = v;
    }
  }
  db.prepare(
    `INSERT INTO addons(id, version, enabled, persona_ids, settings_json) VALUES (?,?,1,?,?)
     ON CONFLICT(id) DO UPDATE SET version=excluded.version, enabled=1, persona_ids=excluded.persona_ids, settings_json=excluded.settings_json`,
  ).run(id, m.version, JSON.stringify(personaIds), JSON.stringify(settings));
  audit(db, "owner", "addon.configure", id, { personaIds });
}

export function disableAddon(db: DB, id: string, purgeSecrets = false): void {
  db.prepare("UPDATE addons SET enabled = 0 WHERE id = ?").run(id);
  if (purgeSecrets) {
    const m = getAddonManifest(id);
    for (const f of m.requires) if (f.type === "secret") secrets().delete(secretKeys.addon(id, f.key));
  }
  audit(db, "owner", "addon.disable", id, { purgeSecrets });
}

/** Nilai lengkap (isian + rahasia) untuk dipakai saat runtime. Tidak pernah ditulis ke disk. */
export function addonRuntimeValues(db: DB, id: string): Record<string, string> {
  const m = getAddonManifest(id);
  const row = getAddonRow(db, id);
  const settings = row ? (JSON.parse(row.settings_json) as Record<string, string>) : {};
  const out: Record<string, string> = { ...settings };
  for (const f of m.requires) {
    if (f.type === "secret") {
      const v = secrets().get(secretKeys.addon(id, f.key));
      if (v) out[f.key] = v;
    }
  }
  return out;
}

export function enabledAddonsFor(db: DB, personaId: string): string[] {
  const rows = db.prepare("SELECT id, persona_ids FROM addons WHERE enabled = 1").all() as { id: string; persona_ids: string }[];
  return rows.filter((r) => (JSON.parse(r.persona_ids) as string[]).includes(personaId)).map((r) => r.id);
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_, k: string) => values[k] ?? "");
}

/** Definisi server MCP add-on untuk konfigurasi per-run (rahasia masuk lewat env). */
export function addonMcpServer(db: DB, id: string): { command: string; args: string[]; env: Record<string, string> } | null {
  const m = getAddonManifest(id);
  if (!m.installs.mcp) return null;
  const values = { ...addonRuntimeValues(db, id), node: process.execPath, app_root: appRoot(), addon_dir: m.dir };
  const resolveRel = (s: string) => (s.startsWith("./") ? path.join(m.dir, s.slice(2)) : s);
  return {
    command: resolveRel(fill(m.installs.mcp.command, values)),
    args: m.installs.mcp.args.map((a) => resolveRel(fill(a, values))),
    env: Object.fromEntries(Object.entries(m.installs.mcp.env).map(([k, v]) => [k, fill(v, values)])),
  };
}

/** Jalankan uji koneksi add-on. Nilai dikirim lewat env CLAUDIA_ADDON_<KEY>. */
export function testAddon(db: DB, id: string, timeoutMs = 60_000): { ok: boolean; output: string } {
  const m = getAddonManifest(id);
  if (!m.test || m.test.length === 0) {
    const ok = true;
    db.prepare("UPDATE addons SET last_test_ok = ?, last_test_at = ? WHERE id = ?").run(1, nowIso(), id);
    return { ok, output: "Add-on ini tidak punya uji koneksi." };
  }
  const values = addonRuntimeValues(db, id);
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  for (const [k, v] of Object.entries(values)) env[`CLAUDIA_ADDON_${k.toUpperCase()}`] = v;
  const [cmd, ...args] = m.test.map((s) => (s.startsWith("./") ? path.join(m.dir, s.slice(2)) : s));
  const r = spawnSync(cmd!, args, { cwd: m.dir, env, encoding: "utf8", timeout: timeoutMs });
  const ok = r.status === 0;
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? r.error.message : ""}`.trim().slice(-2000);
  db.prepare("UPDATE addons SET last_test_ok = ?, last_test_at = ? WHERE id = ?").run(ok ? 1 : 0, nowIso(), id);
  return { ok, output: output || (ok ? "Koneksi berhasil." : "Uji koneksi gagal tanpa pesan.") };
}

/** Perintah login CLI resmi (untuk isian bertipe cli-login), dijalankan di Terminal oleh pemilik. */
export function addonLoginCommand(id: string, values: Record<string, string>): string[] | null {
  const m = getAddonManifest(id);
  for (const f of m.requires) {
    if (f.type === "cli-login" && fieldActive(f, values) && f.command) return f.command.map((c) => fill(c, values));
  }
  return null;
}
