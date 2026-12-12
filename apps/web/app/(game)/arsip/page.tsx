import type { Metadata } from "next";
import { ArchiveScreen } from "@/game/archive";

export const metadata: Metadata = {
  title: "Arsip · Claudia",
};

export default function ArsipPage() {
  return <ArchiveScreen />;
}
