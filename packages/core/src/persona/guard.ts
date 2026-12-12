import fs from "node:fs";
import path from "node:path";
import { paths, assertId } from "../paths.js";
import { type DB, kvGet, kvSet, audit } from "../db.js";
import { notifier } from "../notify.js";
import { logger } from "../log.js";
import { gitAvailable, isRepo, pgit, headCommit } from "./git.js";

/**
 * Berkas yang menentukan izin dan perilaku persona. Agent tidak boleh mengubahnya; perubahan sah hanya lewat
 * writePersona() (web UI, CLI, wawancara). Dipakai untuk aturan tolak tulis (policy.ts) dan penjaga di bawah.
 */
export const PERSONA_CONFIG_PATHS = [
  "persona.yaml",
  "policy.yaml",
  "rules",
  ".claude",
  ".mcp.json",
  "CLAUDE.md",
  "CLAUDE.local.md",
  ".gitignore",
] as const;

const anchorKey = (id: string) => `persona.commit.${id}`;

function dirOf(id: string): string {
  return path.join(paths().personas, assertId(id, "persona"));
}

/** Commit terakhir yang dibuat Claudia sendiri untuk persona ini (disimpan di database, di luar jangkauan agent). */
export function trustedCommit(db: DB, id: string): string | null {
  return kvGet(db, anchorKey(id)) || null;
}

/** Catat HEAD sekarang sebagai versi tepercaya. Hanya dipanggil setelah Claudia sendiri menulis + commit. */
export function anchorPersona(db: DB, id: string): string | null {
  const head = headCommit(dirOf(id));
  if (head) kvSet(db, anchorKey(id), head);
  return head;
}

/** true bila `commit` ada di riwayat versi tepercaya persona ini (bukan commit lepas buatan pihak lain). */
export function inTrustedHistory(db: DB, id: string, commit: string): boolean {
  const trusted = trustedCommit(db, id);
  if (!trusted || !/^[0-9a-f]{4,64}$/.test(commit)) return false;
  return pgit(dirOf(id), ["merge-base", "--is-ancestor", commit, trusted]).ok;
}

export interface GuardResult {
  /** true bila ada commit tepercaya dan berkas aturan di disk sudah sama dengannya */
  verified: boolean;
  /** berkas aturan yang berubah di luar Claudia dan sudah dikembalikan */
  changed: string[];
  /** folder salinan perubahan yang dibuang */
  quarantine?: string;
  /** tidak bisa dipulihkan; persona tidak boleh dipakai sampai pemilik bertindak */
  error?: string;
}

export interface GuardContext {
  when: "start" | "end" | "write" | "check";
  runId?: number;
}

interface Entry {
  code: string;
  rel: string;
}

function statusEntries(dir: string): Entry[] | null {
  const r = pgit(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--", ...PERSONA_CONFIG_PATHS]);
  if (!r.ok) return null;
  const parts = r.stdout.split("\0").filter(Boolean);
  const out: Entry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i]!.slice(0, 2);
    const rel = parts[i]!.slice(3);
    // .DS_Store dibuat Finder saat pemilik membuka folder; bukan perubahan aturan.
    if (path.basename(rel) !== ".DS_Store") out.push({ code, rel });
    // Rename/copy membawa satu path tambahan (asal) setelahnya.
    if (code.includes("R") || code.includes("C")) i++;
  }
  return out;
}

export interface PersonaInspection {
  /** ok = sama dengan versi tepercaya; changed = ada berkas aturan yang berbeda; no-history = tidak ada versi tepercaya */
  state: "ok" | "changed" | "no-history";
  files: string[];
}

/** Periksa tanpa mengubah apa pun (dipakai doctor). Pemulihan dilakukan guardPersona(). */
export function inspectPersona(db: DB, id: string): PersonaInspection {
  const dir = dirOf(id);
  const head = headCommit(dir);
  if (!head) return { state: "no-history", files: [] };
  const trusted = trustedCommit(db, id) ?? head;
  const files = head === trusted ? [] : [".git (riwayat berbeda dari versi tepercaya)"];
  for (const e of statusEntries(dir) ?? []) files.push(e.rel.replace(/\/$/, ""));
  return { state: files.length ? "changed" : "ok", files };
}

function inside(dir: string, rel: string): string | null {
  const full = path.resolve(dir, rel);
  return full.startsWith(dir + path.sep) ? full : null;
}

/**
 * Pastikan berkas aturan persona sama dengan versi terakhir yang ditulis writePersona().
 * Bila berbeda (agent menulisnya, sesi interaktif, atau suntingan tangan): salin perubahan ke karantina,
 * kembalikan dari commit tepercaya, catat `persona.tampered`, beri tahu pemilik. Nilai yang berubah tidak pernah dipakai.
 */
export function guardPersona(db: DB, id: string, ctx: GuardContext): GuardResult {
  const dir = dirOf(id);
  let trusted = trustedCommit(db, id);
  const fatal = (error: string): GuardResult => {
    audit(db, actorOf(ctx), "persona.guard_failed", id, { when: ctx.when, error });
    return { verified: false, changed: [], error };
  };

  if (!gitAvailable() || !isRepo(dir)) {
    if (trusted) return fatal(`Riwayat persona "${id}" hilang, jadi aturannya tidak bisa dipastikan asli. Pulihkan dari cadangan, atau jalankan: claudia persona terapkan ${id}`);
    return { verified: false, changed: [] };
  }

  const head = headCommit(dir);
  if (!trusted) {
    // Persona dari versi lama, belum punya jangkar: percayai commit yang ada sekali ini.
    if (!head) return { verified: false, changed: [] };
    trusted = head;
    kvSet(db, anchorKey(id), head);
    audit(db, "system", "persona.anchored", id, { commit: head, reason: "pertama" });
  }
  // HEAD yang sama dengan jangkar berarti commit-nya ada; pemeriksaan objek hanya perlu bila berbeda.
  if (head !== trusted && !pgit(dir, ["cat-file", "-e", `${trusted}^{commit}`]).ok) {
    return fatal(`Versi tepercaya persona "${id}" tidak ditemukan di riwayatnya. Pulihkan dari cadangan, atau jalankan: claudia persona terapkan ${id}`);
  }

  const changed: string[] = [];
  if (head !== trusted) {
    // Commit yang bukan buatan Claudia tidak pernah dipercaya, walau turunan versi tepercaya: agent yang diberi
    // pola Bash bisa menjalankan git sendiri. Riwayat dimundurkan ke versi tepercaya; isi berkasnya dipulihkan di bawah.
    // (Database dipulihkan ke cadangan yang lebih lama dari folder persona juga jatuh ke sini; pemilik menerapkan
    // ulang versi barunya dengan `claudia persona terapkan`.)
    if (!pgit(dir, ["reset", "-q", trusted]).ok) return fatal(`Riwayat persona "${id}" diubah dan tidak bisa dikembalikan. Pulihkan dari cadangan.`);
    changed.push(".git (riwayat dikembalikan ke versi tepercaya)");
  }

  const entries = statusEntries(dir);
  if (!entries) return fatal(`Berkas aturan persona "${id}" tidak bisa diperiksa.`);
  let quarantine: string | undefined;
  if (entries.length) {
    quarantine = path.join(paths().quarantine, id, new Date().toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(quarantine, { recursive: true, mode: 0o700 });
    const tracked: string[] = [];
    for (const e of entries) {
      const full = inside(dir, e.rel);
      if (!full) continue;
      const keep = path.join(quarantine, e.rel);
      const untracked = e.code === "??" || e.code === "!!";
      try {
        if (fs.existsSync(full)) {
          fs.mkdirSync(path.dirname(keep), { recursive: true });
          if (untracked) fs.renameSync(full, keep);
          else fs.cpSync(full, keep, { recursive: true });
        }
      } catch (err) {
        logger().warn({ persona: id, file: e.rel, err: (err as Error).message }, "gagal menyalin ke karantina");
        if (untracked) fs.rmSync(full, { recursive: true, force: true });
      }
      if (!untracked) tracked.push(e.rel);
      changed.push(e.rel.replace(/\/$/, ""));
    }
    if (tracked.length && !pgit(dir, ["checkout", "-q", trusted, "--", ...tracked]).ok) {
      return fatal(`Berkas aturan persona "${id}" berubah dan tidak bisa dikembalikan. Pulihkan dari cadangan.`);
    }
    const left = statusEntries(dir);
    if (!left || left.length) return fatal(`Berkas aturan persona "${id}" masih berbeda dari versi tepercaya setelah dipulihkan.`);
  }

  if (changed.length) {
    audit(db, actorOf(ctx), "persona.tampered", id, { when: ctx.when, files: changed, quarantine: quarantine ?? null, restored: trusted });
    logger().warn({ persona: id, when: ctx.when, files: changed }, "berkas aturan persona berubah di luar Claudia; dikembalikan");
    const list = changed.slice(0, 5).join(", ") + (changed.length > 5 ? `, dan ${changed.length - 5} lainnya` : "");
    const where = ctx.when === "end" && ctx.runId ? `saat run #${ctx.runId} berjalan` : "di luar Claudia";
    void notifier.owner(
      `⚠️ Berkas aturan persona "${id}" berubah ${where} (${list}). ` +
        "Claudia mengembalikannya ke versi terakhir yang kamu simpan dan tidak memakai perubahan itu." +
        (quarantine ? ` Salinan perubahannya ada di ${quarantine}.` : "") +
        " Jika perubahan itu memang dari kamu, ulangi lewat halaman Persona.",
    );
  }
  return { verified: true, changed, quarantine: changed.length ? quarantine : undefined };
}

function actorOf(ctx: GuardContext): string {
  return ctx.runId ? `run:${ctx.runId}` : "system";
}
