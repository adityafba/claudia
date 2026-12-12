"use client";
import { useGalaxy, type Connection } from "../store";
import styles from "./ui.module.css";

export const CONNECTION_LABEL: Record<Connection, string> = {
  tersambung: "Tersambung",
  menyambung: "Menyambung…",
  terputus: "Terputus — mencoba lagi",
};

/** Titik + label status sambungan ke daemon. Perubahan diumumkan sopan ke pembaca layar. */
export function ConnectionIndicator({ className }: { className?: string }) {
  const connection = useGalaxy((s) => s.connection);
  return (
    <div
      className={className ? `${styles.connection} ${className}` : styles.connection}
      aria-live="polite"
      data-connection={connection}
    >
      <span className={styles.dot} data-state={connection} aria-hidden="true" />
      <span>{CONNECTION_LABEL[connection]}</span>
    </div>
  );
}
