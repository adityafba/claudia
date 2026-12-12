import { Suspense } from "react";
import { PersonaCreateWizard } from "@/game/create";

export const metadata = {
  title: "Persona baru · Claudia",
};

export default function PersonaBaruPage() {
  return (
    <Suspense
      fallback={
        <main
          style={{
            minHeight: "100dvh",
            display: "grid",
            placeItems: "center",
            background: "var(--color-space-0)",
            color: "var(--color-text-secondary)",
            fontFamily: "var(--font-body)",
          }}
        >
          Menyiapkan ruang pembuatan karakter…
        </main>
      }
    >
      <PersonaCreateWizard />
    </Suspense>
  );
}
