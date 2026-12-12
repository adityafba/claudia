/**
 * Membaca di stasiun sensitif tanpa melepas pagar (Fase R, ADR-16): peta halaman ("Halaman yang sering dibuka") dan
 * jelajah sekali izin. Semua perubahan lewat writePersona() (invarian 4); pagarnya sendiri ada di policy.ts.
 */
import { type DB, audit } from "./db.js";
import { listPersonaIds, loadPersona } from "./persona/store.js";
import { stationPageProblem, StationPageSchema, type JobSpec, type PersonaSpec, type StationPage } from "./persona/schema.js";
import { writePersona } from "./gen/generate.js";
import { browserServerName } from "./policy.js";

/** Penjelasan untuk pemilik (Pengaturan → Keamanan dan doctor). Satu sumber; jangan menjanjikan lebih dari kodenya. */
export const STATION_READING = {
  title: "Membaca di stasiun sensitif",
  intro:
    "Di stasiun sensitif (bawaan untuk situs berlogin), Claudia boleh melihat halaman tetapi tidak boleh mengklik, mengetik, " +
    "atau mengisi form tanpa izinmu. Banyak situs butuh klik hanya untuk membuka menu, jadi ada dua jalan tengah. " +
    "Keduanya tidak melepas penjagaan.",
  options: [
    {
      id: "peta",
      title: "Halaman yang sering dibuka",
      text:
        "Di layar Stasiun, tempel alamat halaman yang sering kamu buka, misalnya rekap nilai atau daftar pesanan. " +
        "Claudia membuka alamat itu langsung, tanpa klik dan tanpa izin tambahan. Ini pilihan paling aman; pakai bila alamatnya tetap.",
    },
    {
      id: "jelajah",
      title: "Izinkan klik untuk membuka menu (tanpa mengisi form)",
      text:
        "Nyalakan di misinya. Setiap kali misi itu jalan, Claudia bertanya satu kali. Kalau kamu setujui, ia boleh mengklik menu, " +
        "tautan, dan tab di stasiun itu untuk satu kali jalan. Mengetik, menekan tombol keyboard, mengisi form, mengunggah berkas, dan menjawab kotak " +
        "konfirmasi tetap terkunci, pencarian web dimatikan, dan setiap klik dicatat.",
    },
  ],
  limit:
    'Batasnya: satu klik tetap bisa memicu aksi di situs, misalnya tautan "Hapus" atau tombol "Simpan" pada form yang sudah terisi. ' +
    "Claudia diperintahkan tidak menyentuhnya, tetapi itu bukan jaminan. Aksi yang mengirim atau mengubah data tetap menunggu Keputusanmu seperti biasa.",
} as const;

export interface StationReadingRow {
  personaId: string;
  personaName: string;
  stationId: string;
  label: string;
  /** jumlah alamat di "Halaman yang sering dibuka" */
  pages: number;
  /** misi yang memakai stasiun ini */
  missions: number;
  /** judul misi yang diizinkan klik (masih bertanya tiap jalan) */
  browseMissions: string[];
}

/** Keadaan tiap stasiun sensitif: punya halaman langsung, punya misi berizin klik, atau belum keduanya. */
export function stationReadingRows(): StationReadingRow[] {
  const out: StationReadingRow[] = [];
  for (const id of listPersonaIds()) {
    let p: PersonaSpec;
    try {
      p = loadPersona(id);
    } catch {
      continue; // persona rusak dilaporkan doctor di tempat lain
    }
    for (const s of p.browser_profiles.filter((b) => b.sensitive)) {
      const jobs = p.jobs.filter((j) => j.requires_profiles.includes(s.id));
      out.push({
        personaId: p.id,
        personaName: p.name,
        stationId: s.id,
        label: s.label,
        pages: s.pages.length,
        missions: jobs.length,
        browseMissions: jobs.filter((j) => j.browse_clicks && j.approval !== "none").map((j) => j.title),
      });
    }
  }
  return out;
}

/** Daftar halaman tiap stasiun persona, untuk tool MCP `station_pages`. */
export function stationPagesFor(persona: PersonaSpec): { id: string; label: string; server: string; sensitive: boolean; pages: StationPage[] }[] {
  return persona.browser_profiles.map((b) => ({ id: b.id, label: b.label, server: browserServerName(b.id), sensitive: b.sensitive, pages: b.pages }));
}

/** Nama bawaan dari alamat: bagian terakhir jalurnya, atau nama situsnya. */
function pageNameFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop();
    const text = last ? decodeURIComponent(last).replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[-_+]+/g, " ").trim() : "";
    return (text ? text.charAt(0).toUpperCase() + text.slice(1) : u.host).slice(0, 80);
  } catch {
    return "Halaman";
  }
}

function stationOf(spec: PersonaSpec, stationId: string) {
  const station = spec.browser_profiles.find((b) => b.id === stationId);
  if (!station) throw new Error(`Stasiun "${stationId}" tidak ada di persona ini.`);
  return station;
}

/** Pemilik menempel alamat di layar Stasiun. Alamat di luar situs stasiun ditolak dengan alasan yang bisa dibaca. */
export function addStationPage(db: DB, personaId: string, stationId: string, input: { url: string; name?: string }): StationPage {
  const spec = loadPersona(personaId);
  const station = stationOf(spec, stationId);
  const url = input.url.trim();
  const problem = stationPageProblem(station, url);
  if (problem) {
    throw new Error(`Alamat belum bisa disimpan: ${problem}. Tempel alamat halaman di ${station.label} yang biasa kamu buka setelah login.`);
  }
  if (station.pages.some((p) => p.url === url)) throw new Error("Alamat ini sudah ada di daftar.");
  const parsed = StationPageSchema.safeParse({ name: input.name?.trim() || pageNameFromUrl(url), url });
  if (!parsed.success) throw new Error(`Alamat belum bisa disimpan: ${parsed.error.issues[0]?.message ?? "isi tidak valid"}.`);
  station.pages = [...station.pages, parsed.data];
  writePersona(db, spec, { message: `Tambah halaman ${station.id}: ${parsed.data.name}` });
  audit(db, "owner", "station.page_add", `${personaId}/${stationId}`, parsed.data);
  return parsed.data;
}

export function removeStationPage(db: DB, personaId: string, stationId: string, url: string): void {
  const spec = loadPersona(personaId);
  const station = stationOf(spec, stationId);
  if (!station.pages.some((p) => p.url === url)) throw new Error("Halaman itu tidak ada di daftar.");
  station.pages = station.pages.filter((p) => p.url !== url);
  writePersona(db, spec, { message: `Hapus halaman ${station.id}` });
  audit(db, "owner", "station.page_remove", `${personaId}/${stationId}`, { url });
}

/**
 * Nyalakan/matikan "Izinkan klik untuk membuka menu" pada satu misi. Saat menyalakan, misi harus menunjuk minimal satu
 * stasiun sensitif: `stationId` menambahkannya ke `requires_profiles` bila belum ada.
 */
export function setMissionBrowse(db: DB, personaId: string, jobId: string, enabled: boolean, stationId?: string): JobSpec {
  const spec = loadPersona(personaId);
  const job = spec.jobs.find((j) => j.id === jobId);
  if (!job) throw new Error("Misi tidak ditemukan.");
  if (enabled) {
    if (stationId) {
      stationOf(spec, stationId);
      if (!job.requires_profiles.includes(stationId)) job.requires_profiles = [...job.requires_profiles, stationId];
    }
    const sensitive = spec.browser_profiles.filter((b) => b.sensitive && job.requires_profiles.includes(b.id));
    if (!sensitive.length) throw new Error("Pilih dulu stasiun sensitif yang dipakai misi ini. Di stasiun biasa klik memang sudah boleh.");
    if (job.approval === "none") throw new Error("Misi ini sudah berjalan tanpa izin, jadi klik memang sudah terbuka. Tidak ada yang perlu dinyalakan.");
    job.browse_clicks = true;
  } else {
    delete job.browse_clicks;
  }
  writePersona(db, spec, { message: `${enabled ? "Izinkan" : "Cabut izin"} klik menu untuk misi ${job.id}` });
  audit(db, "owner", enabled ? "mission.browse_on" : "mission.browse_off", `${personaId}/${jobId}`, { stations: job.requires_profiles });
  return job;
}
