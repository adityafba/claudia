"use client";
import { useGalaxy } from "../store";
import styles from "./ui.module.css";

/** Sakelar "Kurangi gerakan"; pilihan disimpan di perangkat ini. */
export function ReducedMotionToggle({ className }: { className?: string }) {
  const on = useGalaxy((s) => s.prefs.reducedMotion);
  const setPref = useGalaxy((s) => s.setPref);
  return (
    <button
      type="button"
      className={className ? `${styles.toggle} ${className}` : styles.toggle}
      aria-pressed={on}
      onClick={() => setPref("reducedMotion", !on)}
    >
      <span className={styles.switch} aria-hidden="true" />
      Kurangi gerakan
    </button>
  );
}
