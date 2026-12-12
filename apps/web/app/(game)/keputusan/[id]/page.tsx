import type { Metadata } from "next";
import { DecisionScreen } from "@/game/decision";

export const metadata: Metadata = { title: "Keputusan — Claudia" };

// Momen keputusan (L4): kartu layar penuh untuk satu approval. `?dari=judul` → kembali ke layar judul, bukan peta.
export default async function KeputusanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ dari?: string | string[] }>;
}) {
  const { id } = await params;
  const { dari } = await searchParams;
  const n = /^\d+$/.test(id) ? Number(id) : null;
  return <DecisionScreen id={n} from={Array.isArray(dari) ? dari[0] : dari} />;
}
