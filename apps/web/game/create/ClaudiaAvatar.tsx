"use client";
import { useId } from "react";
import styles from "./create.module.css";

export interface ClaudiaAvatarProps {
  /** Warna aksen kelas aktif (CSS color atau token var). */
  accentColor: string;
  /** True saat menunggu balasan pewawancara (10–60 dtk). */
  thinking?: boolean;
  /** Label ringkas peran yang sedang dibangun. */
  roleLabel?: string;
}

/**
 * Avatar abstrak bercahaya Claudia untuk layar dialog visual novel.
 * Murni SVG/CSS tanpa wajah manusia, selaras dengan nuansa Interstellar.
 */
export function ClaudiaAvatar({ accentColor, thinking = false, roleLabel }: ClaudiaAvatarProps) {
  const uid = useId();
  const auraId = `${uid}-aura`;
  const coreId = `${uid}-core`;

  return (
    <div className={styles.avatarColumn}>
      <div
        className={styles.avatarWrap}
        data-thinking={thinking ? "true" : "false"}
        aria-hidden="true"
      >
        <svg viewBox="0 0 200 200" className={styles.avatarSvg} focusable="false">
          <defs>
            <radialGradient id={auraId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--color-teal-300)" stopOpacity="0.48" />
              <stop offset="48%" stopColor={accentColor} stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--color-space-0)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={coreId} cx="38%" cy="34%" r="62%">
              <stop offset="0%" stopColor="#fff6e0" stopOpacity="0.98" />
              <stop offset="42%" stopColor="var(--color-teal-300)" stopOpacity="0.92" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0.72" />
            </radialGradient>
          </defs>

          {/* Aura cahaya lembut */}
          <circle cx="100" cy="100" r="90" fill={`url(#${auraId})`} />

          {/* Cincin orbit luar */}
          <g className={styles.avatarRingOuter}>
            <ellipse
              cx="100"
              cy="100"
              rx="74"
              ry="32"
              transform="rotate(-24 100 100)"
              fill="none"
              stroke="var(--color-teal-300)"
              strokeOpacity="0.34"
              strokeWidth="1.2"
              strokeDasharray="4 6"
            />
            <circle cx="167" cy="70" r="3.2" fill="var(--color-star)" opacity="0.9" />
          </g>

          {/* Cincin orbit dalam */}
          <g className={styles.avatarRingInner}>
            <ellipse
              cx="100"
              cy="100"
              rx="56"
              ry="24"
              transform="rotate(34 100 100)"
              fill="none"
              stroke={accentColor}
              strokeOpacity="0.52"
              strokeWidth="1.3"
            />
            <circle cx="54" cy="68" r="2.8" fill="var(--color-teal-300)" opacity="0.95" />
          </g>

          {/* Inti cahaya abstrak */}
          <g className={styles.avatarCore}>
            <circle cx="100" cy="100" r="30" fill={`url(#${coreId})`} />
            <polygon
              points="100,77 114,100 100,123 86,100"
              fill="none"
              stroke="var(--color-star)"
              strokeOpacity="0.65"
              strokeWidth="1.1"
            />
            <circle cx="100" cy="100" r="7" fill="var(--color-star)" opacity="0.95" />
          </g>
        </svg>
      </div>

      <div className={styles.avatarCaption}>
        <p className={styles.avatarName}>Claudia</p>
        <p className={styles.avatarRole}>
          {thinking ? "Sedang berpikir…" : roleLabel ? `Menyusun ${roleLabel}` : "Pewawancara"}
        </p>
      </div>
    </div>
  );
}
