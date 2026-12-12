"use client";
import { forwardRef } from "react";
import { AdditiveBlending, CanvasTexture, type Sprite, type Texture } from "three";

let texture: Texture | null = null;

/** Tekstur pendar radial (dibuat sekali, dipakai bersama semua sprite). */
export function glowTexture(): Texture {
  if (texture) return texture;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.45)");
  g.addColorStop(0.6, "rgba(255,255,255,0.1)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  texture = new CanvasTexture(canvas);
  return texture;
}

/** Sprite pendar lembut (1 draw call), tanpa tepi keras seperti bola transparan. */
export const Glow = forwardRef<Sprite, { color: string; scale: number; opacity?: number }>(function Glow(
  { color, scale, opacity = 1 },
  ref,
) {
  return (
    <sprite ref={ref} scale={scale}>
      <spriteMaterial
        map={glowTexture()}
        color={color}
        transparent
        opacity={opacity}
        blending={AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </sprite>
  );
});
