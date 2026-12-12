"use client";
import { useId } from "react";
import { Button, Switch } from "../ui";
import type { StatusTone } from "./helpers";
import styles from "./settings.module.css";

export function SectionHeader({
  id,
  title,
  help,
  badge,
}: {
  id: string;
  title: string;
  help: string;
  badge?: React.ReactNode;
}) {
  return (
    <div className={styles.sectionHeader}>
      <div>
        <h2 id={id} className={styles.sectionTitle}>
          {title}
        </h2>
        <p className={styles.sectionHelp}>{help}</p>
      </div>
      {badge}
    </div>
  );
}

export function StatusPill({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return (
    <span className={styles.pill} data-tone={tone}>
      {children}
    </span>
  );
}

export function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange(next: boolean): void;
}) {
  const labelId = useId();
  const descId = useId();
  return (
    <div className={styles.switchRow}>
      <div className={styles.switchText}>
        <span id={labelId} className={styles.switchLabel} onClick={() => !disabled && onChange(!checked)}>
          {label}
        </span>
        <p id={descId} className={styles.switchDesc}>
          {description}
        </p>
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        aria-labelledby={labelId}
        aria-describedby={descId}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

export function InlineConfirm({
  message,
  confirmLabel,
  busy,
  variant = "gold",
  onConfirm,
  onCancel,
}: {
  message: string;
  confirmLabel: string;
  busy?: boolean;
  variant?: "gold" | "primary";
  onConfirm(): void;
  onCancel(): void;
}) {
  return (
    <div className={styles.confirmBar} role="alertdialog" aria-label="Konfirmasi tindakan">
      <p className={styles.confirmText}>{message}</p>
      <div className={styles.actions}>
        <Button variant={variant} size="sm" disabled={busy} onClick={onConfirm}>
          {busy ? "Memproses…" : confirmLabel}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Batal
        </Button>
      </div>
    </div>
  );
}
