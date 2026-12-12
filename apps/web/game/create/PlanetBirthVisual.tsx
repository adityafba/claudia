"use client";
import { useId } from "react";
import { useGalaxy } from "../store";
import styles from "./create.module.css";

export interface PlanetBirthVisualProps {
  /** Nama planet yang sedang lahir. */
  planetName: string;
  /** Warna hex atau CSS variable kelas planet. */
  classColor: string;
  /** Jumlah bab wawancara yang selesai → 1 cincin per bab selesai. */
  ringCount: number;
  /** True saat masih memanggil generator (debu sedang berkumpul). */
  forming: boolean;
}

/** Posisi partikel debu deterministik di sekeliling planet (tanpa Math.random agar SSR/hydration identik). */
const DUST_POINTS: readonly { x: number; y: number; r: number; delayMs: number }[] = [
  { x: 42, y: 68, r: 2.2, delayMs: 0 },
  { x: 86, y: 34, r: 1.8, delayMs: 90 },
  { x: 148, y: 26, r: 2.4, delayMs: 180 },
  { x: 224, y: 40, r: 1.7, delayMs: 60 },
  { x: 274, y: 84, r: 2.3, delayMs: 140 },
  { x: 288, y: 156, r: 1.9, delayMs: 210 },
  { x: 268, y: 230, r: 2.2, delayMs: 110 },
  { x: 210, y: 280, r: 1.8, delayMs: 170 },
  { x: 138, y: 292, r: 2.4, delayMs: 40 },
  { x: 68, y: 264, r: 1.9, delayMs: 200 },
  { x: 34, y: 202, r: 2.1, delayMs: 130 },
  { x: 36, y: 126, r: 1.6, delayMs: 80 },
  { x: 104, y: 62, r: 1.5, delayMs: 160 },
  { x: 236, y: 104, r: 1.6, delayMs: 50 },
  { x: 226, y: 228, r: 1.5, delayMs: 240 },
  { x: 96, y: 248, r: 1.7, delayMs: 120 },
];

/**
 * Animasi kelahiran planet (debu kosmik berkumpul → planet bercahaya) dengan satu cincin per bab selesai.
 * Mematuhi `prefers-reduced-motion` dan sakelar "Kurangi gerakan" (berubah menjadi pudar tenang).
 */
export function PlanetBirthVisual({ planetName, classColor, ringCount, forming }: PlanetBirthVisualProps) {
  const reducedMotion = useGalaxy((s) => s.prefs.reducedMotion);
  const uid = useId();
  const haloId = `${uid}-halo`;
  const bodyId = `${uid}-body`;
  const safeRings = Math.max(0, Math.min(9, Math.floor(ringCount)));
  const rings = Array.from({ length: safeRings }, (_, idx) => ({
    index: idx,
    rx: 78 + idx * 14,
    ry: 24 + idx * 5,
    tilt: -18 + (idx % 2 === 0 ? -idx * 2.2 : idx * 2.5),
    opacity: Math.max(0.28, 0.72 - idx * 0.08),
    delayMs: reducedMotion ? 0 : 220 + idx * 140,
  }));

  return (
    <div
      className={styles.planetCanvas}
      data-forming={forming ? "true" : "false"}
      role="img"
      aria-label={`Planet ${planetName} dengan ${safeRings} cincin dari bab wawancara yang selesai`}
    >
      <svg viewBox="0 0 320 320" className={styles.planetSvg} focusable="false">
        <defs>
          <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={classColor} stopOpacity="0.45" />
            <stop offset="55%" stopColor={classColor} stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--color-space-0)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={bodyId} cx="35%" cy="30%" r="68%">
            <stop offset="0%" stopColor="#fff6e0" stopOpacity="0.82" />
            <stop offset="32%" stopColor={classColor} stopOpacity="0.98" />
            <stop offset="78%" stopColor={classColor} stopOpacity="0.55" />
            <stop offset="100%" stopColor="#05070d" stopOpacity="0.96" />
          </radialGradient>
        </defs>

        {/* Cahaya atmosfer */}
        <circle cx="160" cy="160" r="138" fill={`url(#${haloId})`} />

        {/* Debu kosmik yang berkumpul */}
        <g className={styles.dustParticle}>
          {DUST_POINTS.map((p, idx) => (
            <circle
              key={idx}
              cx={p.x}
              cy={p.y}
              r={p.r}
              fill={idx % 3 === 0 ? "var(--color-star)" : classColor}
              opacity={0.78}
            />
          ))}
        </g>

        {/* Separuh belakang cincin (satu cincin per bab selesai) */}
        {rings.map((ring) => (
          <g
            key={`ring-${ring.index}`}
            className={styles.planetRing}
            style={{ animationDelay: `${ring.delayMs}ms` }}
          >
            <ellipse
              cx="160"
              cy="160"
              rx={ring.rx}
              ry={ring.ry}
              transform={`rotate(${ring.tilt} 160 160)`}
              fill="none"
              stroke={ring.index === 0 ? "var(--color-star)" : classColor}
              strokeOpacity={ring.opacity}
              strokeWidth={ring.index === 0 ? 1.8 : 1.25}
            />
          </g>
        ))}

        {/* Bola planet */}
        <g className={styles.planetCore}>
          <circle cx="160" cy="160" r="56" fill={`url(#${bodyId})`} />
          <circle
            cx="160"
            cy="160"
            r="56"
            fill="none"
            stroke="var(--color-star)"
            strokeOpacity="0.24"
            strokeWidth="1.2"
          />
          {/* Pita atmosfer halus */}
          <path
            d="M 110 152 Q 160 170 210 148"
            fill="none"
            stroke="var(--color-star)"
            strokeOpacity="0.22"
            strokeWidth="2"
          />
          <path
            d="M 118 176 Q 164 190 206 172"
            fill="none"
            stroke={classColor}
            strokeOpacity="0.35"
            strokeWidth="1.5"
          />
        </g>
      </svg>
    </div>
  );
}
