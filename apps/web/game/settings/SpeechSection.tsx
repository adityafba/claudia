"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { MicButton } from "../ui/MicButton";
import { SectionHeader, SwitchRow, StatusPill } from "./Controls";
import styles from "./settings.module.css";

interface Model { name: string; present: boolean; size: number; downloadSize: string }
interface SpeechStatus {
  engine: "off" | "whisper-local"; model: string; models: Model[];
  download: { name: string; state: "downloading" | "checking" | "done" | "error"; received: number; total: number; error?: string } | null;
}
export function SpeechSection() {
  const { data, error, reload } = useApi<SpeechStatus>("/speech/status", 1000);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [transcript, setTranscript] = useState("");
  const downloading = data?.download && ["downloading", "checking"].includes(data.download.state);
  const selected = data?.models.find((m) => m.name === data.model);
  async function action(method: string, route: string, body: unknown) {
    setBusy(true); setActionError("");
    try { await api(method, route, body); await reload(); }
    catch (e) { setActionError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <Panel as="section" id="suara" className={styles.section} aria-labelledby="sec-suara">
    <SectionHeader id="sec-suara" title="Suara" help="Suara diubah menjadi teks di Mac ini (whisper). Rekamannya tidak dikirim ke internet; teks hasilnya diperlakukan seperti pesan biasa." />
    <p className={styles.helpText}>Unduh model sekali untuk memakai mikrofon. Rekaman diubah menjadi teks yang bisa kamu periksa dan sunting sebelum dikirim. Model kecil lebih cepat; model lebih besar biasanya lebih teliti.</p>
    {(error || actionError) && <p role="alert" className={styles.inlineError}>{actionError || error}</p>}
    {!data && !error && <p role="status">Memeriksa suara…</p>}
    {data && <>
      <SwitchRow label="Input suara" description="Gunakan mikrofon untuk menjawab wawancara dan menulis perintah."
        checked={data.engine === "whisper-local"} disabled={busy}
        onChange={(enabled) => void action("PUT", "/speech", { engine: enabled ? "whisper-local" : "off", model: data.model })} />
      <div className={styles.field}>
        <label htmlFor="speech-model" className={styles.label}>Model suara</label>
        <select id="speech-model" className={styles.select} value={data.model} disabled={busy || !!downloading}
          onChange={(e) => void action("PUT", "/speech", { engine: data.engine, model: e.target.value })}>
          {data.models.map((m) => <option key={m.name} value={m.name}>{m.name} · {m.downloadSize}{m.name === "small" ? " · disarankan untuk bahasa Indonesia" : ""}</option>)}
        </select>
      </div>
      <StatusPill tone={selected?.present ? "ok" : "muted"}>{selected?.present ? `Tersedia · ${(selected.size / 1_000_000).toFixed(0)} MB` : "Belum diunduh"}</StatusPill>
      <div className={styles.actions}>
        <Button variant="primary" disabled={busy || !!downloading || selected?.present} onClick={() => void action("POST", "/speech/model", { name: data.model })}>Unduh model ({selected?.downloadSize})</Button>
        <Button variant="ghost" disabled={busy || !!downloading} onClick={() => void action("DELETE", "/speech/model", { name: data.model })}>Hapus model</Button>
      </div>
      {data.download && <div role="status" aria-live="polite">
        {downloading ? <>
          <p>{data.download.state === "checking" ? "Memeriksa model…" : `Mengunduh ${data.download.name} · ${(data.download.received / 1_000_000).toFixed(0)}${data.download.total ? ` / ${(data.download.total / 1_000_000).toFixed(0)}` : ""} MB`}</p>
          <progress aria-label="Kemajuan unduhan model" max={data.download.total || 1} value={data.download.total ? data.download.received : undefined} />
        </> : data.download.state === "error" ? <p>{data.download.error}</p> : <p>Model selesai diunduh dan diperiksa.</p>}
      </div>}
      <div className={styles.field}>
        <h3 className={styles.subTitle}>Uji mikrofon</h3>
        <p className={styles.helpText}>Tekan lalu ucapkan sesuatu selama 3 detik. Hasil uji tampil di bawah ini.</p>
        <MicButton label="Uji mikrofon" maxDurationSec={3} disabled={busy || data.engine === "off" || !selected?.present} onTranscript={setTranscript} />
        {transcript && <p role="status">Terdengar: «{transcript}»</p>}
      </div>
    </>}
  </Panel>;
}
