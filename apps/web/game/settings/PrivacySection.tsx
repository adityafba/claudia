"use client";
import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/client";
import { PrivacyNotice, validateBackupPassphrase, type PrivacyStatusDto } from "../privacy";
import { Button } from "../ui";
import { StatusPill } from "./Controls";
import { StationReadingSection } from "./StationReadingSection";
import styles from "./settings.module.css";

interface BackupResult {
  file: string;
  encrypted: boolean;
  copies: string[];
}

/**
 * Bagian Keamanan: penjelasan privasi (apa yang tetap di Mac, apa yang dikirim ke AI) dan cadangan terkunci sandi.
 * Sandi hanya dikirim ke Mac ini untuk mengunci arsip; tidak disimpan di mana pun.
 */
export function PrivacySection() {
  const privacy = useApi<PrivacyStatusDto>("/privacy");
  const settings = useApi<{ backup?: { secondDir: string } }>("/settings");
  const [pass, setPass] = useState("");
  const [repeat, setRepeat] = useState("");
  const [secondDir, setSecondDir] = useState("");
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<BackupResult | null>(null);

  const savedDir = settings.data?.backup?.secondDir ?? "";
  useEffect(() => {
    setSecondDir(savedDir);
    setCopy(!!savedDir);
  }, [savedDir]);

  async function makeBackup(e: React.FormEvent) {
    e.preventDefault();
    const invalid = validateBackupPassphrase(pass, repeat);
    if (invalid) return setError(invalid);
    if (copy && !secondDir.trim()) return setError("Isi alamat folder lokasi kedua, atau matikan salinannya.");
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      if (secondDir.trim() !== savedDir) await api("PUT", "/settings", { backupSecondDir: secondDir.trim() });
      setDone(await api<BackupResult>("POST", "/backup", { sandi: pass, keLokasiKedua: copy && !!secondDir.trim() }));
      setPass("");
      setRepeat("");
      await settings.reload();
    } catch (err) {
      setError((err as Error).message || "Cadangan belum berhasil dibuat.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={styles.subCard} id="privasi">
        <div className={styles.subCardHead}>
          <h3 className={styles.subTitle}>{privacy.data?.notice.title ?? "Privasi dan data"}</h3>
          {privacy.data && (
            <StatusPill tone={privacy.data.acknowledgedAt ? "ok" : "warn"}>
              {privacy.data.acknowledgedAt ? "Sudah dibaca" : "Belum dibaca"}
            </StatusPill>
          )}
        </div>
        {privacy.error && (
          <p className={styles.inlineError} role="alert">
            {privacy.error}
          </p>
        )}
        {!privacy.data && !privacy.error && <p role="status">Memuat penjelasan privasi…</p>}
        {privacy.data && <PrivacyNotice notice={privacy.data.notice} commandPersonas={privacy.data.commandPersonas} />}
      </div>

      <StationReadingSection />

      <form onSubmit={makeBackup} className={styles.subCard} id="cadangan">
        <h3 className={styles.subTitle}>Cadangan terkunci sandi</h3>
        <p className={styles.helpText}>
          Cadangan memuat seluruh persona, Arsip, pengaturan, dan kunci Claudia. Dengan sandi, arsipnya tidak bisa dibuka
          orang lain walau disknya hilang. Claudia tidak menyimpan sandi ini: bila lupa, arsip itu tidak bisa dibuka lagi.
        </p>
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="cadangan-sandi" className={styles.label}>
              Sandi cadangan (minimal 8 karakter)
            </label>
            <input id="cadangan-sandi" type="password" autoComplete="new-password" className={styles.input}
              value={pass} onChange={(e) => setPass(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="cadangan-sandi-ulang" className={styles.label}>
              Ulangi sandi
            </label>
            <input id="cadangan-sandi-ulang" type="password" autoComplete="new-password" className={styles.input}
              value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </div>
          <div className={`${styles.field} ${styles.fieldFull}`}>
            <label htmlFor="cadangan-lokasi" className={styles.label}>
              Lokasi kedua (opsional): folder di disk luar atau folder cloud
            </label>
            <input id="cadangan-lokasi" type="text" className={`${styles.input} ${styles.monoInput}`} spellCheck={false}
              placeholder="/Volumes/Cadangan/Claudia" value={secondDir}
              onChange={(e) => { setSecondDir(e.target.value); setCopy(!!e.target.value.trim()); }} />
            <p className={styles.helpText}>Hanya arsip yang terkunci yang disalin ke sana. Folder itu harus sudah ada.</p>
          </div>
        </div>
        {error && (
          <p className={styles.inlineError} role="alert">
            {error}
          </p>
        )}
        {done && (
          <p className={styles.inlineInfo} role="status">
            Cadangan terkunci dibuat: {done.file}
            {done.copies.length ? `. Salinan: ${done.copies.join(", ")}` : ""}. Simpan sandinya di tempat aman.
          </p>
        )}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {busy ? "Membuat cadangan…" : "Buat cadangan terkunci"}
          </Button>
        </div>
      </form>
    </>
  );
}
