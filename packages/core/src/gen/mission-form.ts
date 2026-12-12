/**
 * Formulir misi sederhana ("Ajari lagi" tanpa wawancara): apa, kapan, dari mana, perlu izin atau tidak.
 * Deterministik — tidak memanggil Claude — dan selalu menghasilkan kontrak misi yang lengkap.
 */
import type { DB } from "../db.js";
import { audit } from "../db.js";
import { loadPersona } from "../persona/store.js";
import type { JobSpec } from "../persona/schema.js";
import { toCron } from "../schedule.js";
import { writePersona } from "./generate.js";

export interface MissionForm {
  /** apa yang harus dikerjakan */
  what: string;
  /** kapan, mis. "setiap hari 08:00" atau "Senin 07:00"; kosong = dijalankan manual */
  when?: string;
  /** dari mana datanya: berkas, folder, atau alamat halaman */
  source: string;
  /** perlu izin sebelum mengirim/mengubah apa pun */
  needsApproval: boolean;
  title?: string;
}

function slug(s: string): string {
  return (
    s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "misi"
  );
}

export function missionFromForm(form: MissionForm, takenIds: Set<string>): JobSpec {
  const what = form.what.trim();
  const source = form.source.trim();
  if (what.length < 5) throw new Error("Tulis apa yang harus dikerjakan (minimal 5 huruf).");
  if (source.length < 3) throw new Error("Tulis dari mana datanya (berkas, folder, atau alamat halaman).");
  const when = form.when?.trim() || "";
  if (when) {
    try {
      toCron(when);
    } catch {
      throw new Error('Jadwal belum dikenali. Contoh: "setiap hari 08:00", "Senin 07:00", "hari kerja 17:00".');
    }
  }
  const title = (form.title?.trim() || what).slice(0, 80);
  let id = slug(title);
  for (let i = 2; takenIds.has(id); i++) id = `${slug(title).slice(0, 36)}-${i}`;
  return {
    id,
    title,
    trigger: when ? "schedule" : "manual",
    ...(when ? { schedule: when } : {}),
    prompt: what,
    contract: {
      sources: [source],
      steps: [what, "Periksa hasilnya dan tandai hal yang perlu keputusan pemilik"],
      output: "Ringkasan singkat berpoin untuk pemilik",
      recipient: "pemilik",
      approval_points: form.needsApproval ? ["sebelum mengirim, mengubah, atau menghapus apa pun"] : [],
      on_failure: "Berhenti dan laporkan ke pemilik bagian yang tidak bisa diakses atau datanya kosong",
    },
    approval: form.needsApproval ? "required" : "policy",
    retryable: true,
    skip_if_missed: false,
    respect_working_hours: true,
    priority: 50,
    requires_profiles: [],
    enabled: true,
  };
}

/** Tambahkan misi dari formulir ke persona (lewat writePersona: validasi + commit git). */
export function addMissionFromForm(db: DB, personaId: string, form: MissionForm): JobSpec {
  const spec = loadPersona(personaId);
  const job = missionFromForm(form, new Set(spec.jobs.map((j) => j.id)));
  writePersona(db, { ...spec, jobs: [...spec.jobs, job] }, { message: `Tambah misi ${job.id} dari formulir` });
  audit(db, "owner", "mission.form", personaId, { job: job.id });
  return job;
}
