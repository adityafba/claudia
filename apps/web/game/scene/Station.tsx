"use client";
import type { StationLayout } from "../layout";
import { SCENE_COLORS } from "./colors";
import { Glow } from "./Glow";
import { Label } from "./Label";
import styles from "./scene.module.css";

/** Stasiun (situs berlogin) di lingkar luar. Kabut = belum masuk; merah redup + gembok = kedaluwarsa. */
export function Station({ station, showLabel, simple = false }: { station: StationLayout; showLabel: boolean; simple?: boolean }) {
  const bad = station.expired || station.session === "error";
  const color = bad ? SCENE_COLORS.bad : SCENE_COLORS.textSecondary;
  return (
    <group position={station.position as [number, number, number]}>
      <mesh rotation={[Math.PI / 4, Math.PI / 4, 0]}>
        <boxGeometry args={[0.7, 0.7, 0.7]} />
        {simple ? <meshBasicMaterial color={station.foggy ? SCENE_COLORS.textMuted : color} /> : <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={bad ? 0.15 : 0.3}
          roughness={0.5}
          transparent={station.foggy}
          opacity={station.foggy ? 0.45 : bad ? 0.7 : 1}
        />}
      </mesh>
      {station.foggy && !simple && <Glow color={SCENE_COLORS.textMuted} scale={4} opacity={0.5} />}
      {showLabel && (
        <Label position={[0, 0, 0]} offsetY={-1.1} below>
          <span className={styles.station} data-state={bad ? "bad" : station.foggy ? "fog" : "ok"}>
            {station.expired && <LockIcon />}
            {station.label}
          </span>
        </Label>
      )}
    </group>
  );
}

function LockIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-label="terkunci" role="img">
      <rect x="1.5" y="4.5" width="7" height="5" rx="1" fill="currentColor" />
      <path d="M3 4.5V3a2 2 0 0 1 4 0v1.5" stroke="currentColor" strokeWidth="1.2" fill="none" />
    </svg>
  );
}
