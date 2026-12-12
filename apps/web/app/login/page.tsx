import { redirect } from "next/navigation";
import { isAuthed, pinIsSet } from "@/lib/server";
import LoginForm from "./LoginForm";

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
          <span>●</span> Claudia
        </div>
        {configMissing ? (
          <p className="notice err">Claudia belum disiapkan di Mac mini ini. Jalankan installer dulu.</p>
        ) : (
          <LoginForm setup={setup} />
        )}
      </div>
    </div>
  );
}
