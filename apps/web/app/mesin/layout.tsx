import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/server";
import Nav from "@/components/Nav";
import { Footer } from "@/game/ui/Footer";
import { PrivacyGate } from "@/game/privacy";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAuthed())) redirect("/login");
  return (
    <div className="shell">
      <Nav />
      <main className="main">
        {children}
        <Footer />
      </main>
      <PrivacyGate />
    </div>
  );
}
