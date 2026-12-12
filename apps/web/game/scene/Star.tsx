"use client";
import { SCENE_COLORS } from "./colors";
import { Glow } from "./Glow";
import { Label } from "./Label";
import styles from "./scene.module.css";

/** Bintang pusat = pemilik. Nama pemilik di bawahnya. 2 draw call (inti + pendar). */
export function Star({ ownerName }: { ownerName: string }) {
  return (
    <group>
      <pointLight position={[0, 0, 0]} intensity={260} distance={90} decay={1.6} color={SCENE_COLORS.star} />
      <mesh>
        <sphereGeometry args={[1.25, 32, 32]} />
        <meshBasicMaterial color={SCENE_COLORS.star} toneMapped={false} />
      </mesh>
      <Glow color={SCENE_COLORS.star} scale={9} opacity={0.55} />
      <Label position={[0, 0, 2.6]} offsetY={-0.6} below>
        <span className={styles.owner}>{ownerName}</span>
      </Label>
    </group>
  );
}
