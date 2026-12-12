"use client";
import { useEffect, useState } from "react";
import { api, fmtDate } from "@/lib/client";
import { Button } from "../ui/Button";
import { fileSize } from "./helpers";
import type { ResultFile } from "./types";
import styles from "./planet.module.css";

/** Berkas hasil misi (C4): tabel dan rekap yang ditulis kru, bisa diunduh. */
export function ResultsTab({ id }: { id: string }) {
  const [files, setFiles] = useState<ResultFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api<{ files: ResultFile[] }>("GET", `/personas/${encodeURIComponent(id)}/results`)
      .then((d) => { setFiles(d.files); setError(null); })
      .catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <><h2>Hasil misi</h2><p className={styles.muted}>Tabel dan rekap buatan kru. Yang terbaru di atas; juga dikirim ke chat bila Telegram atau WhatsApp tersambung.</p>
    {error && <div role="alert" className={styles.error}><p>{error}</p><Button variant="ghost" onClick={() => void load()}>Coba lagi</Button></div>}
    {!files && !error && <p role="status">Memuat hasil…</p>}
    {files && !files.length && <p>Belum ada berkas hasil. Jalankan misi, atau coba dengan berkas dari langkah terakhir pembuatan planet.</p>}
    {files?.map((f) => <article key={f.name} className={styles.row}>
      <h3>{f.name}</h3><p className={styles.muted}>{fileSize(f.size)} · {fmtDate(f.modified)}</p>
      <div className={styles.actions}><a className={styles.download} href={`/api/d/personas/${encodeURIComponent(id)}/results/${encodeURIComponent(f.name)}`} download={f.name}>Unduh</a></div>
    </article>)}
  </>;
}
