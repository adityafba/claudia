import Link from "next/link";
import { ConnectionIndicator, ReducedMotionToggle, Transmissions } from "@/game/ui";

// Placeholder layar judul; layar judul sungguhan dibangun di tiket C3.
// Sementara (C2): menampilkan status sambungan dan transmisi agar bisa diperiksa.
export default function TitlePage() {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        alignContent: "center",
        gap: "var(--space-5)",
        background: "var(--color-space-0)",
        color: "var(--color-text-primary)",
        fontFamily: "var(--font-body)",
        textAlign: "center",
      }}
    >
      <div
        style={{
          position: "fixed",
          right: "var(--space-4)",
          bottom: "var(--space-4)",
          display: "flex",
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: "var(--space-2)",
          zIndex: "var(--layer-hud)",
        }}
      >
        <ConnectionIndicator />
        <ReducedMotionToggle />
      </div>
      <Transmissions />
      <h1
        style={{
          margin: 0,
          fontFamily: "var(--font-display)",
          fontSize: "var(--font-size-title)",
          fontWeight: "var(--font-weight-bold)",
          letterSpacing: "var(--letter-spacing-title)",
        }}
      >
        Claudia
      </h1>
      <Link href="/mesin" style={{ color: "var(--color-teal-300)" }}>
        Ruang mesin
      </Link>
    </main>
  );
}
