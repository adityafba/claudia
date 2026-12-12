import styles from "./brand.module.css";

/** Tanda Claudia: bintang (pemilik) di tengah orbit (persona). Sumber sama dengan public/logo.svg dan app/icon.svg. */
export function LogoMark({ size = 32, title = "Claudia", tile = false }: { size?: number; title?: string; tile?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      className={styles.mark}
    >
      {/* tile: kotak gelap seperti ikon aplikasi, untuk latar terang (Ruang mesin, login) */}
      {tile && <rect width="64" height="64" rx="14" fill="var(--color-space-1)" />}
      <ellipse cx="32" cy="32" rx="24" ry="10" transform="rotate(-25 32 32)" fill="none" stroke="var(--color-teal-500)" strokeWidth="2.5" />
      <path
        d="M32 15c1.3 9.6 6.4 14.7 16 16-9.6 1.3-14.7 6.4-16 16-1.3-9.6-6.4-14.7-16-16 9.6-1.3 14.7-6.4 16-16z"
        fill="var(--color-star)"
      />
      <circle cx="53.9" cy="25.6" r="3.2" fill="var(--color-teal-300)" />
    </svg>
  );
}

/** Tanda + tulisan "CLAUDIA". */
export function Logo({ size = 32, tile = false }: { size?: number; tile?: boolean }) {
  return (
    <span className={styles.logo} style={{ fontSize: size * 0.62 }}>
      <LogoMark size={size} title="" tile={tile} />
      <span className={styles.word}>Claudia</span>
    </span>
  );
}
