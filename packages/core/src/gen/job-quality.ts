/**
 * Pemeriksaan mutu job hasil ekstraksi wawancara: apakah prompt cukup konkret untuk dijalankan tanpa ditunggui
 * (masukan, langkah, format keluaran, tujuan laporan, titik approval), jadwal untuk tugas berulang,
 * dan profil browser untuk pekerjaan di situs berlogin. Murni heuristik — tidak memanggil Claude.
 */
import type { PersonaSpec } from "../persona/schema.js";

type Job = PersonaSpec["jobs"][number];

export interface JobIssue {
  id: string;
  issues: string[];
}

export const MIN_PROMPT_CHARS = 160;

const STEPS_RE = /(^|\n)\s*(\d+[.)]|[-•*])\s+\S/g;
const INPUT_RE = /(masukan|sumber|ambil dari|dari (seller center|sistem|inbox|folder|spreadsheet|knowledge|email|situs))/i;
const OUTPUT_RE = /(keluaran|format|tabel|csv|ringkasan|daftar|laporan|draf)/i;
const REPORT_RE = /(laporkan|kirim(kan)? (ringkasan(nya)? )?ke pemilik|ke pemilik|simpan (di|ke) |hasil\/)/i;
const RECURRING_RE = /\b(harian|mingguan|bulanan|setiap (hari|pagi|sore|malam|minggu|senin|selasa|rabu|kamis|jumat|sabtu|bulan)|tiap (hari|minggu|bulan|pagi|malam)|rutin)\b/i;
const RISKY_RE = /\b(kirim|balas|posting|publikasi|unggah|submit|input nilai|ubah harga|ubah stok|hapus|bayar|transfer|batalkan|merge|deploy|push)\b/i;
const APPROVAL_MENTION_RE = /(approval|persetujuan|disetujui|izin pemilik|setelah disetujui|minta izin)/i;

function steps(prompt: string): number {
  return [...prompt.matchAll(STEPS_RE)].length;
}

/** Daftar masalah per job. `onlyIds` membatasi pemeriksaan (mis. hanya job dari ekstraksi, bukan bawaan pack). */
export function assessJobs(spec: PersonaSpec, onlyIds?: Set<string>): JobIssue[] {
  const out: JobIssue[] = [];
  for (const j of spec.jobs) {
    if (onlyIds && !onlyIds.has(j.id)) continue;
    const issues = assessJob(j, spec);
    if (issues.length) out.push({ id: j.id, issues });
  }
  return out;
}

export function assessJob(j: Job, spec: Pick<PersonaSpec, "browser_profiles">): string[] {
  const p = j.prompt ?? "";
  const issues: string[] = [];
  if (p.length < MIN_PROMPT_CHARS) issues.push(`prompt terlalu singkat (${p.length} karakter, minimal ${MIN_PROMPT_CHARS})`);
  if (steps(p) < 2) issues.push("belum ada langkah bernomor");
  if (!INPUT_RE.test(p)) issues.push("belum menyebut masukan/sumber data");
  if (!OUTPUT_RE.test(p)) issues.push("belum menyebut format keluaran");
  if (!REPORT_RE.test(p)) issues.push("belum menyebut ke mana hasil dilaporkan/disimpan");
  if (j.trigger === "manual" && RECURRING_RE.test(`${j.title} ${p}`)) issues.push("tugas berulang tetapi tanpa jadwal (trigger schedule)");
  if (RISKY_RE.test(p) && j.approval === "none") issues.push('aksi keluar (kirim/ubah/hapus) tetapi approval "none"');
  if (RISKY_RE.test(p) && j.approval !== "none" && !APPROVAL_MENTION_RE.test(p)) issues.push("belum menyebut titik approval sebelum aksi keluar");
  const text = `${j.title} ${p}`.toLowerCase();
  for (const b of spec.browser_profiles) {
    const mentioned = text.includes(b.id.toLowerCase()) || text.includes(b.label.toLowerCase());
    if (mentioned && !j.requires_profiles.includes(b.id)) issues.push(`menyebut situs "${b.label}" tetapi requires_profiles tidak memuat "${b.id}"`);
  }
  return issues;
}

/** Prompt perbaikan sekali jalan untuk job yang lemah. */
export function jobFixPrompt(spec: PersonaSpec, weak: JobIssue[]): string {
  const jobs = spec.jobs.filter((j) => weak.some((w) => w.id === j.id));
  return `Perbaiki job berikut agar bisa dijalankan tanpa ditunggui.

KONTEKS PERSONA: ${spec.name} — ${spec.summary || "-"}
Profil browser yang ada (id: label): ${spec.browser_profiles.map((b) => `${b.id}: ${b.label}`).join(", ") || "(tidak ada)"}
Agent yang ada: ${spec.agents.map((a) => a.id).join(", ") || "(tidak ada)"}
Tujuan laporan: ${spec.report_to.join(", ") || "pemilik"}

MASALAH PER JOB:
${weak.map((w) => `- ${w.id}: ${w.issues.join("; ")}`).join("\n")}

JOB SAAT INI (JSON):
${JSON.stringify(jobs, null, 2)}

Setiap prompt job wajib memuat, dalam Bahasa Indonesia yang jelas:
Masukan: dari mana data diambil.
Langkah: minimal dua langkah bernomor.
Keluaran: format hasil (tabel/CSV/ringkasan) dan nama file bila disimpan di hasil/.
Laporkan ke pemilik (atau tujuan laporan di atas).
Titik approval: sebutkan bahwa kirim/ubah/hapus hanya setelah disetujui, dan approval "required" untuk aksi keluar.
Tugas berulang memakai trigger "schedule" dengan jadwal seperti "setiap hari 08:00" atau "Senin 07:00".
Pekerjaan di situs berlogin wajib mencantumkan id profilnya di requires_profiles (hanya id yang ada).
Jangan mengubah id job. Keluarkan HANYA JSON {"jobs": [...]} berisi job yang diperbaiki.`;
}
