/**
 * Nilai pertama dalam 10 menit (Fase Q, A4): di akhir wizard pemilik mengunggah Excel/CSV (atau memilih contoh dari
 * role pack). Claudia menyimpannya di Arsip, langsung menghitung ringkasan pasti di kode (tanpa Claude), menulis
 * berkas hasil, lalu menjalankan misi pertama (kontrak misi J2) atas berkas itu — tanpa login situs.
 */
import fs from "node:fs";
import path from "node:path";
import { type DB, audit } from "./db.js";
import { loadPersona } from "./persona/store.js";
import { jobRunPrompt, type JobSpec, type PersonaSpec } from "./persona/schema.js";
import { getRolePack, rolePacksDir } from "./gen/rolepacks.js";
import { addKnowledge } from "./knowledge.js";
import { enqueueRun, FILE_TRIAL_SOURCE } from "./runs/repo.js";
import { listProfiles } from "./browser.js";
import { writeOutput, recordRunOutput } from "./outputs.js";
import { profileSheets, profileTable, profileText, readTable, TableError, type TableProfile } from "./table/index.js";

export const FIRST_FILE_MAX_BYTES = 15 * 1024 * 1024;
const FIRST_EXT = [".xlsx", ".csv", ".tsv"];

export interface SampleInfo {
  id: string;
  label: string;
  description: string;
  file: string;
}

/** Berkas contoh role pack (folder `role-packs/<pack>/contoh/`). */
export function listSamples(packId: string): SampleInfo[] {
  let pack;
  try {
    pack = getRolePack(packId);
  } catch {
    return [];
  }
  return pack.samples
    .map((s) => ({ ...s, path: path.join(rolePacksDir(), pack.id, "contoh", s.file) }))
    .filter((s) => fs.existsSync(s.path))
    .map(({ id, label, description, file }) => ({ id, label, description, file }));
}

const FILE_HINT = /\.(xlsx|csv|tsv)\b|excel|spreadsheet|tabel|rekap|ekspor|export|daftar|knowledge\/|berkas|file/i;

/**
 * Misi pertama: pilihan wawancara (`first_mission`) bila ada; selain itu job aktif yang sumbernya berkas/tabel dan
 * tidak butuh login situs, lalu job aktif mana pun. Tanpa job → uji tetap berjalan tanpa kontrak misi.
 */
export function firstMissionFor(spec: PersonaSpec): JobSpec | undefined {
  if (spec.first_mission) {
    const j = spec.jobs.find((x) => x.id === spec.first_mission);
    if (j) return j;
  }
  const text = (j: JobSpec) => `${j.title} ${j.prompt} ${j.contract?.sources.join(" ") ?? ""}`;
  const score = (j: JobSpec) =>
    (j.enabled ? 4 : 0) + (FILE_HINT.test(text(j)) ? 2 : 0) + (j.requires_profiles.length ? 0 : 1) + (j.contract ? 1 : 0);
  return spec.jobs
    .filter((j) => j.trigger !== "event")
    .slice()
    .sort((a, b) => score(b) - score(a))[0];
}

export interface FirstMissionInfo {
  mission: { id: string; title: string; output: string | null } | null;
  samples: Omit<SampleInfo, "file">[];
  stations: { id: string; label: string; status: string }[];
}

export function firstMissionInfo(db: DB, personaId: string): FirstMissionInfo {
  const spec = loadPersona(personaId);
  const m = firstMissionFor(spec);
  const rows = listProfiles(db).filter((p) => p.persona_id === personaId);
  return {
    mission: m ? { id: m.id, title: m.title, output: m.contract?.output ?? null } : null,
    samples: listSamples(spec.role_pack).map(({ id, label, description }) => ({ id, label, description })),
    stations: spec.browser_profiles.map((b) => ({ id: b.id, label: b.label, status: rows.find((r) => r.id === b.id)?.session_status ?? "unknown" })),
  };
}

export type FirstMissionInput = { name: string; data: Buffer } | { sample: string };

export interface FirstMissionStart {
  runId: number;
  /** nama berkas di Arsip */
  file: string;
  mission: { id: string; title: string } | null;
  /** ringkasan pasti yang langsung bisa ditampilkan */
  summary: string;
  profile: TableProfile;
  /** berkas hasil yang sudah ditulis (folder hasil/) */
  outputs: string[];
}

function slugBase(name: string): string {
  return (
    path
      .basename(name, path.extname(name))
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "berkas"
  );
}

/** Prompt run uji pertama: kontrak misi + sumber data diganti berkas pemilik + ringkasan pasti dari kode. */
export function firstMissionPrompt(mission: JobSpec | undefined, file: string, summary: string, outputs: string[]): string {
  return `[UJI BERKAS] Uji pertama dengan berkas milik pemilik.

${mission ? `MISI PERTAMA: ${mission.title}\n${jobRunPrompt(mission)}` : "MISI PERTAMA: rangkum isi berkas dan temukan hal yang paling berguna bagi pemilik."}

UNTUK UJI INI sumber datanya HANYA berkas Arsip "knowledge/${file}". Jangan membuka situs, browser, atau web.
Langkah:
1. Lihat kolom dan beberapa baris dengan mcp__claudia__table_read (file: "knowledge/${file}").
2. Hitung dengan mcp__claudia__table_query (saring, kelompok, jumlah, rata-rata, bobot, huruf mutu). Jangan menghitung di kepala.
3. Bila misi menghasilkan tabel (mis. nilai akhir per mahasiswa, rekap per produk), simpan dengan mcp__claudia__table_write sebagai .xlsx.
4. Akhiri dengan ringkasan untuk pemilik: paling banyak 10 baris, bahasa sehari-hari, sebut angka penting, hal yang perlu dicek, dan satu saran langkah berikutnya.
Jangan mengirim pesan atau mengubah apa pun di luar komputer ini.

RINGKASAN PASTI YANG SUDAH DIHITUNG CLAUDIA (dari kode, boleh dipakai dan dirujuk):
${summary}

Berkas hasil yang sudah ada: ${outputs.map((o) => `hasil/${o}`).join(", ")}`;
}

/**
 * Mulai uji pertama. Berkas disimpan di Arsip (terbaca untuk AI, seperti unggahan Arsip biasa), ringkasan pasti dan
 * berkas hasil ditulis sebelum Claude bekerja, lalu satu run sumber "file" diantre dengan prioritas tinggi.
 */
export async function startFirstMission(db: DB, personaId: string, input: FirstMissionInput): Promise<FirstMissionStart> {
  const spec = loadPersona(personaId);
  let name: string;
  let data: Buffer;
  if ("sample" in input) {
    const pack = getRolePack(spec.role_pack);
    const s = pack.samples.find((x) => x.id === input.sample);
    const file = s ? path.join(rolePacksDir(), pack.id, "contoh", s.file) : "";
    if (!s || !fs.existsSync(file)) throw new TableError("Contoh berkas tidak ditemukan.");
    name = `contoh-${s.file}`;
    data = fs.readFileSync(file);
  } else {
    name = input.name;
    data = input.data;
    const ext = path.extname(name).toLowerCase();
    if (ext === ".xls") throw new TableError("Berkas .xls (Excel lama) belum bisa dibaca. Buka di Excel lalu simpan sebagai .xlsx.");
    if (!FIRST_EXT.includes(ext)) throw new TableError("Pilih berkas Excel (.xlsx) atau CSV.");
    if (!data.length) throw new TableError("Berkasnya kosong.");
    if (data.length > FIRST_FILE_MAX_BYTES) throw new TableError("Berkas terlalu besar untuk uji pertama (maks 15 MB).");
  }
  const saved = addKnowledge(db, personaId, name, data, "Berkas uji pertama");
  const stored = path.basename(saved.path);
  const table = await readTable(saved.path);
  if (!table.rows.length) throw new TableError("Tabelnya belum berisi data. Pastikan baris pertama judul kolom dan baris berikutnya isi.");
  const profile = profileTable(table);
  const summary = profileText(profile);
  const mission = firstMissionFor(spec);
  const out = writeOutput(db, personaId, `${slugBase(stored)}-ringkasan.xlsx`, profileSheets(profile), { actor: "owner" });
  const run = enqueueRun(db, {
    personaId,
    jobId: mission?.id ?? null,
    source: FILE_TRIAL_SOURCE,
    phase: "normal",
    priority: 80,
    maxRetries: 1,
    prompt: firstMissionPrompt(mission, stored, summary, [out.name]),
  });
  recordRunOutput(db, run.id, out.name);
  audit(db, "owner", "first_mission.start", personaId, { run: run.id, file: stored, mission: mission?.id ?? null, rows: profile.rows });
  return { runId: run.id, file: stored, mission: mission ? { id: mission.id, title: mission.title } : null, summary, profile, outputs: [out.name] };
}
