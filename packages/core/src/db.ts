import fs from "node:fs";
import path from "node:path";
import { paths } from "./paths.js";

// node:sqlite masih ditandai experimental di Node 22; sembunyikan peringatannya saja.
const origEmit = process.emitWarning;
process.emitWarning = function (warning: string | Error, ...rest: unknown[]) {
  const msg = typeof warning === "string" ? warning : warning?.message;
  if (msg && msg.includes("SQLite is an experimental feature")) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (origEmit as any).call(process, warning, ...rest);
} as typeof process.emitWarning;

const { DatabaseSync } = await import("node:sqlite");
export type DB = InstanceType<typeof DatabaseSync>;

/**
 * Migrasi bernomor. JANGAN mengubah migrasi lama; selalu tambah yang baru.
 * Setiap migrasi dijalankan di dalam transaksi bersama pencatatan versinya.
 */
export const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE personas (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE jobs (
        id TEXT NOT NULL,
        persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('schedule','manual','chat','event','system')),
        cron TEXT,
        schedule_text TEXT,
        agent TEXT,
        prompt TEXT NOT NULL,
        approval_mode TEXT NOT NULL DEFAULT 'policy' CHECK (approval_mode IN ('policy','none','required')),
        timeout_sec INTEGER,
        retryable INTEGER NOT NULL DEFAULT 1,
        skip_if_missed INTEGER NOT NULL DEFAULT 0,
        respect_working_hours INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 50,
        requires_profiles TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_scheduled_at TEXT,
        PRIMARY KEY (persona_id, id)
      );

      CREATE TABLE runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
        job_id TEXT,
        source TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        phase TEXT NOT NULL DEFAULT 'normal' CHECK (phase IN ('normal','approved','dry')),
        priority INTEGER NOT NULL DEFAULT 50,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        not_before TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        session_id TEXT,
        resume_session_id TEXT,
        parent_run_id INTEGER REFERENCES runs(id),
        chat_ref TEXT,
        pid INTEGER,
        started_at TEXT,
        finished_at TEXT,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        cost_usd REAL DEFAULT 0,
        result_text TEXT,
        error TEXT,
        log_path TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX runs_status ON runs(status, not_before, priority);
      CREATE INDEX runs_persona ON runs(persona_id, created_at);

      CREATE TABLE approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        persona_id TEXT NOT NULL,
        idem_key TEXT NOT NULL UNIQUE,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        preview_json TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','executed','uncertain')),
        decided_by TEXT,
        note TEXT,
        decided_at TEXT,
        expires_at TEXT NOT NULL,
        executed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX approvals_status ON approvals(status);

      CREATE TABLE chats (
        channel TEXT NOT NULL,
        sender TEXT NOT NULL,
        persona_id TEXT,
        session_id TEXT,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (channel, sender)
      );

      CREATE TABLE browser_profiles (
        id TEXT PRIMARY KEY,
        persona_id TEXT,
        label TEXT NOT NULL,
        login_url TEXT NOT NULL,
        check_url TEXT,
        logged_out_pattern TEXT,
        sensitive INTEGER NOT NULL DEFAULT 1,
        session_status TEXT NOT NULL DEFAULT 'unknown' CHECK (session_status IN ('unknown','active','expired','error')),
        checked_at TEXT
      );

      CREATE TABLE addons (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        persona_ids TEXT NOT NULL DEFAULT '[]',
        settings_json TEXT NOT NULL DEFAULT '{}',
        last_test_ok INTEGER,
        last_test_at TEXT,
        installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE interviews (
        id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        role_pack TEXT NOT NULL,
        stage INTEGER NOT NULL DEFAULT 1,
        session_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','generating','done','failed')),
        summaries_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE interview_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
        content TEXT NOT NULL,
        stage INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE VIRTUAL TABLE knowledge_fts USING fts5(persona_id UNINDEXED, path UNINDEXED, title, body);

      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        object TEXT,
        detail TEXT
      );

      CREATE TABLE kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    // Multi-akun Claude (ADR-10). Tanpa kolom rahasia: token tetap dikelola Claude Code di Keychain.
    sql: `
      CREATE TABLE claude_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        email TEXT,
        org_uuid TEXT,
        home TEXT NOT NULL,
        order_idx INTEGER NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0,
        cooldown_until TEXT,
        signed_out_at TEXT,
        last_ok_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX claude_accounts_label ON claude_accounts(label);
      ALTER TABLE runs ADD COLUMN account_id TEXT;
      CREATE INDEX runs_account ON runs(account_id, status);
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE hooks (
        persona_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        rotated_at TEXT,
        PRIMARY KEY (persona_id, job_id)
      );
      CREATE TABLE hook_deliveries (
        id INTEGER PRIMARY KEY,
        persona_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        delivery_key TEXT,
        received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        status TEXT NOT NULL CHECK (status IN ('accepted','duplicate','rejected','limited','filtered')),
        run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL,
        UNIQUE(persona_id, job_id, delivery_key)
      );
      CREATE INDEX hook_deliveries_recent ON hook_deliveries(persona_id, job_id, received_at);
    `,
  },
  {
    version: 4,
    // Wawancara mendalam (J2): status slot, perkiraan kelengkapan, peran Claudia, dan cadangan "ubah jawaban terakhir".
    // Kolom terpisah dari summaries_json supaya kontrak ringkasan per babak (dibaca web & CLI) tidak berubah.
    sql: `ALTER TABLE interviews ADD COLUMN state_json TEXT NOT NULL DEFAULT '{}';`,
  },
  {
    version: 5,
    // Ingatan (Fase K, ADR-13). Teks yang dilupakan dikosongkan; barisnya tinggal sebagai jejak audit tanpa isi.
    sql: `
      CREATE TABLE memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL CHECK (scope IN ('owner','persona')),
        persona_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('fakta','preferensi','keputusan','jejak')),
        text TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif','usulan')),
        pinned INTEGER NOT NULL DEFAULT 0,
        job_id TEXT,
        run_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        forgotten_at TEXT,
        CHECK ((scope = 'owner') = (persona_id IS NULL))
      );
      CREATE INDEX memories_persona ON memories(persona_id, kind, created_at);
      CREATE INDEX memories_job ON memories(persona_id, job_id, created_at);
      CREATE VIRTUAL TABLE memories_fts USING fts5(text);
    `,
  },
  {
    version: 6,
    // Fase T: identitas tujuan disimpan di Keychain; database dan audit hanya memuat hash/masker.
    sql: `
      CREATE TABLE customer_connections (
        id TEXT PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
        channel TEXT NOT NULL CHECK(channel IN ('whatsapp-cloud','telegram-customer','test')),
        enabled INTEGER NOT NULL DEFAULT 0, phone_number_id TEXT, created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX customer_phone ON customer_connections(channel, phone_number_id) WHERE phone_number_id IS NOT NULL;
      CREATE TABLE customer_conversations (
        id INTEGER PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES customer_connections(id), channel TEXT NOT NULL,
        customer_hash TEXT NOT NULL, customer_mask TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
        updated_at TEXT NOT NULL, UNIQUE(connection_id, customer_hash)
      );
      CREATE INDEX customer_persona ON customer_conversations(persona_id, updated_at);
      CREATE TABLE customer_messages (
        id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES customer_conversations(id),
        direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')), channel TEXT NOT NULL,
        external_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL,
        received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE(conversation_id, direction, external_id)
      );
      CREATE TABLE customer_runs (
        run_id INTEGER PRIMARY KEY REFERENCES runs(id), conversation_id INTEGER NOT NULL REFERENCES customer_conversations(id),
        message_id INTEGER NOT NULL REFERENCES customer_messages(id)
      );
      CREATE TABLE customer_drafts (
        id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES customer_conversations(id),
        message_id INTEGER NOT NULL REFERENCES customer_messages(id), run_id INTEGER NOT NULL UNIQUE REFERENCES runs(id),
        text TEXT NOT NULL, approval_id INTEGER UNIQUE REFERENCES approvals(id),
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending','approved','rejected','expired','sent','uncertain')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE orders (
        id INTEGER PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
        date TEXT NOT NULL, order_id TEXT NOT NULL, product TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty > 0),
        price REAL NOT NULL CHECK(price >= 0), status TEXT NOT NULL, marketplace TEXT NOT NULL,
        line_key TEXT NOT NULL, UNIQUE(persona_id, marketplace, order_id, line_key)
      );
      CREATE INDEX orders_summary ON orders(persona_id, date, status);
    `,
  },
  {
    // Versi 6 dipakai Fase T, yang digabung lebih dulu.
    version: 7,
    // Jelajah sekali izin (Fase R, ADR-16). Di approvals: stasiun yang kliknya diminta (JSON; NULL = approval aksi biasa).
    // Di runs: stasiun yang kliknya SUDAH disetujui untuk run itu (JSON; NULL = run biasa). Fase run tetap `normal`.
    sql: `
      ALTER TABLE approvals ADD COLUMN browse_profiles TEXT;
      ALTER TABLE runs ADD COLUMN browse_profiles TEXT;
    `,
  },
];

export function openDb(file = paths().db): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  migrate(db);
  return db;
}

/** Buka database TANPA menjalankan migrasi (untuk membaca versi skema sebelum migrasi, mis. uji pembaruan). */
export function openDbNoMigrate(file: string): DB {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000;");
  return db;
}

export function schemaVersion(db: DB): number {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const row = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as { v: number | null } | undefined;
  return row?.v ?? 0;
}

export function migrate(db: DB): number {
  const current = schemaVersion(db);
  let applied = 0;
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    tx(db, () => {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(m.version, new Date().toISOString());
    });
    applied++;
  }
  return applied;
}

const txDepth = new WeakMap<object, number>();

/**
 * Jalankan fungsi di dalam transaksi IMMEDIATE (rollback bila error).
 * Re-entrant: panggilan bersarang ikut transaksi terluar.
 */
export function tx<T>(db: DB, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  if (depth > 0) {
    txDepth.set(db, depth + 1);
    try {
      return fn();
    } finally {
      txDepth.set(db, depth);
    }
  }
  db.exec("BEGIN IMMEDIATE");
  txDepth.set(db, 1);
  const pending: (() => void)[] = [];
  afterCommitQueue.set(db, pending);
  let committed = false;
  try {
    const out = fn();
    db.exec("COMMIT");
    committed = true;
    return out;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* sudah rollback */
    }
    throw e;
  } finally {
    txDepth.set(db, 0);
    afterCommitQueue.delete(db);
    if (committed) for (const f of pending) f();
  }
}

const afterCommitQueue = new WeakMap<object, (() => void)[]>();

/**
 * Jalankan `fn` setelah transaksi yang sedang berjalan berhasil di-commit (dibuang bila rollback).
 * Di luar transaksi, `fn` langsung dijalankan.
 */
export function afterCommit(db: DB, fn: () => void): void {
  const q = (txDepth.get(db) ?? 0) > 0 ? afterCommitQueue.get(db) : undefined;
  if (q) q.push(fn);
  else fn();
}

export function nowIso(d = new Date()): string {
  return d.toISOString();
}

export function audit(db: DB, actor: string, action: string, object?: string, detail?: unknown): void {
  db.prepare("INSERT INTO audit_log(actor, action, object, detail) VALUES (?,?,?,?)").run(
    actor,
    action,
    object ?? null,
    detail === undefined ? null : typeof detail === "string" ? detail : JSON.stringify(detail),
  );
}

export function kvGet(db: DB, key: string): string | undefined {
  const r = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value;
}

export function kvSet(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function kvDel(db: DB, key: string): void {
  db.prepare("DELETE FROM kv WHERE key = ?").run(key);
}

/** Cek integritas database (dipakai doctor dan saat daemon start). */
export function integrityOk(db: DB): boolean {
  const r = db.prepare("PRAGMA quick_check").get() as Record<string, string> | undefined;
  return !!r && Object.values(r)[0] === "ok";
}
