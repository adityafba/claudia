"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { createSoundScheduler, nextCue } from "./sound";
import { useGalaxy } from "./store";

/** Suara terpisah dari preferensi gerakan. Tidak ada AudioContext sebelum izin suara + interaksi pemilik. */
export function useSound() {
  const pathname = usePathname();
  const onMap = useRef(false);
  onMap.current = pathname === "/peta";
  const syncRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let context: AudioContext | null = null;
    let scheduler: ReturnType<typeof createSoundScheduler> | null = null;
    const close = () => {
      scheduler?.dispose();
      scheduler = null;
      if (context) void context.close().catch(() => {});
      context = null;
    };
    const sync = () => {
      const state = useGalaxy.getState();
      if (!state.prefs.sound) { close(); return; }
      if (!context || !scheduler) return;
      const hidden = document.visibilityState === "hidden";
      scheduler.volume(state.prefs.volume);
      scheduler.mute(hidden);
      scheduler.map(onMap.current && !state.decisionOpen && !hidden);
      if (hidden) void context.suspend().catch(() => {});
      else void context.resume().catch(() => {});
    };
    syncRef.current = sync;
    const unlock = () => {
      if (!useGalaxy.getState().prefs.sound || document.visibilityState === "hidden") return;
      if (!context) {
        try {
          context = new AudioContext();
          scheduler = createSoundScheduler(context);
        } catch { close(); return; }
      }
      sync();
    };
    const unsubscribe = useGalaxy.subscribe((after, before) => {
      sync();
      const cue = nextCue(before, after);
      if (cue) scheduler?.cue(cue);
    });
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock);
    document.addEventListener("click", unlock);
    document.addEventListener("visibilitychange", sync);
    return () => {
      syncRef.current = null;
      unsubscribe();
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      document.removeEventListener("click", unlock);
      document.removeEventListener("visibilitychange", sync);
      close();
    };
  }, []);

  useEffect(() => { syncRef.current?.(); }, [pathname]);
}
