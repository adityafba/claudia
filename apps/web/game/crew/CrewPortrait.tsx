"use client";
import { useId, useMemo } from "react";
import { buildCrewPortraitSpec } from "./helpers";
import styles from "./crew.module.css";

export interface CrewPortraitProps {
  /** Identitas kru untuk seed hash SVG deterministik. */
  id: string;
  /** Nama kru untuk label aksesibilitas (kosong bila dekoratif di samping judul). */
  label?: string;
  /** Variabel CSS warna kelas persona (mis. `var(--color-class-dosen)`). */
  accentColor: string;
}

/**
 * Potret abstrak kru berbentuk sigil astronomi geometris (bukan wajah manusia).
 * Dihasilkan deterministik dari hash `id`.
 */
export function CrewPortrait({ id, label, accentColor }: CrewPortraitProps) {
  const uid = useId();
  const spec = useMemo(() => buildCrewPortraitSpec(id), [id]);
  const glowId = `${uid}-glow`;
  const coreId = `${uid}-core`;

  return (
    <div className={styles.portraitFrame} aria-hidden={label ? undefined : true}>
      <svg
        viewBox="0 0 96 96"
        className={styles.portraitSvg}
        role={label ? "img" : undefined}
        aria-label={label}
        focusable="false"
      >
        <defs>
          <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.34" />
            <stop offset="65%" stopColor={accentColor} stopOpacity="0.08" />
            <stop offset="100%" stopColor="var(--color-space-1)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={coreId} cx="36%" cy="34%" r="68%">
            <stop offset="0%" stopColor="var(--color-star)" stopOpacity="0.95" />
            <stop offset="55%" stopColor={accentColor} stopOpacity="0.88" />
            <stop offset="100%" stopColor="var(--color-space-2)" stopOpacity="0.9" />
          </radialGradient>
        </defs>

        {/* Latar pendar halus */}
        <circle cx="48" cy="48" r="44" fill={`url(#${glowId})`} />

        {/* Cincin konsentris atau elips orbit sesuai varian */}
        {spec.variant === 0 || spec.variant === 2 ? (
          <>
            <ellipse
              cx="48"
              cy="48"
              rx={spec.ringRadii[1] ?? 34}
              ry={Math.round((spec.ringRadii[0] ?? 24) * 0.56)}
              transform={`rotate(${spec.orbitTiltA} 48 48)`}
              fill="none"
              stroke={accentColor}
              strokeOpacity="0.48"
              strokeWidth="1.2"
              strokeDasharray={spec.ringDash ?? undefined}
            />
            <ellipse
              cx="48"
              cy="48"
              rx={spec.ringRadii[0] ?? 26}
              ry={Math.round((spec.ringRadii[1] ?? 34) * 0.44)}
              transform={`rotate(${spec.orbitTiltB} 48 48)`}
              fill="none"
              stroke="var(--color-line-strong)"
              strokeOpacity="0.55"
              strokeWidth="1"
            />
          </>
        ) : (
          spec.ringRadii.map((r, idx) => (
            <circle
              key={r}
              cx="48"
              cy="48"
              r={r}
              fill="none"
              stroke={idx === 0 ? accentColor : "var(--color-line-soft)"}
              strokeOpacity={idx === 0 ? 0.52 : 0.7}
              strokeWidth={idx === 0 ? 1.25 : 1}
              strokeDasharray={idx === 1 ? (spec.ringDash ?? undefined) : undefined}
            />
          ))
        )}

        {/* Garis astrolabe halus untuk varian 1 & 3 */}
        {spec.spokes.map((s, idx) => (
          <line
            key={idx}
            x1={s.x1}
            y1={s.y1}
            x2={s.x2}
            y2={s.y2}
            stroke="var(--color-line-soft)"
            strokeWidth="0.9"
          />
        ))}

        {/* Inti geometris abstrak */}
        <polygon
          points={spec.corePoints}
          fill={`url(#${coreId})`}
          stroke="var(--color-star)"
          strokeOpacity="0.6"
          strokeWidth="1.1"
        />
        <circle cx="48" cy="48" r="3.4" fill="var(--color-star)" opacity="0.95" />

        {/* Bulan kecil di lintasan */}
        {spec.satellites.map((sat, idx) => (
          <circle
            key={idx}
            cx={sat.cx}
            cy={sat.cy}
            r={sat.r}
            fill={sat.bright ? "var(--color-star)" : accentColor}
            opacity={sat.bright ? 0.92 : 0.78}
          />
        ))}
      </svg>
    </div>
  );
}
