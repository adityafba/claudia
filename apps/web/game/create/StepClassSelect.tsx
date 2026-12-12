"use client";
import type { CSSProperties } from "react";
import { Panel } from "../ui";
import { getAutomationIdeas, resolveClassColorVar } from "./helpers";
import type { InterviewRowDto, RolePackInfo } from "./types";
import styles from "./create.module.css";

export interface StepClassSelectProps {
  packs: RolePackInfo[];
  /** Kartu "Biarkan Claudia mengarahkan" di urutan pertama. */
  guidedPack?: RolePackInfo | null;
  loading: boolean;
  error: string | null;
  selectedPackId: string | null;
  unfinishedInterviews: InterviewRowDto[];
  onSelect: (pack: RolePackInfo) => void;
  onResumeInterview: (interviewId: string) => void;
  onRetry: () => void;
}

/**
 * Langkah 1 — Pilih kelas (role pack).
 * Menampilkan kartu besar berwarna kelas (`--color-class-<id>`) dan keahlian awal bila disediakan API.
 */
export function StepClassSelect({
  packs: rawPacks,
  guidedPack = null,
  loading,
  error,
  selectedPackId,
  unfinishedInterviews,
  onSelect,
  onResumeInterview,
  onRetry,
}: StepClassSelectProps) {
  const packs = guidedPack ? [guidedPack, ...rawPacks] : rawPacks;
  return (
    <>
      <header className={styles.stepHeader}>
        <p className={styles.eyebrow}>Pembuatan karakter · Langkah 1 dari 4</p>
        <h1 className={styles.heading}>Pilih kelas peranmu</h1>
        <p className={styles.subtitle}>
          Satu planet untuk satu peran dalam hidupmu. Pilih kelas yang paling dekat, atau biarkan Claudia yang
          mengarahkan — detail pekerjaan dan batas izinnya akan kita obrolkan bersama Claudia.
        </p>
      </header>

      {error && (
        <div className={styles.alert} role="alert">
          <p style={{ margin: "0 0 var(--space-2)" }}>{error}</p>
          <button type="button" className={styles.textLinkBtn} onClick={onRetry}>
            Muat ulang daftar kelas
          </button>
        </div>
      )}

      {loading && packs.length === 0 ? (
        <Panel className={styles.resumePanel} role="status" aria-live="polite">
          <p className={styles.subtitle}>Menyiapkan daftar kelas peran…</p>
        </Panel>
      ) : (
        <section aria-label="Daftar kelas peran" className={styles.classGrid}>
          {packs.map((pack) => {
            const colorVar = resolveClassColorVar(pack.id);
            const ideas = getAutomationIdeas(pack, 3);
            const isSelected = selectedPackId === pack.id;
            const cardStyle = { "--card-color": colorVar, "--orb-color": colorVar } as CSSProperties;

            return (
              <button
                key={pack.id}
                type="button"
                className={styles.classCard}
                style={cardStyle}
                data-selected={isSelected ? "true" : "false"}
                aria-pressed={isSelected}
                onClick={() => onSelect(pack)}
              >
                <div className={styles.classCardHead}>
                  <span className={styles.planetOrb} aria-hidden="true" />
                  <div className={styles.classTitleGroup}>
                    <h2 className={styles.classTitle}>{pack.name}</h2>
                    <span className={styles.classMeta}>
                      {pack.id === guidedPack?.id ? "Disarankan bila ragu" : `${pack.stages.length} bab dialog`}
                    </span>
                  </div>
                </div>

                <p className={styles.classDesc}>{pack.description}</p>

                {ideas.length > 0 && (
                  <div className={styles.ideasBlock}>
                    <p className={styles.ideasLabel}>Keahlian awal</p>
                    <ul className={styles.ideasList}>
                      {ideas.map((idea, idx) => (
                        <li key={idx}>{idea}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className={styles.classFoot}>
                  <span>{pack.stages.map((s) => s.title).slice(0, 3).join(" · ")}</span>
                  <span className={styles.classCta} aria-hidden="true">
                    Pilih →
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      )}

      {unfinishedInterviews.length > 0 && (
        <Panel as="section" className={styles.resumePanel} aria-label="Wawancara yang belum selesai">
          <h2 className={styles.resumeTitle}>Lanjutkan wawancara yang tertunda</h2>
          <div className={styles.resumeList}>
            {unfinishedInterviews.slice(0, 5).map((iv) => (
              <button
                key={iv.id}
                type="button"
                className={styles.resumeChip}
                onClick={() => onResumeInterview(iv.id)}
              >
                <span>{iv.persona_id}</span>
                <span className={styles.resumeChipStage}>Bab {iv.stage}</span>
              </button>
            ))}
          </div>
        </Panel>
      )}
    </>
  );
}
