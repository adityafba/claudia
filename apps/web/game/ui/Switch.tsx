import type { ButtonHTMLAttributes } from "react";
import styles from "./ui.module.css";

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "role"> {
  checked: boolean;
  /** Label status opsional yang tampil di samping rel sakelar (mis. "Aktif" / "Nonaktif"). */
  label?: string;
}

/** Sakelar on/off bergaya Apple dengan rel + ibu jari geser, role="switch", dan target sentuh >= 44 px. */
export function Switch({ checked, label, className, type = "button", ...rest }: SwitchProps) {
  const cls = [styles.switchControl, className ?? ""].filter(Boolean).join(" ");
  return (
    <button type={type} role="switch" aria-checked={checked} className={cls} {...rest}>
      <span className={styles.switchTrack} aria-hidden="true" />
      {label ? <span className={styles.switchLabel}>{label}</span> : null}
    </button>
  );
}
