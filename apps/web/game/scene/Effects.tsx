"use client";
import { Bloom, EffectComposer } from "@react-three/postprocessing";

/** Bloom ringan (desktop saja, tidak saat kurangi gerakan). Dimuat terpisah agar tidak membebani HP. */
export default function Effects() {
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <Bloom mipmapBlur luminanceThreshold={0.85} luminanceSmoothing={0.2} intensity={0.8} />
    </EffectComposer>
  );
}
