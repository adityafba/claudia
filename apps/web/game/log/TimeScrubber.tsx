"use client";
import { useId, useMemo, type MouseEvent } from "react";
import { Panel } from "../ui";
import {
  computeScrubberWindow,
  formatWindowLabelId,
  maxScrubberPosition,
  SCRUBBER_HOURS,
} from "./helpers";
import type { HourActivityBucket, ScrubberWindowHours } from "./types";
import styles from "./log.module.css";

export interface TimeScrubberProps {
  /** Waktu jangkar ujung kanan (batas jam atas). */
  anchorMs: number;
  /** Mode aktif: `null` = semua waktu (tanpa batas since/until), atau lebar jendela dalam jam. */
  windowHours: ScrubberWindowHours | null;
  /** Posisi slider (0 = 7 hari lalu, max = terbaru). */
  position: number;
  /** Data aktivitas 168 jam terakhir. */
  buckets: readonly HourActivityBucket[];
  onWindowHoursChange: (hours: ScrubberWindowHours | null) => void;
  onPositionChange: (pos: number) => void;
}

const WINDOW_CHOICES: readonly { value: ScrubberWindowHours | null; label: string }[] = [
  { value: null, label: "Semua" },
  { value: 24, label: "24 jam" },
  { value: 6, label: "6 jam" },
  { value: 1, label: "1 jam" },
];

export function TimeScrubber({
  anchorMs,
  windowHours,
  position,
  buckets,
  onWindowHoursChange,
  onPositionChange,
}: TimeScrubberProps) {
  const sliderId = useId();
  const effectiveWindow: ScrubberWindowHours = windowHours ?? 24;
  const maxPos = maxScrubberPosition(effectiveWindow, SCRUBBER_HOURS);
  const clampedPos = Math.min(Math.max(position, 0), maxPos);

  const activeWindow = useMemo(
    () => (windowHours ? computeScrubberWindow(anchorMs, clampedPos, windowHours, SCRUBBER_HOURS) : null),
    [anchorMs, clampedPos, windowHours],
  );

  const maxBucketTotal = useMemo(
    () => Math.max(1, ...buckets.map((b) => b.total)),
    [buckets],
  );

  const labelText = activeWindow
    ? formatWindowLabelId(activeWindow.startMs, activeWindow.endMs)
    : "Semua waktu (7 hari terakhir di strip)";

  const highlightLeftPct = windowHours ? (clampedPos / SCRUBBER_HOURS) * 100 : 0;
  const highlightWidthPct = windowHours ? (windowHours / SCRUBBER_HOURS) * 100 : 0;

  function handleStripClick(e: MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
    const targetHours: ScrubberWindowHours = windowHours ?? 6;
    const maxForTarget = maxScrubberPosition(targetHours, SCRUBBER_HOURS);
    const clickedHour = Math.round(ratio * SCRUBBER_HOURS - targetHours / 2);
    const nextPos = Math.min(Math.max(clickedHour, 0), maxForTarget);
    if (!windowHours) onWindowHoursChange(targetHours);
    onPositionChange(nextPos);
  }

  return (
    <Panel as="section" className={styles.scrubberPanel} aria-labelledby="scrubber-heading">
      <div className={styles.scrubberHead}>
        <div className={styles.scrubberTitleGroup}>
          <h2 id="scrubber-heading" className={styles.scrubberTitle}>
            Penggeser waktu
          </h2>
          <p className={styles.scrubberWindowLabel} aria-live="polite">
            {labelText}
          </p>
        </div>

        <div className={styles.windowModes} role="group" aria-label="Rentang penggeser waktu">
          {WINDOW_CHOICES.map((opt) => (
            <button
              key={opt.label}
              type="button"
              className={styles.modeBtn}
              aria-pressed={windowHours === opt.value}
              onClick={() => {
                if (opt.value === null) {
                  onWindowHoursChange(null);
                } else {
                  const nextMax = maxScrubberPosition(opt.value, SCRUBBER_HOURS);
                  if (windowHours === null) {
                    onPositionChange(nextMax);
                  } else if (position > nextMax) {
                    onPositionChange(nextMax);
                  }
                  onWindowHoursChange(opt.value);
                }
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Strip aktivitas per jam (168 jam = 7 hari) */}
      <div
        className={styles.stripContainer}
        onClick={handleStripClick}
        title="Klik pada garis aktivitas untuk melompat ke jendela waktu tersebut"
        aria-hidden="true"
      >
        {windowHours !== null && (
          <div
            className={styles.stripHighlight}
            style={{ left: `${highlightLeftPct}%`, width: `${highlightWidthPct}%` }}
          />
        )}
        {buckets.map((bucket) => {
          const heightPct = bucket.total > 0 ? Math.max(18, Math.round((bucket.total / maxBucketTotal) * 100)) : 6;
          const tone = bucket.attention > 0 ? "attention" : bucket.failed > 0 ? "bad" : undefined;
          return (
            <div
              key={bucket.index}
              className={styles.stripBar}
              data-active={bucket.total > 0 ? "true" : "false"}
              data-tone={tone}
              style={{ height: `${heightPct}%` }}
            />
          );
        })}
      </div>

      <label htmlFor={sliderId} style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        Geser jendela waktu hingga 7 hari ke belakang
      </label>
      <input
        id={sliderId}
        type="range"
        className={styles.rangeInput}
        min={0}
        max={maxPos}
        step={1}
        value={windowHours === null ? maxPos : clampedPos}
        aria-valuetext={labelText}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (windowHours === null) {
            onWindowHoursChange(24);
          }
          onPositionChange(next);
        }}
      />

      <div className={styles.tickRow} aria-hidden="true">
        <span>−7 hari</span>
        <span>−5 hari</span>
        <span>−3 hari</span>
        <span>Kemarin</span>
        <span>Sekarang</span>
      </div>
    </Panel>
  );
}
