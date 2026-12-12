"use client";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useRef } from "react";
import type { Group, Sprite, SpriteMaterial } from "three";
import type { BeaconLayout, Vec3 } from "../layout";
import { SCENE_COLORS } from "./colors";
import { Glow } from "./Glow";
import { Label } from "./Label";
import { beaconPosition, pulse } from "./math";
import styles from "./scene.module.css";

/**
 * Beacon emas = keputusan menunggu. Satu-satunya elemen yang berdenyut (`motion.approvalPulseMs`).
 * Kurangi gerakan: diam, tetap emas. Klik → momen keputusan.
 */
export function Beacon({
  beacon,
  offset,
  layoutAt,
  still,
  label,
  onOpen,
}: {
  beacon: BeaconLayout;
  /** Geser kecil agar beberapa beacon di pusat tidak bertumpuk. */
  offset: Vec3;
  /** Waktu layout dihitung (epoch ms), untuk melanjutkan perjalanan beacon. */
  layoutAt: number;
  still: boolean;
  /** Teks label DOM; kosong = tanpa label (beacon lain di pusat). */
  label?: string;
  onOpen(id: number): void;
}) {
  const group = useRef<Group>(null);
  const halo = useRef<Sprite>(null);

  useFrame(() => {
    if (still) return;
    const now = Date.now();
    const p = beaconPosition(beacon, now - layoutAt);
    group.current?.position.set(p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]);
    if (halo.current) {
      const k = pulse(now);
      halo.current.scale.setScalar(2.2 + 1.6 * k);
      (halo.current.material as SpriteMaterial).opacity = 0.9 - 0.55 * k;
    }
  });

  const start = still ? beaconPosition({ ...beacon, progress: 1 }, 0) : beacon.position;
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onOpen(beacon.id);
  };

  return (
    <group ref={group} position={[start[0] + offset[0], start[1] + offset[1], start[2] + offset[2]]}>
      <mesh
        onClick={click}
        onPointerOver={() => (document.body.style.cursor = "pointer")}
        onPointerOut={() => (document.body.style.cursor = "")}
      >
        <sphereGeometry args={[0.42, 20, 20]} />
        <meshBasicMaterial color={SCENE_COLORS.gold500} toneMapped={false} />
      </mesh>
      <Glow ref={halo} color={SCENE_COLORS.gold500} scale={still ? 3 : 2.2} opacity={still ? 0.7 : 0.9} />
      {label && (
        <Label position={[0, 0, 0]} offsetY={0.9}>
          <button type="button" className={styles.beaconLabel} onClick={() => onOpen(beacon.id)}>
            {label}
          </button>
        </Label>
      )}
    </group>
  );
}
