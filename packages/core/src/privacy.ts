import { nowIso } from "./db.js";
import { loadConfig, updateConfig, type Config } from "./config.js";
import { listPersonaIds, loadPersona } from "./persona/store.js";

export interface PrivacySection {
  title: string;
  items: string[];
}

/**
 * Penjelasan privasi yang jujur (ADR-15): apa yang tetap di Mac, apa yang dikirim ke Claude (Anthropic), siapa lagi
 * yang terlibat, apa yang bisa diatur pemilik, dan batasnya. Satu sumber untuk web (setup + Pengaturan → Keamanan).
 * Aturan menulisnya: hanya pernyataan yang ditegakkan kode atau memang sifat layanannya. Jangan menulis "semua data
 * tetap di Mac".
 */
export const PRIVACY_NOTICE = {
  title: "Yang tetap di Mac ini, dan yang dikirim ke AI",
  intro:
    "Claudia berjalan di Mac Anda, tetapi yang berpikir adalah Claude, layanan AI milik Anthropic. " +
    "Supaya Claude bisa bekerja, sebagian isi pekerjaan Anda dikirim ke Anthropic lewat internet untuk diproses.",
  stays: {
    title: "Tetap di Mac ini",
    items: [
      "Password situs. Anda selalu login sendiri; Claudia tidak menyimpan dan tidak mengetiknya.",
      "Sesi login browser untuk tiap stasiun.",
      "PIN, token bot Telegram, sesi WhatsApp, dan login akun Claude.",
      "Database, riwayat kerja, log, dan cadangan.",
      "Rekaman suara. Suara diubah menjadi teks di Mac ini; yang diteruskan hanya teksnya.",
      "Dokumen Arsip yang Anda tandai \"Jangan kirim ke AI\".",
    ],
  },
  sent: {
    title: "Dikirim ke Claude (Anthropic) untuk diproses",
    items: [
      "Perintah dan pesan Anda, termasuk yang datang dari Telegram atau WhatsApp.",
      "Aturan dan ingatan persona yang sedang bekerja.",
      "Dokumen Arsip dan berkas di folder persona yang dibuka kru saat bekerja.",
      "Isi halaman situs yang dibuka kru, termasuk data yang tampil di sana, misalnya daftar nilai atau pesanan.",
      "Jawaban dan lampiran Anda saat wawancara membuat persona.",
    ],
  },
  others: {
    title: "Pihak lain yang ikut terlibat",
    items: [
      "Telegram dan WhatsApp membawa pesan antara Anda dan Claudia lewat server mereka.",
      "Pencarian web dan situs yang dibuka kru menerima permintaan dari Mac ini.",
      "Tim bantuan AI dan pendapat kedua, bila Anda aktifkan, mengirim potongan tugas ke layanan AI lain seperti OpenAI atau Google.",
    ],
  },
  control: {
    title: "Yang bisa Anda atur",
    items: [
      "Tandai dokumen di Arsip dengan \"Jangan kirim ke AI\". Kru tidak bisa membuka maupun mencarinya.",
      "Misi yang memakai stasiun sensitif otomatis diperlakukan sebagai data pribadi: pencarian web dimatikan dan browser hanya boleh membuka situs stasiun itu.",
      "Aksi yang mengubah sesuatu di luar Mac (kirim, isi, hapus) menunggu persetujuan Anda.",
      "Kunci cadangan dengan sandi lewat perintah: claudia backup --sandi",
      "Atur pemakaian data Anda oleh Anthropic di claude.ai, bagian Settings → Privacy.",
    ],
  },
  limits: {
    title: "Batasnya",
    items: [
      "Yang sudah dikirim ke Anthropic tidak bisa ditarik kembali oleh Claudia. Lama penyimpanannya mengikuti ketentuan akun Claude Anda.",
      "Pagar ini mengurangi risiko, bukan jaminan. Halaman web atau dokumen bisa memuat perintah titipan yang mencoba mengelabui AI.",
      "Saat Anda mengobrol langsung dengan persona, pencarian web tetap menyala. Jangan minta kru membuka data pribadi lewat obrolan bila tidak perlu.",
      "Persona yang Anda izinkan menjalankan perintah di Mac bisa membaca berkas apa pun di Mac ini, termasuk dokumen yang ditandai. Jangan beri izin itu ke persona yang memegang data pribadi.",
    ],
  },
} as const satisfies { title: string; intro: string } & Record<"stays" | "sent" | "others" | "control" | "limits", PrivacySection>;

export interface PrivacyStatus {
  notice: typeof PRIVACY_NOTICE;
  /** kapan pemilik menekan "Saya mengerti"; null = belum pernah ditampilkan sampai selesai */
  acknowledgedAt: string | null;
  /** persona yang boleh menjalankan perintah tanpa izin (pagar berkas tidak berlaku untuk mereka) */
  commandPersonas: string[];
}

export function privacyStatus(config: Config = loadConfig()): PrivacyStatus {
  const commandPersonas: string[] = [];
  for (const id of listPersonaIds()) {
    try {
      const p = loadPersona(id);
      if (p.policy.auto.some((t) => /^Bash(\(|$)/.test(t))) commandPersonas.push(p.name);
    } catch {
      /* persona rusak dilaporkan doctor */
    }
  }
  return { notice: PRIVACY_NOTICE, acknowledgedAt: config.privacy.acknowledgedAt, commandPersonas };
}

/** Catat bahwa pemilik sudah membaca penjelasan privasi. Idempoten: waktu pertama dipertahankan. */
export function acknowledgePrivacy(): string {
  return updateConfig((c) => {
    c.privacy.acknowledgedAt ??= nowIso();
  }).privacy.acknowledgedAt!;
}
