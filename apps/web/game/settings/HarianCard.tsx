"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Button } from "../ui";
import { StatusPill, SwitchRow } from "./Controls";
import { checkDaily, DAILY_DEFAULT, PHOTO_CHOICES, REMINDER_CHOICES } from "./harian";
import type { DailyDto } from "./types";
import styles from "./settings.module.css";

/** Pengaturan → Kanal chat → "Putaran harian di HP" (Fase U). */
export function HarianCard({
  value,
  disabled,
  onSaved,
  onFeedback,
}: {
  value?: DailyDto;
  disabled?: boolean;
  onSaved(): Promise<void> | void;
  onFeedback(text: string): void;
}) {
  const [d, setD] = useState<DailyDto>(value ?? DAILY_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (value) setD(value);
  }, [value]);

  const save = async (next: DailyDto, message: string) => {
    setErr(null);
    const check = checkDaily(next);
    if (!check.ok) {
      setErr(check.error);
      return;
    }
    setBusy(true);
    try {
      await api("PUT", "/settings", { daily: check.value });
      setD(check.value);
      await onSaved();
      onFeedback(message);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const off = disabled || busy;

  return (
    <div id="putaran-harian" className={styles.subCard} aria-labelledby="putaran-harian-judul">
      <div className={styles.subCardHead}>
        <h3 id="putaran-harian-judul" className={styles.subTitle}>Putaran harian di HP</h3>
        <StatusPill tone={d.morningBrief.enabled ? "ok" : "muted"}>
          {d.morningBrief.enabled ? `Ringkasan pagi ${d.morningBrief.time}` : "Ringkasan pagi mati"}
        </StatusPill>
      </div>
      <p className={styles.helpText}>
        Berlaku untuk Telegram dan WhatsApp. Menyetujui keputusan dari HP selalu dua kali tekan, dan keputusan yang terlalu
        panjang untuk chat hanya bisa disetujui di Claudia.
      </p>

      <div className={styles.field}>
        <label htmlFor="harian-pengingat" className={styles.label}>
          Ingatkan keputusan sebelum hangus
        </label>
        <select
          id="harian-pengingat"
          className={styles.select}
          value={d.reminderHours}
          disabled={off}
          onChange={(e) => void save({ ...d, reminderHours: Number(e.target.value) }, "Pengingat keputusan tersimpan.")}
        >
          {REMINDER_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <p className={styles.helpText}>Pengingat dikirim sekali. Saat keputusan hangus, Claudia mengabari dan menawarkan “Siapkan lagi”.</p>
      </div>

      <div className={styles.switchGroup}>
        <SwitchRow
          label="Ringkasan pagi"
          description="Sekali sehari: misi yang selesai, yang gagal, keputusan yang menunggu, dan sisa energi."
          checked={d.morningBrief.enabled}
          disabled={off}
          onChange={(enabled) =>
            void save({ ...d, morningBrief: { ...d.morningBrief, enabled } }, enabled ? "Ringkasan pagi dinyalakan." : "Ringkasan pagi dimatikan.")
          }
        />
      </div>
      <form
        className={styles.field}
        onSubmit={(e) => {
          e.preventDefault();
          void save(d, "Jam ringkasan pagi tersimpan.");
        }}
      >
        <label htmlFor="harian-jam" className={styles.label}>
          Jam kirim ringkasan
        </label>
        <input
          id="harian-jam"
          type="time"
          className={styles.input}
          value={d.morningBrief.time}
          disabled={off || !d.morningBrief.enabled}
          onChange={(e) => setD({ ...d, morningBrief: { ...d.morningBrief, time: e.target.value } })}
        />
        <div className={styles.actions}>
          <Button type="submit" variant="ghost" size="sm" disabled={off || !d.morningBrief.enabled}>
            Simpan jam
          </Button>
        </div>
      </form>

      <div className={styles.field}>
        <label htmlFor="harian-foto" className={styles.label}>
          Foto yang kamu kirim ke Claudia
        </label>
        <select
          id="harian-foto"
          className={styles.select}
          value={d.photos}
          disabled={off}
          onChange={(e) => void save({ ...d, photos: e.target.value as DailyDto["photos"] }, "Pilihan foto tersimpan.")}
        >
          {PHOTO_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <p className={styles.helpText}>Foto maksimal 10 MB. Isinya ikut dikirim ke AI saat Claudia membacanya, misalnya bila kamu memilih “kerjakan”.</p>
      </div>

      <form
        className={styles.field}
        onSubmit={(e) => {
          e.preventDefault();
          void save(d, "Alamat Claudia dari HP tersimpan.");
        }}
      >
        <label htmlFor="harian-alamat" className={styles.label}>
          Alamat Claudia dari HP (tidak wajib)
        </label>
        <input
          id="harian-alamat"
          className={`${styles.input} ${styles.monoInput}`}
          value={d.webUrl}
          disabled={off}
          onChange={(e) => setD({ ...d, webUrl: e.target.value })}
          placeholder="mis. https://mac-mini.nama-kamu.ts.net"
        />
        <p className={styles.helpText}>
          Dipakai untuk tautan “Lihat lengkap di Claudia” pada keputusan yang panjang. Kosongkan bila HP belum tersambung lewat
          Tailscale; Claudia akan meminta kamu membukanya di Mac.
        </p>
        <div className={styles.actions}>
          <Button type="submit" variant="ghost" size="sm" disabled={off}>
            Simpan alamat
          </Button>
        </div>
      </form>

      {err && (
        <p className={styles.inlineError} role="alert">
          {err}
        </p>
      )}
    </div>
  );
}
