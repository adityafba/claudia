"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button, Switch } from "../ui";
import { useGalaxy } from "../store";
import { computerUseYaml } from "./helpers";
import type { PersonaDetail } from "./types";
import styles from "./planet.module.css";

export function ComputerUseEditor({ id, spec, onSaved }: { id: string; spec: NonNullable<PersonaDetail["spec"]>; onSaved(): Promise<void> }) {
  const saved = spec.policy?.computer_use ?? { enabled: false, apps: [] };
  const [enabled, setEnabled] = useState(saved.enabled);
  const [apps, setApps] = useState(saved.apps.join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError(null);
    try {
      const yaml = computerUseYaml(spec, enabled, apps);
      setBusy(true);
      await api("PUT", `/personas/${encodeURIComponent(id)}/yaml`, { yaml });
      await onSaved();
      useGalaxy.getState().transmit({ text: "Aturan aplikasi desktop disimpan. Buka sesi baru agar aturan terpakai.", kind: "ok" });
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <form className={styles.computerUse} onSubmit={submit} aria-labelledby="computer-use-title">
    <div className={styles.rowHeading}>
      <h3 id="computer-use-title">Aplikasi desktop</h3>
      <Switch checked={enabled} label={enabled ? "Aktif" : "Nonaktif"} aria-label="Izinkan aplikasi desktop" disabled={busy}
        onClick={() => setEnabled(!enabled)} />
    </div>
    <p className={styles.muted}>Hanya saat kamu membuka sesi interaktif. Misi terjadwal selalu berjalan tanpa kendali layar.</p>
    <label className={styles.field} htmlFor="computer-use-apps">Aplikasi yang boleh dipakai
      <textarea id="computer-use-apps" rows={3} value={apps} disabled={busy} aria-describedby="computer-use-help"
        placeholder={"Contoh: Pages\nNumbers"} onChange={(event) => setApps(event.target.value)} />
    </label>
    <p id="computer-use-help" className={styles.muted}>Satu nama aplikasi per baris. Simpan aturan, lalu aktifkan computer-use lewat /mcp di sesi Claude dan setujui hanya aplikasi ini. Daftar ini adalah aturan kerja; izin tiap aplikasi tetap kamu putuskan di sesi.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <Button type="submit" size="sm" disabled={busy}>{busy ? "Menyimpan…" : "Simpan aturan"}</Button>
  </form>;
}
