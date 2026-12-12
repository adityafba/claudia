import type { Metadata } from "next";
import { MissionLogScreen } from "@/game/log";

export const metadata: Metadata = {
  title: "Log misi · Claudia",
};

export default function LogMisiPage() {
  return <MissionLogScreen />;
}
