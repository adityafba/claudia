import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { paths, assertId } from "./paths.js";
import { type DB, audit } from "./db.js";
import { personaDir } from "./persona/store.js";

const TEXT_EXT = new Set([".md", ".txt", ".csv", ".json", ".yaml", ".yml", ".html", ".htm"]);
const MAX_BYTES = 50 * 1024 * 1024;

export function knowledgeDir(personaId: string | "shared"): string {
  return personaId === "shared" ? paths().sharedKnowledge : path.join(personaDir(personaId), "knowledge");
}

function safeName(name: string): string {
  const base = path.basename(name).normalize("NFKC").replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  if (!base || base === "." || base === "..") throw new Error("Nama file tidak valid.");
  return base.slice(0, 180);
}

/** Ambil teks dari dokumen: teks biasa langsung, PDF lewat pdftotext, Office lewat textutil (macOS). */
export function extractText(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (TEXT_EXT.has(ext)) return fs.readFileSync(file, "utf8");
  if (ext === ".pdf") {
    const r = spawnSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return r.stdout;
  }
  if ([".docx", ".doc", ".rtf", ".odt", ".pages"].includes(ext) && process.platform === "darwin") {
    const r = spawnSync("textutil", ["-convert", "txt", "-stdout", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return r.stdout;
  }
  return "";
}

export function addKnowledge(db: DB, personaId: string | "shared", fileName: string, data: Buffer, note?: string): { path: string; indexed: boolean } {
  if (personaId !== "shared") assertId(personaId, "persona");
  if (data.length > MAX_BYTES) throw new Error("File terlalu besar (maks 50 MB).");
  const dir = knowledgeDir(personaId);
  fs.mkdirSync(dir, { recursive: true });
  const name = safeName(fileName);
  const full = path.join(dir, name);
  fs.writeFileSync(full, data);
  const text = extractText(full);
  indexDoc(db, personaId, full, name, text);
  appendIndex(dir, name, note);
  audit(db, "owner", "knowledge.add", `${personaId}/${name}`);
  return { path: full, indexed: text.length > 0 };
}

function indexDoc(db: DB, personaId: string, full: string, title: string, text: string): void {
  db.prepare("DELETE FROM knowledge_fts WHERE path = ?").run(full);
  db.prepare("INSERT INTO knowledge_fts(persona_id, path, title, body) VALUES (?,?,?,?)").run(personaId, full, title, text.slice(0, 2_000_000));
}

function appendIndex(dir: string, name: string, note?: string): void {
  const idx = path.join(dir, "INDEX.md");
  const line = `- [${name}](./${encodeURI(name)})${note ? ` — ${note.replace(/\n/g, " ")}` : ""}\n`;
  const cur = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Knowledge\n\n";
  if (!cur.includes(`[${name}]`)) fs.writeFileSync(idx, cur.endsWith("\n") ? cur + line : cur + "\n" + line);
}

export function listKnowledge(personaId: string | "shared"): { name: string; size: number; modified: string }[] {
  const dir = knowledgeDir(personaId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name !== "INDEX.md")
    .map((d) => {
      const st = fs.statSync(path.join(dir, d.name));
      return { name: d.name, size: st.size, modified: st.mtime.toISOString() };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function removeKnowledge(db: DB, personaId: string | "shared", name: string): void {
  const full = path.join(knowledgeDir(personaId), safeName(name));
  if (fs.existsSync(full)) fs.unlinkSync(full);
  db.prepare("DELETE FROM knowledge_fts WHERE path = ?").run(full);
  audit(db, "owner", "knowledge.remove", `${personaId}/${name}`);
}

/** Pecah kueri bebas menjadi term FTS5 berkutip (aman dari sintaks FTS), maksimal 12 term. */
export function ftsTerms(query: string): string[] {
  return query
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1)
    .slice(0, 12)
    .map((t) => `"${t.replace(/"/g, "")}"*`);
}

/** Cari knowledge persona + shared. Kueri dibersihkan agar aman untuk sintaks FTS5. */
export function searchKnowledge(db: DB, personaId: string, query: string, limit = 8): { title: string; path: string; snippet: string }[] {
  const terms = ftsTerms(query);
  if (terms.length === 0) return [];
  return db
    .prepare(
      `SELECT title, path, snippet(knowledge_fts, 3, '«', '»', ' … ', 24) AS snippet
       FROM knowledge_fts WHERE knowledge_fts MATCH ? AND persona_id IN (?, 'shared')
       ORDER BY rank LIMIT ?`,
    )
    .all(terms.join(" OR "), personaId, limit) as { title: string; path: string; snippet: string }[];
}

/** Bangun ulang indeks dari file di disk (dipakai doctor --fix dan restore). */
export function reindexAll(db: DB, personaIds: string[]): number {
  db.exec("DELETE FROM knowledge_fts");
  let n = 0;
  for (const pid of ["shared", ...personaIds]) {
    for (const f of listKnowledge(pid)) {
      const full = path.join(knowledgeDir(pid), f.name);
      indexDoc(db, pid, full, f.name, extractText(full));
      n++;
    }
  }
  return n;
}
