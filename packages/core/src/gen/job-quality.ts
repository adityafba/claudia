/**
 * Pemeriksaan mutu job hasil ekstraksi wawancara: apakah prompt cukup konkret untuk dijalankan tanpa ditunggui
 * (kontrak misi: sumber, langkah, keluaran, penerima, titik izin, bila gagal), jadwal untuk tugas berulang,
 * dan profil browser untuk pekerjaan di situs berlogin. Murni heuristik — tidak memanggil Claude.
 */
import type { PersonaSpec } from "../persona/schema.js";

type Job = PersonaSpec["jobs"][number];

export interface JobIssue {
  id: string;
  issues: string[];
}

const RECURRING_RE = /\b(harian|mingguan|bulanan|setiap (hari|pagi|sore|malam|minggu|senin|selasa|rabu|kamis|jumat|sabtu|bulan)|tiap (hari|minggu|bulan|pagi|malam)|rutin)\b/i;
const RISKY_RE = /\b(kirim|balas|posting|publikasi|unggah|submit|input nilai|ubah harga|ubah stok|hapus|bayar|transfer|batalkan|merge|deploy|push)\b/i;
const VAGUE_SOURCE_RE = /^(data|sumber( data)?|internet|file|berkas|dokumen|sistem|situs|web|catatan|-)$/i;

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

/** true bila job sama sekali tidak bisa dijalankan tanpa ditunggui (tanpa kontrak misi). */
export function lacksContract(issues: string[]): boolean {
  return issues.some((i) => i.startsWith("kontrak misi belum ada"));
}

export function assessJob(j: Job, spec: Pick<PersonaSpec, "browser_profiles">): string[] {
  const issues: string[] = [];
  const c = j.contract;
  if (!c) {
    issues.push("kontrak misi belum ada (sumber data, langkah, keluaran, penerima, titik izin, bila gagal)");
  } else {
    const vague = c.sources.filter((s) => VAGUE_SOURCE_RE.test(s.trim()) || s.trim().length < 6);
    if (vague.length) issues.push(`sumber data terlalu umum: ${vague.join(", ")} (sebutkan berkas, folder, atau URL persis)`);
    if (c.steps.length < 2) issues.push("langkah kurang dari dua");
  }
  const text = `${j.title} ${j.prompt} ${c ? [...c.steps, c.output].join(" ") : ""}`;
  if (j.trigger === "manual" && RECURRING_RE.test(`${j.title} ${j.prompt}`)) issues.push("tugas berulang tetapi tanpa jadwal (trigger schedule)");
  if (RISKY_RE.test(text) && j.approval === "none") issues.push('aksi keluar (kirim/ubah/hapus) tetapi approval "none"');
  if (c && RISKY_RE.test(text) && c.approval_points.length === 0) issues.push("ada aksi keluar tetapi titik izin (approval_points) kosong");
  const lower = `${text} ${c?.sources.join(" ") ?? ""}`.toLowerCase();
  for (const b of spec.browser_profiles) {
    const mentioned = lower.includes(b.id.toLowerCase()) || lower.includes(b.label.toLowerCase());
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

Setiap job wajib punya "contract" yang lengkap, dalam Bahasa Indonesia yang jelas:
{"sources": [berkas/folder/URL persis, mis. "knowledge/rekap-nilai.xlsx" atau "https://seller.shopee.co.id/portal/sale"],
 "steps": [minimal dua langkah konkret],
 "output": bentuk keluaran (tabel/CSV/ringkasan, nama file bila disimpan di hasil/),
 "recipient": penerima hasil (mis. "pemilik lewat Telegram"),
 "approval_points": [aksi yang wajib izin dulu; kosong hanya bila tidak ada aksi keluar],
 "on_failure": apa yang dilakukan bila sumber tidak terjangkau atau data kosong}
"prompt" berisi tujuan misi dalam satu-dua kalimat. Aksi keluar memakai approval "required".
Tugas berulang memakai trigger "schedule" dengan jadwal seperti "setiap hari 08:00" atau "Senin 07:00".
Pekerjaan di situs berlogin wajib mencantumkan id profilnya di requires_profiles (hanya id yang ada).
Jangan mengubah id job. Keluarkan HANYA JSON {"jobs": [...]} berisi job yang diperbaiki.`;
}
