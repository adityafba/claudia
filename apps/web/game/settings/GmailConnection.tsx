"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button } from "../ui";
import styles from "./team.module.css";

interface SignIn { id?: string; status: string; url?: string; expiresAt?: number; message: string }
export function googleLoginLink(value: string | undefined): string | null {
  try { const url = new URL(value ?? ""); return url.protocol === "https:" && url.hostname === "accounts.google.com" && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
export function GmailConnection({ enabled }: { enabled: boolean }) {
  const { data, error: statusError, reload } = useApi<SignIn>("/orca/google/connect", 2000);
  const [callback, setCallback] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setError(""); setCallback(""); setBusy(true);
    try { await api("POST", "/orca/google/connect"); await reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setError("");
    try { await api("POST", "/orca/google/callback", { id: data?.id, callback }); setCallback(""); await reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const link = googleLoginLink(data?.url);
  return <section aria-labelledby="sambungan-gmail"><h3 id="sambungan-gmail">Sambungan Gmail</h3>
    <p>Masuk melalui Google dengan akunmu. Claudia hanya menyediakan alat baca email; pengiriman email belum tersedia.</p>
    <Button disabled={!enabled || busy || data?.status === "waiting"} onClick={() => void start()}>Sambungkan Gmail</Button>
    {data && <p role="status">{data.message}</p>}
    {data?.status === "waiting" && <>
      {link && <a href={link} target="_blank" rel="noopener noreferrer">Buka login Google</a>}
      <p>Selesaikan dalam lima menit. Bila halaman akhir tidak bisa dibuka, salin alamat lengkapnya dari browser dan tempel di bawah ini.</p>
      <div className={styles.form}><label>Alamat halaman akhir login<input type="url" autoComplete="off" value={callback} onChange={(e) => setCallback(e.target.value)} /></label>
        <Button disabled={busy || !callback || !link} onClick={() => void submit()}>Selesaikan sambungan</Button></div>
    </>}
    {error && <p role="alert">{error}</p>}
    {statusError && <p role="alert">{statusError}</p>}
  </section>;
}
