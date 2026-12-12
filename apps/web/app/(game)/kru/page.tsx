import type { Metadata } from "next";
import { CrewGallery } from "@/game/crew";

export const metadata: Metadata = {
  title: "Kru · Claudia",
};

export default function KruPage() {
  return <CrewGallery />;
}
