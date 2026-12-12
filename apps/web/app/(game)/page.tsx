import Link from "next/link";

// Placeholder layar judul; layar judul sungguhan dibangun di tiket C3.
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
