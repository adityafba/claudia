import type { Metadata } from "next";
import { InboxScreen } from "@/game/inbox/InboxScreen";
export const metadata: Metadata = { title: "Kotak masuk pelanggan · Claudia" };
export default function InboxPage() {
  return <InboxScreen />;
}
