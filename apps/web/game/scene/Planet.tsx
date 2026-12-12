"use client";
import type { ThreeEvent } from "@react-three/fiber";
import type { PlanetLayout } from "../layout";
import { SCENE_COLORS } from "./colors";
import { Label } from "./Label";
import styles from "./scene.module.css";

export interface PlanetProps {
  planet: PlanetLayout;
  summary: string;
  focused: boolean;
  onFocus(id: string | null): void;
  /** `touch` = sentuhan pertama hanya memilih; berikutnya membuka planet. */
  onActivate(id: string, pointerType: string): void;
}

/** Planet = persona. Ukuran dari jumlah misi aktif, warna dari kelas. Label nama = tombol (bisa difokus keyboard). */
export function Planet({ planet, summary, focused, onFocus, onActivate }: PlanetProps) {
  const color = planet.ok ? planet.color : SCENE_COLORS.textMuted;
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onActivate(planet.id, (e.nativeEvent as PointerEvent).pointerType ?? "mouse");
  };

  return (
    <group position={planet.position as [number, number, number]}>
      <mesh
        scale={focused ? 1.08 : 1}
        onClick={click}
        onPointerOver={(e) => {
          e.stopPropagation();
          if ((e.nativeEvent as PointerEvent).pointerType !== "touch") onFocus(planet.id);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          onFocus(null);
          document.body.style.cursor = "";
        }}
      >
        <sphereGeometry args={[planet.radius, 40, 40]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.18} roughness={0.75} metalness={0.05} />
      </mesh>
      <Label position={[0, 0, 0]} offsetY={planet.radius + 1}>
        <button
          type="button"
          className={styles.planetLabel}
          data-focused={focused ? "true" : undefined}
          style={{ ["--planet" as string]: color }}
          onFocus={() => onFocus(planet.id)}
          onBlur={() => onFocus(null)}
          onMouseEnter={() => onFocus(planet.id)}
          onMouseLeave={() => onFocus(null)}
          onClick={() => onActivate(planet.id, "keyboard")}
        >
          <span className={styles.planetName}>{planet.name}</span>
          <span className={focused ? styles.summary : styles.srOnly}>{summary}</span>
        </button>
      </Label>
    </group>
  );
}
