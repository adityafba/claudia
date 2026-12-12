"use client";
import { Html } from "@react-three/drei";
import { useEffect, useState, type ReactNode } from "react";
import type { Vec3 } from "../layout";
import styles from "./scene.module.css";

/**
 * Label DOM (drei `Html`) agar teks tajam dan terbaca pembaca layar. z-index dibatasi di bawah HUD.
 * `offsetY` dalam satuan dunia, di atas (+) atau di bawah (−) objek.
 * Dipasang setelah mount: `Html` yang ikut render pertama scene kadang belum punya elemen induk dan tidak pernah tampil.
 */
export function Label({
  position,
  offsetY = 0,
  children,
  below = false,
}: {
  position: Vec3;
  offsetY?: number;
  below?: boolean;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return (
    <Html position={[position[0], position[1] + offsetY, position[2]]} zIndexRange={[5, 0]}>
      {/* drei menulis `transform` sendiri di div luar; pemusatan dilakukan di elemen dalam. */}
      <div className={below ? `${styles.label} ${styles.labelBelow}` : styles.label}>{children}</div>
    </Html>
  );
}
