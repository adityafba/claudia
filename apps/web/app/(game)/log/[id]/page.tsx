import type { Metadata } from "next";
import { MissionReportScreen } from "@/game/log";

export const metadata: Metadata = {
  title: "Laporan misi · Claudia",
};

export default async function LaporanMisiPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = /^\d+$/.test(id) ? Number(id) : null;
  return <MissionReportScreen id={parsed} />;
}
