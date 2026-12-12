import { notFound } from "next/navigation";
import { PerfHarness } from "@/game/scene/PerfHarness";

/** Uji performa peta (hanya mode pengembangan). `?semua=1` gambar ke-7 planet, `?hp=1` versi HP, `?diam=1` kurangi gerakan. */
export default async function UjiPerformaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <PerfHarness all={q.semua === "1"} mobile={q.hp === "1"} still={q.diam === "1"} />;
}
