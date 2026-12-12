"use client";
import { useState, type CSSProperties, type FormEvent } from "react";
import { Button, Panel } from "../ui";
import { resolveClassColorVar, slugFromName, validatePersonaInput } from "./helpers";
import type { RolePackInfo } from "./types";
import styles from "./create.module.css";

export interface StepNameRoleProps {
  pack: RolePackInfo;
  existingIds: string[];
  submitting: boolean;
  serverError: string | null;
  onBack: () => void;
  onStart: (input: { personaId: string; personaName: string; rolePack: string }) => void;
}

const NAME_PLACEHOLDER: Record<string, string> = {
  dosen: "mis. Dosen Informatika",
  bisnis: "mis. Kedai Kopi Nusantara",
  developer: "mis. Proyek Aplikasi Web",
  umum: "mis. Analis Riset",
};

/**
 * Langkah 2 — Nama peran & ID planet (slug otomatis, divalidasi lokal dan di server).
 */
export function StepNameRole({
  pack,
  existingIds,
  submitting,
  serverError,
  onBack,
  onStart,
}: StepNameRoleProps) {
  const [name, setName] = useState("");
  const [customIdOpen, setCustomIdOpen] = useState(false);
  const [customId, setCustomId] = useState("");
  const [touched, setTouched] = useState(false);

  const colorVar = resolveClassColorVar(pack.id);
  const validation = validatePersonaInput(name, customIdOpen ? customId : null, existingIds);
  const showClientError = touched && !validation.valid && validation.error;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!validation.valid || submitting) return;
    onStart({
      personaId: validation.id,
      personaName: validation.name,
      rolePack: pack.id,
    });
  }

  return (
    <>
      <header className={styles.stepHeader}>
        <p className={styles.eyebrow}>Pembuatan karakter · Langkah 2 dari 4</p>
        <h1 className={styles.heading}>Beri nama planet ini</h1>
        <p className={styles.subtitle}>
          Nama ini akan tampil di peta galaksi dan dipakai saat kamu memanggil peran ini di konsol.
        </p>
      </header>

      <Panel as="section" className={styles.nameCard}>
        <div className={styles.chosenClassRow}>
          <div className={styles.chosenClassInfo}>
            <span
              className={`${styles.planetOrb} ${styles.planetOrbSmall}`}
              style={{ "--orb-color": colorVar } as CSSProperties}
              aria-hidden="true"
            />
            <div>
              <div className={styles.fieldLabel}>{pack.name}</div>
              <div className={styles.fieldHint}>{pack.description}</div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className={styles.chosenClassAction}
            onClick={onBack}
            disabled={submitting}
          >
            Ganti kelas
          </Button>
        </div>

        <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          <div className={styles.fieldGroup}>
            <label htmlFor="persona-name-input" className={styles.fieldLabel}>
              Nama peran
            </label>
            <input
              id="persona-name-input"
              type="text"
              className={styles.textInput}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!touched) setTouched(true);
              }}
              placeholder={NAME_PLACEHOLDER[pack.id] ?? "mis. Peran Utamaku"}
              autoFocus
              autoComplete="off"
              disabled={submitting}
              aria-invalid={showClientError ? "true" : "false"}
              aria-describedby="persona-id-preview"
            />

            <div id="persona-id-preview" className={styles.slugRow}>
              <span>
                ID planet:{" "}
                <strong className={styles.slugValue}>
                  {validation.id || "—"}
                </strong>
              </span>
              <button
                type="button"
                className={styles.textLinkBtn}
                disabled={submitting}
                onClick={() => {
                  if (!customIdOpen) {
                    setCustomId(slugFromName(name));
                    setCustomIdOpen(true);
                  } else {
                    setCustomId("");
                    setCustomIdOpen(false);
                  }
                }}
              >
                {customIdOpen ? "Pakai otomatis" : "Ubah ID"}
              </button>
            </div>
          </div>

          {customIdOpen && (
            <div className={styles.fieldGroup}>
              <label htmlFor="persona-id-input" className={styles.fieldLabel}>
                ID planet khusus
              </label>
              <input
                id="persona-id-input"
                type="text"
                className={styles.textInput}
                style={{ fontFamily: "var(--font-mono)" }}
                value={customId}
                onChange={(e) => {
                  setCustomId(e.target.value.toLowerCase());
                  if (!touched) setTouched(true);
                }}
                placeholder="huruf-kecil-angka-minus"
                autoComplete="off"
                disabled={submitting}
                aria-invalid={showClientError ? "true" : "false"}
              />
              <p className={styles.fieldHint}>Hanya huruf kecil (a–z), angka (0–9), dan tanda hubung (-).</p>
            </div>
          )}

          {showClientError && (
            <p className={styles.fieldError} role="alert">
              {validation.error}
            </p>
          )}

          {serverError && (
            <div className={styles.alert} role="alert">
              {serverError}
            </div>
          )}

          <div className={styles.actionsRow}>
            <Button variant="ghost" onClick={onBack} disabled={submitting}>
              Kembali
            </Button>
            <Button type="submit" variant="primary" disabled={submitting || !validation.valid}>
              {submitting ? "Menyiapkan dialog…" : "Mulai dialog"}
            </Button>
          </div>
        </form>
      </Panel>
    </>
  );
}
