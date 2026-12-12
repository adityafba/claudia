import type { GalaxyState } from "./store";

export type SoundCue = "transmission" | "approval";
export interface Note { frequency: number; offset: number; duration: number }

/** Keputusan memakai dua not naik; transmisi biasa hanya satu not lembut. */
export function notesFor(cue: SoundCue): readonly Note[] {
  return cue === "approval"
    ? [{ frequency: 392, offset: 0, duration: 0.22 }, { frequency: 523.25, offset: 0.2, duration: 0.32 }]
    : [{ frequency: 330, offset: 0, duration: 0.22 }];
}

/** Tidak membunyikan ulang snapshot awal/reconnect, sematan, atau kegagalan rutin. */
export function nextCue(before: GalaxyState, after: GalaxyState): SoundCue | null {
  if (!after.prefs.sound) return null;
  if (before.galaxy && after.galaxy?.pendingApprovals.some(a => !before.galaxy!.pendingApprovals.some(b => b.id === a.id))) {
    return "approval";
  }
  const added = after.transmissions.filter(t => !before.transmissions.some(b => b.id === t.id));
  // Transmisi keputusan mengikuti perubahan galaksi yang sudah berbunyi; jangan gandakan nadanya.
  return added.some(t => t.kind === "info" || t.kind === "ok") ? "transmission" : null;
}

export function clampVolume(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.35;
}

/** Penjadwal Web Audio tanpa timer JS atau berkas audio; konteks disediakan pemanggil agar dapat diuji. */
export function createSoundScheduler(context: AudioContext) {
  const master = context.createGain();
  master.gain.setValueAtTime(0, context.currentTime);
  master.connect(context.destination);
  const voices = new Map<OscillatorNode, GainNode>();
  let drone: OscillatorNode | null = null;
  let muted = false;
  let volume = 0.35;
  let lastCueAt = -Infinity;
  let lastPriority = 0;
  let disposed = false;

  function stop(voice: OscillatorNode) {
    voice.onended = null;
    try { voice.stop(); } catch { /* Sudah berakhir. */ }
    voice.disconnect();
    voices.get(voice)?.disconnect();
    voices.delete(voice);
  }

  return {
    volume(value: number) {
      volume = clampVolume(value);
      master.gain.cancelScheduledValues(context.currentTime);
      master.gain.setTargetAtTime(muted ? 0 : volume * 0.18, context.currentTime, 0.03);
    },
    mute(value: boolean) {
      muted = value;
      master.gain.cancelScheduledValues(context.currentTime);
      master.gain.setValueAtTime(value ? 0 : volume * 0.18, context.currentTime);
      // Not masa depan dibuang saat tab tersembunyi; tidak diputar kembali saat kembali.
      if (value) for (const voice of voices.keys()) if (voice !== drone) stop(voice);
    },
    map(active: boolean) {
      if (disposed) return;
      if (!active && drone) { stop(drone); drone = null; }
      if (!active || drone) return;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.035, context.currentTime);
      gain.connect(master);
      drone = context.createOscillator();
      drone.type = "sine";
      drone.frequency.setValueAtTime(55, context.currentTime);
      drone.connect(gain);
      drone.onended = () => { gain.disconnect(); };
      voices.set(drone, gain);
      drone.start();
    },
    cue(cue: SoundCue): boolean {
      if (disposed || muted || volume === 0 || context.state !== "running") return false;
      const now = context.currentTime;
      const priority = cue === "approval" ? 2 : 1;
      // Gabungkan ledakan event; keputusan selalu boleh mendahului transmisi biasa.
      if (now - lastCueAt < 0.8 && priority <= lastPriority) return false;
      lastCueAt = now;
      lastPriority = priority;
      for (const note of notesFor(cue)) {
        const voice = context.createOscillator();
        const gain = context.createGain();
        const start = now + note.offset;
        voice.type = "sine";
        voice.frequency.setValueAtTime(note.frequency, start);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.1, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
        voice.connect(gain);
        gain.connect(master);
        voices.set(voice, gain);
        voice.onended = () => { voices.delete(voice); voice.disconnect(); gain.disconnect(); };
        voice.start(start);
        voice.stop(start + note.duration + 0.02);
      }
      return true;
    },
    dispose() {
      disposed = true;
      master.gain.setValueAtTime(0, context.currentTime);
      for (const voice of voices.keys()) stop(voice);
      drone = null;
      master.disconnect();
    },
  };
}
