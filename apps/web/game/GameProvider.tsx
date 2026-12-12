"use client";
import { useEffect } from "react";
import { connectEvents } from "./sse";
import { useGalaxy } from "./store";
import { useSound } from "./useSound";

declare global {
  interface Window {
    /** Hanya mode pengembangan: akses store untuk uji manual dan screenshot. */
    __claudiaGalaxy?: typeof useGalaxy;
  }
}

/**
 * Dipasang sekali di `app/(game)/layout.tsx`: muat preferensi, buka SSE, tutup saat keluar dari grup rute.
 * Juga memasang `data-reduced-motion` di <html> agar token durasi gerak menjadi 0 (lihat app/globals.css).
 */
export function GameProvider({ children }: { children: React.ReactNode }) {
  useSound();
  const reducedMotion = useGalaxy((s) => s.prefs.reducedMotion);

  useEffect(() => {
    useGalaxy.getState().loadPrefs();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Preferensi tersimpan menang; tanpa pilihan eksplisit, ikuti perubahan sistem secara langsung.
    const syncMotion = () => useGalaxy.getState().loadPrefs();
    motion.addEventListener("change", syncMotion);
    if (process.env.NODE_ENV !== "production") window.__claudiaGalaxy = useGalaxy;
    const stop = connectEvents(useGalaxy);
    return () => {
      stop();
      motion.removeEventListener("change", syncMotion);
      if (window.__claudiaGalaxy === useGalaxy) delete window.__claudiaGalaxy;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.reducedMotion = String(reducedMotion);
    return () => {
      delete root.dataset.reducedMotion;
    };
  }, [reducedMotion]);

  return <>{children}</>;
}
