/** Fungsi murni panel "Sambungkan WhatsApp" (status, tombol, dan pembaruan lewat SSE). */
import { EVENTS_URL, type EventSourceLike } from "../sse";
import type { StatusTone } from "./helpers";
import type { WhatsAppDto } from "./types";

export const WHATSAPP_STEPS = [
  "Buka WhatsApp di HP yang memegang nomor khusus untuk Claudia.",
  "Buka menu titik tiga (Android) atau Pengaturan (iPhone), lalu Perangkat tertaut.",
  "Ketuk Tautkan perangkat, lalu pindai kode ini.",
] as const;

export function whatsappPanel(view: WhatsAppDto): {
  tone: StatusTone;
  label: string;
  showQr: boolean;
  canConnect: boolean;
  canDisconnect: boolean;
} {
  const tone = ({ mati: "muted", "menunggu-scan": "warn", tersambung: "ok", galat: "bad" } as const)[view.status];
  const label = {
    mati: "Belum tersambung",
    "menunggu-scan": view.qrDataUrl ? "Menunggu dipindai" : "Menyiapkan",
    tersambung: "Tersambung",
    galat: "Bermasalah",
  }[view.status];
  return {
    tone,
    label,
    showQr: view.status === "menunggu-scan" && !!view.qrDataUrl,
    canConnect: view.status === "mati" || view.status === "galat",
    canDisconnect: view.paired || view.status === "tersambung",
  };
}

/**
 * Muat ulang setiap kali daemon mengabarkan perubahan WhatsApp (kode QR berganti, tersambung, putus),
 * juga sesudah SSE tersambung kembali. Mengembalikan fungsi untuk berhenti.
 */
export function watchWhatsapp(
  onChange: () => void,
  create: (url: string) => EventSourceLike = (url) => new EventSource(url),
): () => void {
  const source = create(EVENTS_URL);
  source.addEventListener("channel.whatsapp", () => onChange());
  source.onopen = () => onChange();
  return () => source.close();
}
