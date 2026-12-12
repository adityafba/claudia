import type { PersonaSpec } from "./persona/schema.js";
import { COMPUTER_USE_TOOLS } from "./computer-use.js";
import { ORCA_WRITE_TOOLS } from "./orca/connectors.js";

export type RunPhase = "normal" | "approved" | "dry";

/** Tool Playwright MCP yang mengubah sesuatu di situs (klik, ketik, kirim form, unggah). */
export const BROWSER_WRITE_TOOLS = [
  "browser_click",
  "browser_type",
  "browser_fill_form",
  "browser_select_option",
  "browser_press_key",
  "browser_file_upload",
  "browser_drag",
  "browser_handle_dialog",
  "browser_evaluate",
] as const;

/** Tool dasar yang aman untuk semua persona. */
export const BASE_ALLOWED = [
  "Read",
  "Glob",
  "Grep",
  "LS",
  "Write",
  "Edit",
  "MultiEdit",
  "TodoWrite",
  "Task",
  "Skill",
  "WebSearch",
  "WebFetch",
  "mcp__claudia",
];

/** Tool yang dimatikan saat dry-run (baca saja). */
export const DRY_DENY = ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", "mcp__claudia__memory_add"];

export function browserServerName(profileId: string): string {
  return `playwright-${profileId}`;
}

export function addonServerName(addonId: string): string {
  return `addon-${addonId}`;
}

export interface ToolPolicy {
  allowed: string[];
  disallowed: string[];
}

export interface PolicyInput {
  persona: PersonaSpec;
  phase: RunPhase;
  /** approval_mode milik job; 'none' berarti pemilik sengaja melonggarkan job ini */
  approvalMode?: "policy" | "none" | "required";
  /** add-on aktif untuk persona ini */
  addonIds?: string[];
}

/**
 * Hitung daftar tool yang diizinkan dan diblokir untuk satu run.
 * Ini penegakan sungguhan: Claude Code tidak bisa memakai tool di --disallowedTools,
 * dan pada mode headless tool di luar --allowedTools ditolak.
 */
export function computeToolPolicy(input: PolicyInput): ToolPolicy {
  const { persona, phase } = input;
  const mode = input.approvalMode ?? "policy";
  const allowed = new Set<string>([...BASE_ALLOWED, ...persona.policy.auto]);
  // Desktop selalu interaktif, termasuk sesudah approval dan approvalMode none.
  const disallowed = new Set<string>([...persona.policy.deny, ...COMPUTER_USE_TOOLS]);

  for (const p of persona.browser_profiles) allowed.add(`mcp__${browserServerName(p.id)}`);
  for (const a of input.addonIds ?? []) allowed.add(`mcp__${addonServerName(a)}`);

  // Tool yang hanya dibuka setelah approval.
  const gated: string[] = [...persona.policy.approval];
  for (const p of persona.browser_profiles) {
    if (!p.sensitive) continue;
    for (const t of BROWSER_WRITE_TOOLS) gated.push(`mcp__${browserServerName(p.id)}__${t}`);
  }

  const openGated = phase === "approved" || (phase === "normal" && mode === "none");
  if (openGated) {
    for (const g of persona.policy.approval) allowed.add(g);
  } else {
    for (const g of gated) disallowed.add(g);
  }

  if (phase === "dry") for (const d of DRY_DENY) disallowed.add(d);

  // Sambungan mesin bantuan WAJIB approval, bahkan job yang memilih approval:none.
  for (const tool of ORCA_WRITE_TOOLS) {
    const name = `mcp__addon-orca-konektor__${tool}`;
    if (phase !== "approved") disallowed.add(name);
  }
  if (phase === "dry") disallowed.add("mcp__claudia__orca_delegate");

  // deny selalu menang
  for (const d of disallowed) allowed.delete(d);
  return { allowed: [...allowed], disallowed: [...disallowed] };
}

/** Instruksi sistem tambahan yang menjelaskan aturan approval kepada Claude. */
export function approvalInstructions(persona: PersonaSpec, phase: RunPhase): string {
  const actions = persona.policy.approval_actions.length
    ? persona.policy.approval_actions.join(", ")
    : "submit, kirim, publikasi, hapus, ubah data di sistem luar, transaksi";
  const lines = [
    "ATURAN CLAUDIA (wajib):",
    `- Aksi yang mengubah sesuatu di luar komputer ini (${actions}) TIDAK boleh langsung dikerjakan.`,
    "- Siapkan semuanya, lalu panggil tool mcp__claudia__request_approval dengan ringkasan, aksi, dan pratinjau data.",
    "- Setelah request_approval berhasil, BERHENTI dan tulis ringkasan singkat. Sesi akan dilanjutkan otomatis setelah pemilik memutuskan.",
    "- Jangan pernah mencoba melewati CAPTCHA, OTP, atau halaman login. Jika muncul, laporkan lewat mcp__claudia__notify_owner dan berhenti.",
    "- Jangan mengirim data pribadi pihak ketiga ke siapa pun selain pemilik.",
    "- Tool mcp__addon-orca-konektor__slack_post menangani mark_executing/mark_executed sendiri. Jangan menandainya manual. Pratinjau approval harus JSON {tool: 'slack_post', ref, text} dengan tujuan dan isi persis.",
  ];
  if (persona.policy.private_data.length) {
    lines.push(`- Data pribadi yang dilindungi: ${persona.policy.private_data.join(", ")}.`);
  }
  if (phase === "approved") {
    lines.push(
      "- Fase ini SETELAH approval. Kerjakan HANYA aksi yang disetujui, tepat satu kali.",
      "- Untuk aksi selain mcp__addon-orca-konektor__slack_post, sebelum mengeksekusi panggil mcp__claudia__mark_executing dengan id approval; setelah selesai panggil mcp__claudia__mark_executed. Slack post menandainya sendiri.",
    );
  }
  if (phase === "dry") {
    lines.push("- Ini DRY-RUN: hanya baca dan rangkum. Jangan menulis file, menjalankan perintah, atau meminta approval.");
  }
  return lines.join("\n");
}
