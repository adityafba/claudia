import { redirect } from "next/navigation";
import { isAuthed, pinIsSet } from "@/lib/server";
import LoginForm from "./LoginForm";
import { Logo } from "@/game/ui/Logo";
import { Footer } from "@/game/ui/Footer";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await isAuthed()) redirect("/");
  let setup = false;
  let configMissing = false;
  try {
    setup = !pinIsSet();
  } catch {
    configMissing = true;
  }
  return (
    <div className="center">
      <div className="card login">
        <div className="brand" style={{ padding: 0, marginBottom: 6 }}>
          <Logo size={32} tile />
        </div>
        {configMissing ? (
          <p className="notice err">Claudia belum disiapkan di Mac mini ini. Jalankan installer dulu.</p>
        ) : (
          <LoginForm setup={setup} />
        )}
      </div>
      <Footer />
    </div>
  );
}
