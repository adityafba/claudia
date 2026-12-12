"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Button } from "../ui";
import { updateSourceChange } from "./helpers";
import styles from "./settings.module.css";

/** Kolom yang sama di Pengaturan mudah dan Ruang mesin. */
export function UpdateSourceField({ url, disabled, onSaved }: { url: string | null; disabled: boolean; onSaved(): Promise<unknown> }) {
  const [draft, setDraft] = useState(url ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(url ?? ""); }, [url]);
  const change = updateSourceChange(draft, url);
  return <form className={styles.field} onSubmit={async (event) => {
    event.preventDefault();
    if (!change.canSave || disabled || saving) return;
    setSaving(true); setError(null); setMessage(null);
    try {
      await api("PUT", "/update/source", { url: change.url });
      await onSaved();
      setMessage("Sumber pembaruan disimpan.");
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }}>
    <label className={styles.label} htmlFor="pembaruan-sumber">Sumber pembaruan</label>
    <input className={styles.input} id="pembaruan-sumber" aria-describedby="pembaruan-sumber-bantuan" value={draft} disabled={disabled || saving} onChange={(event) => { setDraft(event.target.value); setMessage(null); }} />
    <p className={styles.helpText} id="pembaruan-sumber-bantuan">alamat repo git Claudia, mis. https://github.com/pemilik/claudia.git</p>
    <div className={styles.actions}><Button size="sm" variant="ghost" type="submit" disabled={disabled || saving || !change.canSave}>{saving ? "Menyimpan…" : "Simpan sumber"}</Button></div>
    {error && <p className={styles.inlineError} role="alert">{error}</p>}
    {message && <p className={styles.inlineInfo} role="status">{message}</p>}
  </form>;
}
