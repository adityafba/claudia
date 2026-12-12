import fs from "node:fs";
import path from "node:path";
import type { PersonaSpec } from "./persona/schema.js";
import { listPersonaIds } from "./persona/store.js";
import { paths, type Paths } from "./paths.js";
import { COMPUTER_USE_TOOLS } from "./computer-use.js";
import { ORCA_WRITE_TOOLS } from "./orca/connectors.js";

export type RunPhase = "normal" | "approved" | "dry";

/**
 * Tool Playwright MCP, digolongkan dari `tools/list` versi yang dipin (browser.ts PLAYWRIGHT_MCP_VERSION;
 * daftar aslinya ada di test/fixtures/playwright-mcp-tools.json). Izin diberikan per tool (daftar putih), tidak
 * pernah per server: tool yang tidak ada di tiga daftar ini tidak bisa dipakai sama sekali. Tes unit gagal bila
 * versi yang dipin punya tool yang belum digolongkan.
 */

/** Melihat dan berpindah halaman. Boleh di semua fase. */
export const BROWSER_READ_TOOLS = [
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_find",
  "browser_wait_for",
  "browser_console_messages",
  "browser_network_requests",
  "browser_navigate",
  "browser_navigate_back",
  "browser_tabs",
  "browser_hover",
  "browser_resize",
  "browser_emulate_media",
  "browser_close",
] as const;

/**
 * Mengubah sesuatu di situs (klik, ketik, kirim form, unggah, jalankan skrip di halaman), atau membuka isi yang
 * rawan (`browser_network_request` menampilkan header dan cookie sesi). Di profil sensitif hanya dibuka setelah approval.
 */
export const BROWSER_WRITE_TOOLS = [
  "browser_click",
  "browser_type",
  "browser_fill_form",
  "browser_select_option",
  "browser_press_key",
  "browser_file_upload",
  "browser_drag",
  "browser_drop",
  "browser_handle_dialog",
  "browser_evaluate",
  "browser_network_request",
] as const;

/**
 * Jelajah sekali izin (ADR-16): bagian dari tool tulis yang dibuka untuk stasiun sensitif setelah pemilik menyetujui
 * "klik untuk membuka menu" satu kali untuk satu run. Sisanya (ketik, tekan tombol keyboard, isi form, unggah, seret,
 * lepas, jawab dialog, skrip di halaman, permintaan jaringan mentah) tetap di --disallowedTools sampai ada approval
 * aksi biasa. `browser_hover`, `browser_navigate_back`, dan `browser_tabs` sudah golongan baca.
 *
 * `browser_press_key` SENGAJA tidak ada di sini: tool itu juga mengetik huruf satu per satu dan mengirim form dengan
 * Enter, dan daftar tool tidak bisa menyaring argumennya. Pagar ditegakkan lewat daftar tool (invarian 1), bukan lewat
 * pengawas yang baru bisa bertindak sesudah tombolnya terkirim.
 */
export const BROWSER_BROWSE_TOOLS = ["browser_click", "browser_select_option"] as const;

/** Tidak pernah dibuka di fase apa pun: menjalankan kode di proses server Playwright, di luar halaman. */
export const BROWSER_BLOCKED_TOOLS = ["browser_run_code_unsafe"] as const;

/** Tool yang belum digolongkan baca/tulis/tutup. Harus kosong untuk versi Playwright MCP yang dipin (tes unit). */
export function unclassifiedBrowserTools(names: string[]): string[] {
  const known = new Set<string>([...BROWSER_READ_TOOLS, ...BROWSER_WRITE_TOOLS, ...BROWSER_BLOCKED_TOOLS]);
  return names.filter((n) => !known.has(n));
}

/**
 * Tool dasar untuk semua persona. `Edit(*)` dan `Write(*)` hanya menyetujui tulis di folder kerja (folder persona);
 * nama polos `Edit`/`Write` akan menyetujui tulis di mana saja (dokumen izin Claude Code, "Allow a file tool
 * outside the working directories").
 */
export const BASE_ALLOWED = [
  "Read",
  "Glob",
  "Grep",
  "LS",
  "Write(*)",
  "Edit(*)",
  "TodoWrite",
  "Task",
  "Skill",
  "WebSearch",
  "WebFetch",
  "mcp__claudia",
];

/**
 * Tool server MCP `claudia` (packages/mcp/src). Setiap tool yang didaftarkan server itu WAJIB masuk tepat satu
 * daftar di bawah; tes security gagal bila ada yang belum digolongkan.
 */
/** Membaca atau menghitung saja (lokal), boleh di semua fase. */
export const CLAUDIA_READ_TOOLS = ["approval_status", "search_knowledge", "memory_search", "station_pages", "table_read", "table_query"] as const;
/** Alur izin dan kabar ke pemilik; diperiksa ulang di daemon (run berjalan, fase, pemilik approval). */
export const CLAUDIA_CONTROL_TOOLS = ["request_approval", "mark_executing", "mark_executed", "notify_owner"] as const;
/** Menulis sesuatu (ingatan, berkas hasil, mesin bantuan). Dimatikan saat dry-run. */
export const CLAUDIA_WRITE_TOOLS = ["memory_add", "table_write", "orca_delegate"] as const;

/** Tool claudia yang belum digolongkan. Harus kosong (tes security). */
export function unclassifiedClaudiaTools(names: string[]): string[] {
  const known = new Set<string>([...CLAUDIA_READ_TOOLS, ...CLAUDIA_CONTROL_TOOLS, ...CLAUDIA_WRITE_TOOLS]);
  return names.filter((n) => !known.has(n));
}

/** Tool yang dimatikan saat dry-run (baca saja). */
export const DRY_DENY = ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", ...CLAUDIA_WRITE_TOOLS.map((t) => `mcp__claudia__${t}`)];

/** Jalan keluar data yang dimatikan pada misi bertanda data pribadi (ADR-15). */
export const EGRESS_TOOLS = ["WebFetch", "WebSearch"];
export const CUSTOMER_REPLY_TOOL = "mcp__addon-kotak-masuk__customer_reply";
export const CUSTOMER_DRAFT_TOOL = "mcp__addon-kotak-masuk__customer_draft";

/**
 * Aturan tolak tulis untuk berkas aturan persona (I1). `Edit(path)` berlaku untuk semua tool tulis bawaan
 * (Edit, Write, NotebookEdit); `/path` berarti relatif ke folder kerja utama, baik di `--disallowedTools` maupun di
 * `.claude/settings.json` persona. Harus mencakup semua PERSONA_CONFIG_PATHS (persona/guard.ts) dan `.git`.
 */
export const CONFIG_DENY = [
  "Edit(/persona.yaml)",
  "Edit(/policy.yaml)",
  "Edit(/rules/**)",
  "Edit(/.claude/**)",
  "Edit(/.mcp.json)",
  "Edit(/CLAUDE.md)",
  "Edit(/CLAUDE.local.md)",
  "Edit(/.gitignore)",
  "Edit(/.git/**)",
  // Ingatan yang disematkan dimuat CLAUDE.md di setiap sesi; hanya Claudia yang menulisnya dari database.
  "Edit(/ingatan.md)",
];

/**
 * Pengaturan Claude Code per sesi (`--settings`): file tool menolak baca/tulis di luar folder kerja (folder persona
 * + Arsip bersama lewat `--add-dir`, atau folder wawancara) di semua mode izin. Butuh Claude Code ≥ 2.1.314; versi
 * lama mengabaikannya dan tetap dipagari aturan tolak di bawah.
 */
export const RUN_SETTINGS = {
  permissions: { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true },
} as const;

/** Sumber pengaturan yang dimuat. `local` (.claude/settings.local.json) tidak pernah: berkas itu bukan buatan Claudia. */
export const RUN_SETTING_SOURCES: ("user" | "project")[] = ["user", "project"];

/** Subfolder Arsip untuk dokumen bertanda "jangan kirim ke AI" (knowledge.ts). */
export const PRIVATE_KNOWLEDGE_DIR = "pribadi";

/** Path absolut dalam sintaks aturan izin Claude Code: `//` = dari akar sistem berkas. */
function abs(p: string): string {
  return `//${path.resolve(p).replace(/^\/+/, "")}`;
}

/**
 * Folder data Claudia dengan dua ejaan bila berbeda: path apa adanya dan path aslinya (mis. ~/claudia yang berupa
 * symlink ke disk lain). Aturan tolak dibuat untuk keduanya supaya tidak bisa dilewati lewat ejaan yang lain.
 */
function homeRoots(p: Paths): Paths[] {
  let real = p.home;
  try {
    real = fs.realpathSync(p.home);
  } catch {
    /* folder belum ada */
  }
  return real === path.resolve(p.home) ? [p] : [p, paths(real)];
}

/** Isi ~/claudia yang tidak boleh dibaca agent mana pun: token API, rahasia, database, log, cadangan, sesi login. */
function privateHomeRules(p: Paths): string[] {
  const h = abs(p.home);
  return [
    `Read(${abs(p.config)})`,
    `Read(${abs(p.secretsFallback)})`,
    `Read(${h}/**/.secrets*)`,
    `Read(${h}/**/secrets.json)`,
    `Read(${abs(p.db)}*)`,
    `Read(${abs(p.runs)}/**)`,
    `Read(${abs(p.logs)}/**)`,
    `Read(${abs(p.backups)}/**)`,
    `Read(${abs(p.browserProfiles)}/**)`,
    `Read(${abs(p.quarantine)}/**)`,
    `Read(${h}/accounts/**)`,
    `Read(${abs(p.whatsappAuth)}/**)`,
  ];
}

/**
 * Pagar baca/tulis di luar folder persona (I3). `Read(path)` menolak Read, Grep, dan Glob, dan juga Edit/Write ke
 * path yang sama. Persona lain disebut satu per satu karena aturan tolak tidak bisa "semua kecuali folder ini".
 */
export function homeDenyRules(personaId: string, otherPersonaIds: string[], base: Paths = paths()): string[] {
  const rules = homeRoots(base).flatMap((p) => [
    ...privateHomeRules(p),
    `Read(${abs(p.interviews)}/**)`,
    ...otherPersonaIds.filter((id) => id !== personaId).map((id) => `Read(${abs(path.join(p.personas, id))}/**)`),
    `Read(/knowledge/${PRIVATE_KNOWLEDGE_DIR}/**)`,
    `Read(${abs(path.join(p.personas, personaId, "knowledge", PRIVATE_KNOWLEDGE_DIR))}/**)`,
    `Read(${abs(p.sharedKnowledge)}/${PRIVATE_KNOWLEDGE_DIR}/**)`,
    `Edit(${abs(p.shared)}/**)`,
    `Edit(${abs(p.home)}/app/**)`,
  ]);
  return [...new Set(rules)];
}

/**
 * Pagar untuk sesi wawancara (folder kerja = folder wawancara itu, hanya tool Read untuk lampiran). Jawaban pemilik
 * dan lampiran bisa memuat instruksi titipan, jadi wawancara tidak boleh membaca rahasia, persona, Arsip bersama,
 * maupun wawancara lain. Semua tool tulis dan jalan keluar jaringan ditolak.
 */
export function interviewDenyRules(interviewId: string, otherInterviewIds: string[], base: Paths = paths()): string[] {
  const rules = homeRoots(base).flatMap((p) => [
    ...privateHomeRules(p),
    `Read(${abs(p.personas)}/**)`,
    `Read(${abs(p.shared)}/**)`,
    ...otherInterviewIds.filter((id) => id !== interviewId).map((id) => `Read(${abs(path.join(p.interviews, id))}/**)`),
  ]);
  return [...new Set(["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", ...EGRESS_TOOLS, ...COMPUTER_USE_TOOLS, ...rules])];
}

/** Semua aturan tolak berbasis path untuk satu persona: dipakai run headless dan `.claude/settings.json`. */
export function fenceRules(personaId: string, otherPersonaIds: string[] = listPersonaIds()): string[] {
  return [...CONFIG_DENY, ...homeDenyRules(personaId, otherPersonaIds)];
}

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
  /** misi menyentuh data pribadi: WebFetch dan WebSearch dimatikan */
  privateData?: boolean;
  /** Teks dari pelanggan tidak pernah membawa hak akses pemilik. Berlaku juga pada kelanjutan approved. */
  customerRun?: boolean;
  /**
   * Obrolan tanpa misi pada persona yang punya stasiun sensitif (keputusan pemilik S4): WebFetch/WebSearch
   * hanya terbuka setelah pemilik menyetujui lewat Keputusan (fase approved), seperti aksi tulis.
   */
  chatWebGated?: boolean;
  /**
   * Jelajah sekali izin (ADR-16): id stasiun yang kliknya sudah disetujui pemilik untuk run ini. Hanya berlaku di
   * fase `normal`; membuka BROWSER_BROWSE_TOOLS di stasiun itu saja, tidak membuka gerbang lain.
   */
  browseProfiles?: string[];
  /** persona lain yang foldernya ditutup; bawaan: semua persona di disk */
  otherPersonaIds?: string[];
}

/**
 * Hitung daftar tool yang diizinkan dan diblokir untuk satu run.
 * Ini penegakan sungguhan: Claude Code tidak bisa memakai tool di --disallowedTools (aturan tolak menang atas
 * aturan izin dari sumber mana pun), dan pada mode headless tool di luar --allowedTools ditolak.
 */
export function computeToolPolicy(input: PolicyInput): ToolPolicy {
  const { persona, phase } = input;
  const mode = input.approvalMode ?? "policy";
  const allowed = new Set<string>([...BASE_ALLOWED, ...persona.policy.auto]);
  // Desktop selalu interaktif, termasuk sesudah approval dan approvalMode none.
  const disallowed = new Set<string>([
    ...persona.policy.deny,
    ...COMPUTER_USE_TOOLS,
    ...fenceRules(persona.id, input.otherPersonaIds),
  ]);

  for (const a of input.addonIds ?? []) allowed.add(`mcp__${addonServerName(a)}`);

  const openGated = phase === "approved" || (phase === "normal" && mode === "none");
  if (openGated) {
    for (const g of persona.policy.approval) allowed.add(g);
  } else {
    for (const g of persona.policy.approval) disallowed.add(g);
  }

  // Browser: daftar putih per tool. Tool tulis di profil sensitif hanya dibuka setelah approval.
  // Jelajah sekali izin membuka klik/pilih/tombol saja, di stasiun yang disetujui saja, dan hanya di fase normal.
  const browse = new Set(phase === "normal" ? input.browseProfiles ?? [] : []);
  const browseTools = new Set<string>(BROWSER_BROWSE_TOOLS);
  for (const p of persona.browser_profiles) {
    const prefix = `mcp__${browserServerName(p.id)}__`;
    for (const t of BROWSER_BLOCKED_TOOLS) disallowed.add(prefix + t);
    for (const t of BROWSER_READ_TOOLS) allowed.add(prefix + t);
    const writeOpen = !p.sensitive || openGated;
    for (const t of BROWSER_WRITE_TOOLS) {
      const open = writeOpen || (browse.has(p.id) && browseTools.has(t));
      (open ? allowed : disallowed).add(prefix + t);
    }
  }

  if (phase === "dry") for (const d of DRY_DENY) disallowed.add(d);
  if (input.privateData || input.customerRun) for (const d of EGRESS_TOOLS) disallowed.add(d);
  if (input.chatWebGated && phase !== "approved") for (const d of EGRESS_TOOLS) disallowed.add(d);
  // Bash tidak bisa dipagari per path (subproses bisa membaca/menulis apa saja), jadi ditolak tegas kecuali
  // pemilik memberi pola Bash di policy. Tanpa ini, aturan izin dari pengaturan pengguna bisa membukanya.
  if (![...allowed].some((t) => /^Bash(\(|$)/.test(t))) disallowed.add("Bash");

  // Sambungan mesin bantuan WAJIB approval, bahkan job yang memilih approval:none.
  for (const tool of ORCA_WRITE_TOOLS) {
    const name = `mcp__addon-orca-konektor__${tool}`;
    if (phase !== "approved") disallowed.add(name);
  }

  // Customer replies always need approval, including approval:none jobs and permissive persona rules.
  if (phase !== "approved") disallowed.add(CUSTOMER_REPLY_TOOL);
  if (phase !== "normal") disallowed.add(CUSTOMER_DRAFT_TOOL);
  if (input.customerRun) {
    // No inherited Bash/Task/Skill, plugins, browser sessions or owner-write MCP capabilities.
    allowed.clear();
    for (const tool of ["Read", "Glob", "Grep", "LS", "mcp__claudia__search_knowledge", "mcp__claudia__approval_status",
      phase === "approved" ? CUSTOMER_REPLY_TOOL : CUSTOMER_DRAFT_TOOL]) allowed.add(tool);
    for (const tool of ["Bash", "Task", "Agent", "Skill", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch",
      "mcp__claudia__memory_add", "mcp__claudia__memory_search", "mcp__claudia__notify_owner", "mcp__claudia__request_approval",
      "mcp__claudia__mark_executing", "mcp__claudia__mark_executed", "mcp__claudia__orca_delegate", "mcp__addon-kotak-masuk__orders_query",
      // Tool tabel tidak dibuka untuk pesan pelanggan; yang menulis berkas ditolak tegas (ADR-18).
      ...CLAUDIA_WRITE_TOOLS.map((t) => `mcp__claudia__${t}`)])
      disallowed.add(tool);
    for (const profile of persona.browser_profiles) {
      for (const tool of [...BROWSER_READ_TOOLS, ...BROWSER_WRITE_TOOLS, ...BROWSER_BLOCKED_TOOLS])
        disallowed.add(`mcp__${browserServerName(profile.id)}__${tool}`);
    }
    for (const addon of input.addonIds ?? []) if (addon !== "kotak-masuk") disallowed.add(`mcp__${addonServerName(addon)}`);
    if (phase === "dry") disallowed.add(CUSTOMER_DRAFT_TOOL);
  }

  // deny selalu menang
  for (const d of disallowed) allowed.delete(d);
  return { allowed: [...allowed], disallowed: [...disallowed] };
}

/** Instruksi sistem tambahan yang menjelaskan aturan approval kepada Claude. */
export function approvalInstructions(
  persona: PersonaSpec,
  phase: RunPhase,
  opts: { chatWebGated?: boolean; browseProfiles?: string[] } = {},
): string {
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
    "- Tool mcp__addon-kotak-masuk__customer_draft membuat draf dan meminta izin pemilik. Tool customer_reply hanya untuk fase approved dan harus memakai draftId, approvalId, dan teks persis dari pratinjau terakhir; tool ini menandai eksekusinya sendiri, jangan tandai manual.",
    "- Berkas aturan (persona.yaml, policy.yaml, rules/, .claude/, .mcp.json, CLAUDE.md) hanya diubah pemilik lewat Claudia. Jangan mencoba menulisnya; perubahan akan ditolak dan dilaporkan.",
  ];
  if (persona.policy.private_data.length) {
    lines.push(`- Data pribadi yang dilindungi: ${persona.policy.private_data.join(", ")}.`);
  }
  if (opts.chatWebGated && phase !== "approved") {
    lines.push(
      "- Mencari atau membuka halaman web (WebSearch/WebFetch) di obrolan ini butuh izin pemilik. Bila perlu, panggil mcp__claudia__request_approval dengan aksi \"Cari di web\", ringkasan alasannya, dan pratinjau berisi kata kunci atau alamat yang akan dibuka, lalu berhenti.",
    );
  }
  const browse = phase === "normal" ? persona.browser_profiles.filter((p) => opts.browseProfiles?.includes(p.id)) : [];
  if (browse.length) {
    lines.push(
      `- Pemilik mengizinkan KLIK di ${browse.map((p) => p.label).join(", ")} untuk run ini saja, hanya untuk MEMBUKA dan MEMBACA halaman: klik menu, tautan, tab, dan memilih dari daftar.`,
      "- Mengetik, menekan tombol keyboard, mengisi form, mengunggah, dan menjawab dialog tetap terkunci.",
      "- JANGAN mengklik apa pun yang menyimpan, mengirim, menghapus, membayar, menyetujui, atau keluar (Simpan, Kirim, Submit, Hapus, Bayar, Setujui, Logout). Untuk aksi seperti itu pakai mcp__claudia__request_approval seperti biasa.",
    );
  } else if (phase !== "approved" && persona.browser_profiles.some((p) => p.sensitive)) {
    lines.push(
      "- Di stasiun sensitif klik terkunci. Buka halaman lewat alamat langsung: panggil mcp__claudia__station_pages untuk daftar halaman yang sering dibuka, lalu browser_navigate ke alamat itu. Bila datanya tidak terjangkau tanpa klik, laporkan ke pemilik; jangan menebak alamat.",
    );
  }
  if (phase === "approved") {
    lines.push(
      "- Fase ini SETELAH approval. Kerjakan HANYA aksi yang disetujui, tepat satu kali.",
      "- Untuk aksi selain mcp__addon-orca-konektor__slack_post dan mcp__addon-kotak-masuk__customer_reply, sebelum mengeksekusi panggil mcp__claudia__mark_executing dengan id approval; setelah selesai panggil mcp__claudia__mark_executed. Kedua tool kirim tersebut menandainya sendiri.",
    );
  }
  if (phase === "dry") {
    lines.push("- Ini DRY-RUN: hanya baca dan rangkum. Jangan menulis file, menjalankan perintah, atau meminta approval.");
  }
  return lines.join("\n");
}
