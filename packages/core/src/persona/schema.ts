import { z } from "zod";
import { ID_PATTERN } from "../paths.js";

const id = z.string().regex(ID_PATTERN, "gunakan huruf kecil, angka, dan tanda minus");

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export const WorkingHoursSchema = z.object({
  days: z.array(z.enum(DAYS)).min(1).default(["mon", "tue", "wed", "thu", "fri"]),
  start: z.string().regex(/^\d{2}:\d{2}$/).default("07:00"),
  end: z.string().regex(/^\d{2}:\d{2}$/).default("17:00"),
});

export const AgentSpecSchema = z.object({
  id,
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  /** profil browser yang boleh dipakai agent ini */
  profiles: z.array(id).default([]),
});

export const SkillSpecSchema = z.object({
  id,
  name: z.string(),
  description: z.string(),
  body: z.string(),
});

/**
 * Kontrak misi: apa yang harus diketahui agar misi bisa jalan tanpa ditunggui.
 * Wajib untuk misi hasil wawancara (ditegakkan di generator); opsional di skema agar persona lama tetap valid.
 */
export const MissionContractSchema = z.object({
  sources: z.array(z.string().min(3)).min(1, "sebutkan minimal satu sumber data"),
  steps: z.array(z.string().min(3)).min(2, "minimal dua langkah"),
  output: z.string().min(3, "bentuk keluaran wajib diisi"),
  recipient: z.string().min(2, "penerima hasil wajib diisi"),
  approval_points: z.array(z.string()).default([]),
  on_failure: z.string().min(3, "langkah bila gagal wajib diisi"),
});
export type MissionContract = z.infer<typeof MissionContractSchema>;

export const JobSpecSchema = z.object({
  id,
  title: z.string(),
  /** Jadwal ramah manusia ("Senin 07:00", "setiap hari 21:00") atau cron. Kosong = manual. */
  schedule: z.string().optional(),
  trigger: z.enum(["schedule", "manual", "event"]).default("manual"),
  event: z.object({
    source: z.literal("webhook"),
    max_per_hour: z.number({ invalid_type_error: "batas per jam harus angka" }).int("harus bilangan bulat").min(1, "minimal 1 kejadian per jam").max(600, "maksimal 600 kejadian per jam").default(30),
    filter: z.object({
      header: z.record(z.string()).optional(),
      json_path_equals: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    }).optional(),
  }).optional(),
  agent: id.optional(),
  prompt: z.string().min(1),
  contract: MissionContractSchema.optional(),
  approval: z.enum(["policy", "none", "required"]).default("policy"),
  timeout_sec: z.number().int().min(30).max(7200).optional(),
  retryable: z.boolean().default(true),
  skip_if_missed: z.boolean().default(false),
  respect_working_hours: z.boolean().default(true),
  priority: z.number().int().min(0).max(100).default(50),
  requires_profiles: z.array(id).default([]),
  /**
   * Misi menyentuh data pribadi (nilai mahasiswa, data pelanggan): WebFetch dan WebSearch dimatikan dan semua
   * browser dibatasi ke domain stasiunnya. Kosong = ikut profil: true bila misi memakai profil sensitif.
   */
  private_data: z.boolean().optional(),
  /**
   * Jelajah sekali izin (ADR-16): misi boleh MENGKLIK menu di stasiun sensitif yang ada di `requires_profiles`,
   * setelah pemilik menyetujui satu kali di awal setiap run. Mengetik, mengisi form, unggah, dan skrip tetap terkunci.
   */
  browse_clicks: z.boolean().optional(),
  enabled: z.boolean().default(true),
}).superRefine((job, ctx) => {
  if (job.trigger === "event" && !job.event) ctx.addIssue({ code: "custom", path: ["event"], message: "pemicu event wajib memiliki pengaturan event" });
  if (job.trigger !== "event" && job.event) ctx.addIssue({ code: "custom", path: ["event"], message: "pengaturan event hanya boleh untuk trigger event" });
});

/** Satu "halaman yang sering dibuka" di sebuah stasiun: alamat langsung yang bisa dibuka tanpa klik (ADR-16). */
export const StationPageSchema = z.object({
  name: z.string().trim().min(1, "nama halaman wajib diisi").max(80, "nama halaman terlalu panjang"),
  url: z.string().trim().max(2000, "alamat terlalu panjang").url("tulis alamat lengkap, mis. https://situs.id/halaman"),
});
export type StationPage = z.infer<typeof StationPageSchema>;

/**
 * Kenapa sebuah alamat tidak boleh masuk peta halaman stasiun ini; null = boleh. Alamat harus http(s), tanpa nama
 * pengguna/kata sandi (invarian 7), dan host-nya di dalam stasiun: host login_url/check_url atau `allowed_domains`
 * beserta subdomainnya. CDN aset statis tidak dihitung: itu bukan halaman stasiun.
 */
export function stationPageProblem(
  station: { login_url: string; check_url?: string | null; allowed_domains?: string[] },
  url: string,
): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "alamat tidak valid";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "alamat harus diawali https:// atau http://";
  if (u.username || u.password) return "alamat tidak boleh memuat nama pengguna atau kata sandi";
  const hostOf = (v?: string | null) => {
    try {
      return v ? new URL(v).host.toLowerCase() : null;
    } catch {
      return null;
    }
  };
  const host = u.host.toLowerCase();
  const name = u.hostname.toLowerCase();
  if (host === hostOf(station.login_url) || host === hostOf(station.check_url)) return null;
  if ((station.allowed_domains ?? []).some((d) => name === d.toLowerCase() || name.endsWith(`.${d.toLowerCase()}`))) return null;
  return `alamat "${u.host}" di luar situs stasiun ini`;
}

export const BrowserProfileSpecSchema = z.object({
  id,
  label: z.string(),
  login_url: z.string().url(),
  /** halaman yang hanya bisa dibuka bila sudah login (untuk cek sesi) */
  check_url: z.string().url().optional(),
  /** potongan URL/teks yang menandakan sedang di halaman login (sesi habis) */
  logged_out_pattern: z.string().optional(),
  /** true = klik/ketik/isi form di profil ini wajib approval */
  sensitive: z.boolean().default(true),
  /**
   * Domain tambahan (beserta subdomainnya) yang boleh dibuka browser profil ini, selain host login_url dan check_url.
   * Contoh: "univ.ac.id" untuk portal yang login-nya di sso.univ.ac.id. Lihat ADR-15.
   */
  allowed_domains: z
    .array(z.string().trim().toLowerCase().regex(DOMAIN_PATTERN, "tulis nama domain saja, mis. univ.ac.id"))
    .max(30)
    .default([]),
  /**
   * Peta halaman ("Halaman yang sering dibuka"): alamat langsung yang dibuka agent dengan browser_navigate, tanpa klik.
   * Host wajib di dalam stasiun ini. Lihat ADR-16.
   */
  pages: z.array(StationPageSchema).max(40, "maksimal 40 halaman per stasiun").default([]),
}).superRefine((profile, ctx) => {
  const seen = new Set<string>();
  profile.pages.forEach((page, i) => {
    const problem = stationPageProblem(profile, page.url);
    if (problem) ctx.addIssue({ code: "custom", path: ["pages", i, "url"], message: problem });
    if (seen.has(page.url)) ctx.addIssue({ code: "custom", path: ["pages", i, "url"], message: "alamat ini sudah ada di daftar" });
    seen.add(page.url);
  });
});

export const PolicySchema = z.object({
  /** Hanya sesi yang dibuka pemilik, tidak pernah job headless. */
  computer_use: z.object({
    enabled: z.boolean().default(false),
    apps: z.array(z.string().trim().min(1, "nama aplikasi wajib diisi").max(120)
      .regex(/^[^\x00-\x1f\x7f]+$/, "nama aplikasi harus satu baris")).max(50).default([]),
  }).superRefine((value, ctx) => {
    if (value.enabled && !value.apps.length) ctx.addIssue({ code: "custom", path: ["apps"], message: "isi aplikasi yang boleh dipakai sebelum mengaktifkan computer use" });
    if (new Set(value.apps.map((app) => app.toLowerCase())).size !== value.apps.length)
      ctx.addIssue({ code: "custom", path: ["apps"], message: "nama aplikasi tidak boleh berulang" });
  }).default({}),
  /** pola tool yang selalu boleh */
  auto: z.array(z.string()).default([]),
  /** pola tool yang hanya dibuka pada fase setelah approval */
  approval: z.array(z.string()).default([]),
  /** pola tool yang selalu diblokir */
  deny: z.array(z.string()).default([]),
  /** kata kerja aksi keluar yang wajib approval (dipakai di instruksi agent) */
  approval_actions: z.array(z.string()).default([]),
  /** data yang dilarang dikirim ke kanal chat */
  private_data: z.array(z.string()).default([]),
});

export const PersonaSpecSchema = z.object({
  id,
  name: z.string().min(1),
  role_pack: z.string().default("umum"),
  language: z.string().default("id"),
  summary: z.string().default(""),
  identity: z
    .object({
      title: z.string().default(""),
      institution: z.string().default(""),
      tone: z.string().default("sopan, ringkas, jelas"),
    })
    .default({}),
  working_hours: WorkingHoursSchema.default({}),
  routines: z.array(z.string()).default([]),
  systems: z.array(z.string()).default([]),
  plugins: z
    .object({
      "claude-mem": z.enum(["on", "off"]).default("on"),
      superpowers: z.enum(["on", "lite", "off"]).default("lite"),
      caveman: z.enum(["on", "off"]).default("off"),
    })
    .default({}),
  model: z.string().optional(),
  browser_profiles: z.array(BrowserProfileSpecSchema).default([]),
  addons: z.array(id).default([]),
  agents: z.array(AgentSpecSchema).default([]),
  skills: z.array(SkillSpecSchema).default([]),
  jobs: z.array(JobSpecSchema).default([]),
  /** Misi pertama yang dicoba dengan berkas pemilik di akhir wizard (dipilih saat wawancara). Lihat first-mission.ts. */
  first_mission: id.optional(),
  rules: z.array(z.string()).default([]),
  policy: PolicySchema.default({}),
  report_to: z.array(z.string()).default([]),
});

export type PersonaSpec = z.infer<typeof PersonaSpecSchema>;
export type JobSpec = z.infer<typeof JobSpecSchema>;
export type AgentSpec = z.infer<typeof AgentSpecSchema>;
export type BrowserProfileSpec = z.infer<typeof BrowserProfileSpecSchema>;
export type Policy = z.infer<typeof PolicySchema>;
export type WorkingHours = z.infer<typeof WorkingHoursSchema>;

/** Ringkas error zod menjadi pesan berbahasa Indonesia yang bisa dibaca. */
export function formatZodError(e: z.ZodError): string {
  return e.issues.map((i) => `- ${i.path.join(".") || "(akar)"}: ${i.message}`).join("\n");
}

/** Prompt yang benar-benar dijalankan untuk sebuah job: agent, tujuan, lalu kontrak misi bila ada. */
export function jobRunPrompt(job: { agent?: string; prompt: string; contract?: MissionContract }): string {
  const head = `${job.agent ? `Gunakan agent "${job.agent}". ` : ""}${job.prompt}`;
  const c = job.contract;
  if (!c) return head;
  return `${head}

Kontrak misi:
Sumber data: ${c.sources.join("; ")}
Langkah:
${c.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
Keluaran: ${c.output}
Laporkan ke: ${c.recipient}
Minta izin dulu sebelum: ${c.approval_points.length ? c.approval_points.join("; ") : "(tidak ada aksi keluar)"}
Bila gagal: ${c.on_failure}`;
}
