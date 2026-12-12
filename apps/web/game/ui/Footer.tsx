import styles from "./brand.module.css";

export const FOOTER_TEXT = "Claudia by a.f.b.a";

/**
 * Kredit pembuat di setiap layar. `overlay` = tipis di tepi bawah layar game (tidak menangkap klik);
 * `flow` = di akhir halaman biasa (Ruang mesin, login).
 */
export function Footer({ variant = "flow" }: { variant?: "flow" | "overlay" }) {
  return (
    <footer className={variant === "overlay" ? styles.footerOverlay : styles.footer}>
      <span>
        Claudia <span className={styles.by}>by</span> a.f.b.a
      </span>
    </footer>
  );
}
