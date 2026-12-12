import fs from "node:fs";
import path from "node:path";
import { paths, ensureDirs, writeFileAtomic } from "./paths.js";
import { loadOrCreateConfig, type Config } from "./config.js";
import { openDb, type DB } from "./db.js";
import { listPersonaIds, loadPersona, syncPersonaToDb, personaDir } from "./persona/store.js";
import { purgeCustomerSecrets } from "./inbox/cleanup.js";
import { toCron } from "./schedule.js";
import { logger } from "./log.js";

/**
 * Siapkan folder data, konfigurasi, database, dan profil pemilik.
 * Idempoten: aman dijalankan berulang kali tanpa menimpa data yang sudah ada.
 */
export function initHome(): { config: Config; db: DB; created: boolean } {
  const p = paths();
  const created = !fs.existsSync(p.config);
  ensureDirs(p);
  const config = loadOrCreateConfig(p.config);
  const db = openDb(p.db);
  const profile = path.join(p.shared, "profile.md");
  if (!fs.existsSync(profile)) {
    writeFileAtomic(
      profile,
      `# Profil pemilik\n\nDipakai oleh semua persona. Isi atau ubah lewat web UI (Pengaturan) atau interview.\n\n- Nama: ${config.owner.name || "(belum diisi)"}\n- Zona waktu: ${config.timezone}\n`,
    );
  }
  resyncPersonas(db);
  return { config, db, created };
}

/** Muat ulang semua persona dari disk ke database. Persona rusak dilaporkan, tidak menghentikan yang lain. */
export function resyncPersonas(db: DB): { ok: string[]; failed: { id: string; error: string }[] } {
  const ok: string[] = [];
  const failed: { id: string; error: string }[] = [];
  // There is no separate persona-delete command: removed folders are reconciled here at startup or /api/resync.
  const inboxPersonas = db.prepare("SELECT DISTINCT persona_id FROM customer_connections").all() as { persona_id: string }[];
  for (const { persona_id: id } of inboxPersonas) {
    if (fs.existsSync(personaDir(id))) continue;
    try {
      purgeCustomerSecrets(db, id);
    } catch (e) {
      failed.push({ id, error: (e as Error).message });
      logger().warn({ persona: id }, "rahasia kotak masuk persona yang dihapus belum dibersihkan");
    }
  }
  for (const id of listPersonaIds()) {
    try {
      syncPersonaToDb(db, loadPersona(id), toCron);
      ok.push(id);
    } catch (e) {
      failed.push({ id, error: (e as Error).message });
      logger().warn({ persona: id, err: (e as Error).message }, "persona gagal dimuat");
    }
  }
  return { ok, failed };
}
