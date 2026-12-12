/**
 * Fungsi murni untuk layar Arsip (L7: `/arsip`).
 * Fokus pada keamanan escaping snippet pencarian, validasi unggahan, dan format ukuran file Bahasa Indonesia.
 */
import type { SnippetSegment } from "./types";

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Escape karakter khusus HTML agar tidak mungkin terjadi injeksi HTML/XSS. */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Pecah cuplikan FTS5 berpenanda `«...»` menjadi segmen teks biasa dan sorotan `<mark>`.
 * Tidak pernah menafsirkan tag HTML; karakter `<`, `>`, `&`, dsb. tetap berupa teks mentah
 * sehingga aman dirender langsung sebagai node teks React.
 * Tanda `«` tanpa pasangan `»` diperlakukan sebagai teks biasa.
 */
export function parseSnippetSegments(snippet: string): SnippetSegment[] {
  if (!snippet) return [];
  const segments: SnippetSegment[] = [];
  let cursor = 0;

  while (cursor < snippet.length) {
    const open = snippet.indexOf("«", cursor);
    if (open === -1) {
      segments.push({ text: snippet.slice(cursor), highlight: false });
      break;
    }

    const close = snippet.indexOf("»", open + 1);
    if (close === -1) {
      // Tidak ada penutup: sisa string dianggap teks biasa.
      segments.push({ text: snippet.slice(cursor), highlight: false });
      break;
    }

    if (open > cursor) {
      segments.push({ text: snippet.slice(cursor, open), highlight: false });
    }
    const inner = snippet.slice(open + 1, close);
    if (inner.length > 0) {
      segments.push({ text: inner, highlight: true });
    }
    cursor = close + 1;
  }

  return segments;
}

/**
 * Ubah cuplikan `«...»` menjadi string HTML aman (semua karakter HTML di-escape lebih dulu,
 * hanya penanda `«...»` yang menjadi `<mark>...</mark>`).
 */
export function formatSnippetSafeHtml(snippet: string): string {
  return parseSnippetSegments(snippet)
    .map((seg) => (seg.highlight ? `<mark>${escapeHtml(seg.text)}</mark>` : escapeHtml(seg.text)))
    .join("");
}

/** Validasi berkas sebelum diunggah (batas 50 MB, nama tidak kosong). */
export function validateUploadFile(file: { name: string; size: number }): string | null {
  if (!file.name || !file.name.trim()) {
    return "Nama dokumen tidak valid.";
  }
  if (!Number.isFinite(file.size) || file.size < 0) {
    return `Ukuran dokumen "${file.name}" tidak terbaca.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" melebihi batas 50 MB (${formatFileSizeId(file.size)}).`;
  }
  return null;
}

/** Format ukuran file dalam Bahasa Indonesia (`B`, `KB`, `MB`). */
export function formatFileSizeId(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1).replace(".", ",")} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

/** Label ekstensi pendek untuk lencana jenis dokumen. */
export function fileExtensionLabel(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  if (idx <= 0 || idx === fileName.length - 1) return "DOK";
  const ext = fileName.slice(idx + 1).replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return ext ? ext.slice(0, 5) : "DOK";
}
