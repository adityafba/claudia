"use client";
import { useGalaxy } from "../store";
import { Panel } from "./Panel";
import styles from "./ui.module.css";

/** Tumpukan transmisi di kanan atas (toast atas di HP): maks 3, hilang sendiri kecuali disematkan. */
export function Transmissions({ className }: { className?: string }) {
  const items = useGalaxy((s) => s.transmissions);
  const pin = useGalaxy((s) => s.pinTransmission);
  const dismiss = useGalaxy((s) => s.dismissTransmission);

  return (
    <ul
      className={className ? `${styles.transmissions} ${className}` : styles.transmissions}
      aria-live="polite"
      aria-relevant="additions text"
      aria-label="Transmisi masuk"
    >
      {items.map((t) => (
        <Panel as="li" key={t.id} className={styles.transmission} data-kind={t.kind}>
          <p className={styles.transmissionText}>{t.text}</p>
          <div className={styles.transmissionActions}>
            <button
              type="button"
              className={styles.iconButton}
              aria-pressed={t.pinned}
              aria-label={t.pinned ? "Lepas sematan" : "Sematkan"}
              title={t.pinned ? "Lepas sematan" : "Sematkan"}
              onClick={() => pin(t.id)}
            >
              <PinIcon />
            </button>
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Tutup"
              title="Tutup"
              onClick={() => dismiss(t.id)}
            >
              <CloseIcon />
            </button>
          </div>
        </Panel>
      ))}
    </ul>
  );
}

function PinIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.5 2.5 13.5 6.5 11 7.5 8.5 10 8.8 12.7 3.3 7.2 6 7.5 8.5 5Z M5.5 10.5 2.5 13.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4 12 12 M12 4 4 12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
