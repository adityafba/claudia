"use client";
import { useEffect, useId, useReducer, useRef, useState } from "react";
import { micBusy, micTransition, recorderMime } from "./mic-state";
import styles from "./mic.module.css";

interface Recording {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  context?: AudioContext;
  frame?: number;
  timer?: ReturnType<typeof setTimeout>;
  controller: AbortController;
  stopRequested: boolean;
  cancelled: boolean;
}

/** Records only on user action. The caller receives a draft, never a send action. */
export function MicButton({ onTranscript, disabled = false, maxDurationSec = 180, label = "Mikrofon", onBusyChange }: {
  onTranscript(text: string): void;
  disabled?: boolean;
  maxDurationSec?: number;
  label?: string;
  onBusyChange?(busy: boolean): void;
}) {
  const [state, dispatch] = useReducer(micTransition, "idle");
  const [error, setError] = useState("");
  const [level, setLevel] = useState(0);
  const session = useRef<Recording | null>(null);
  const callbacks = useRef({ onTranscript, onBusyChange });
  callbacks.current = { onTranscript, onBusyChange };
  const touch = useRef<{ at: number; starting: boolean } | null>(null);
  const statusId = useId();

  function release(r: Recording) {
    if (r.timer) clearTimeout(r.timer);
    if (r.frame) cancelAnimationFrame(r.frame);
    r.stream?.getTracks().forEach((track) => track.stop());
    void r.context?.close().catch(() => {});
  }
  useEffect(() => {
    callbacks.current.onBusyChange?.(micBusy(state));
  }, [state]);
  useEffect(() => () => {
    const r = session.current;
    if (r) { r.cancelled = true; r.controller.abort(); if (r.recorder?.state === "recording") r.recorder.stop(); release(r); }
    callbacks.current.onBusyChange?.(false);
  }, []);

  function stop() {
    const r = session.current;
    if (!r) return;
    r.stopRequested = true;
    if (r.recorder?.state === "recording") { dispatch("stop"); r.recorder.stop(); }
  }
  async function start() {
    if (disabled || session.current) return;
    const r: Recording = { controller: new AbortController(), stopRequested: false, cancelled: false };
    session.current = r;
    setError("");
    dispatch("start");
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Mikrofon belum didukung di sini. Buka Claudia lewat aplikasi Mac atau peramban terbaru.");
      r.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (r.cancelled) { release(r); return; }
      const mimeType = recorderMime((mime) => MediaRecorder.isTypeSupported(mime));
      const recorder = new MediaRecorder(r.stream, mimeType ? { mimeType } : undefined);
      r.recorder = recorder;
      const chunks: Blob[] = [];
      let size = 0;
      recorder.ondataavailable = (event) => {
        if (!event.data.size || r.cancelled) return;
        size += event.data.size;
        if (size > 25 * 1024 * 1024) {
          r.cancelled = true; stop(); release(r); session.current = null;
          setError("Rekaman terlalu besar. Coba rekaman lebih pendek."); dispatch("fail");
        } else chunks.push(event.data);
      };
      recorder.onerror = () => {
        r.cancelled = true; release(r); session.current = null;
        setError("Rekaman terputus. Coba mulai lagi."); dispatch("fail");
      };
      recorder.onstop = async () => {
        release(r);
        if (r.cancelled) return;
        dispatch("stop");
        setLevel(0);
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
          if (!blob.size) throw new Error("Rekaman kosong. Coba berbicara lalu hentikan mikrofon.");
          const res = await fetch("/api/d/transcribe", { method: "POST", headers: { "content-type": blob.type }, body: blob, signal: r.controller.signal });
          const data = await res.json() as { text?: string; error?: string };
          if (!res.ok) throw new Error(data.error || "Suara belum dapat ditranskripsi. Coba lagi.");
          if (!data.text?.trim()) throw new Error("Belum terdengar ucapan. Coba lagi.");
          if (!r.cancelled) { callbacks.current.onTranscript(data.text); dispatch("done"); }
        } catch (e) {
          if (!r.cancelled) { setError(e instanceof Error ? e.message : "Transkripsi gagal. Coba lagi."); dispatch("fail"); }
        } finally { if (session.current === r) session.current = null; }
      };
      recorder.start(250);
      dispatch("ready");
      // Meter is optional when a browser cannot initialize Web Audio; recording still works.
      try {
        r.context = new AudioContext();
        const analyser = r.context.createAnalyser();
        analyser.fftSize = 256;
        r.context.createMediaStreamSource(r.stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const update = () => {
          if (r.cancelled || recorder.state !== "recording") return;
          analyser.getByteTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length);
          setLevel(Math.min(1, rms * 5));
          r.frame = requestAnimationFrame(update);
        };
        update();
      } catch { /* Some WKWebView versions have recording without Web Audio. */ }
      r.timer = setTimeout(stop, Math.min(180, Math.max(1, maxDurationSec)) * 1000);
      if (r.stopRequested) stop();
    } catch (e) {
      release(r);
      if (session.current === r) session.current = null;
      if (r.cancelled) return;
      if (e instanceof DOMException && ["NotAllowedError", "PermissionDeniedError"].includes(e.name)) dispatch("denied");
      else { setError(e instanceof Error ? e.message : "Mikrofon belum dapat dipakai."); dispatch("fail"); }
    }
  }
  const message = state === "denied"
    ? "Mikrofon tidak diizinkan. Izinkan mikrofon lewat ikon izin situs di peramban, atau Pengaturan Sistem → Privasi & Keamanan → Mikrofon → Claudia."
    : state === "error" ? `Galat: ${error}`
    : state === "requesting" ? "Menunggu izin mikrofon…"
    : state === "listening" ? "Sedang mendengar. Tekan lagi untuk selesai."
    : state === "transcribing" ? "Mentranskripsi di Mac ini…"
    : "Ketuk untuk bicara; tahan untuk bicara di layar sentuh. Periksa teks sebelum dikirim.";
  return <div className={styles.root}>
    <button type="button" className={styles.button} data-recording={state === "listening" || undefined}
      disabled={disabled || state === "transcribing"}
      aria-label={state === "listening" ? "Hentikan rekaman" : label} aria-pressed={state === "listening"} aria-describedby={statusId}
      onPointerDown={(event) => {
        if (event.pointerType !== "touch") return;
        event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
        touch.current = { at: Date.now(), starting: state !== "listening" };
        if (state === "listening") stop(); else void start();
      }}
      onPointerUp={(event) => {
        if (event.pointerType !== "touch") return;
        event.preventDefault();
        if (touch.current?.starting && Date.now() - touch.current.at >= 350) stop();
        touch.current = null;
      }}
      onPointerCancel={() => { if (touch.current?.starting) stop(); touch.current = null; }}
      onClick={(event) => {
        if ((event.nativeEvent as PointerEvent).pointerType === "touch") return;
        if (state === "listening") stop(); else void start();
      }}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8">
        {state === "listening" ? <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /> : <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" /></>}
      </svg>
      <span>{state === "listening" ? "Selesai" : state === "transcribing" ? "Memproses…" : label}</span>
    </button>
    {state === "listening" && <meter aria-label="Tingkat suara mikrofon" className={styles.meter} min={0} max={1} value={level} />}
    <span id={statusId} role="status" aria-live="polite" className={state === "idle" ? styles.hint : styles.status}>{message}</span>
  </div>;
}
