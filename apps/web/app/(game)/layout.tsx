import { redirect } from "next/navigation";
import { GameProvider } from "@/game/GameProvider";
import { isAuthed } from "@/lib/server";
import { Footer } from "@/game/ui/Footer";
import { PrivacyGate } from "@/game/privacy";

export const dynamic = "force-dynamic";

export default async function GameLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAuthed())) redirect("/login");
  return (
    <GameProvider>
      <div className="rasi">{children}</div>
      <Footer variant="overlay" />
      <PrivacyGate />
    </GameProvider>
  );
}
