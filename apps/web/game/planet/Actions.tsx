"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { GalaxyPersona, GalaxyStation, StationSession } from "../types";
import { useGalaxy } from "../store";
import { Button, Switch } from "../ui";
import { relativeTime, STATUS } from "./helpers";
import type { PersonaDetail } from "./types";
import styles from "./planet.module.css";

export function MissionTab({ persona, detail }: { persona: GalaxyPersona; detail: PersonaDetail | null }) {
  const [confirm, setConfirm] = useState<{ id: string; action: "run" | "dry" | "toggle" } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  async function submit() {
    if (!confirm || lock.current) return;
    const job = persona.jobs.find((j) => j.id === confirm.id);
    if (!job) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const toggle = confirm.action === "toggle";
      await api("POST", `/jobs/${encodeURIComponent(persona.id)}/${encodeURIComponent(job.id)}/${toggle ? "toggle" : "run"}`,
        toggle ? { enabled: !job.enabled } : confirm.action === "dry" ? { dry: true } : {});
      useGalaxy.getState().transmit({ kind: "ok", text: toggle ? `${job.title} ${job.enabled ? "dinonaktifkan" : "diaktifkan"}.` : `${confirm.action === "dry" ? "Uji coba" : "Misi"} ${job.title} masuk antrean.` });
      setConfirm(null); await useGalaxy.getState().refreshGalaxy();
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <><h2>Misi planet</h2><p className={styles.muted}>Atur jadwal, jalankan, atau uji lebih dulu.</p>
    {!persona.jobs.length && <p>Belum ada misi di planet ini.</p>}
    {persona.jobs.map((job) => {
      const status = STATUS[job.lastStatus ?? ""] ?? { label: job.lastStatus ? "Belum diketahui" : "Belum berjalan", tone: "neutral" };
      const event = detail?.spec?.jobs.find((j) => j.id === job.id)?.trigger === "event" || job.label === "Pemicu: webhook";
      return <article key={job.id} className={styles.row}>
        <div className={styles.rowHeading}><h3>{job.title}</h3><span className={styles.badge} data-tone={status.tone}>{status.label}</span></div>
        <p className={styles.schedule}>{event ? <Link href="/mesin/pemicu">Pemicu: webhook →</Link> : job.label || "Jalankan saat diperlukan"}</p>
        {!event && <p className={styles.muted}>Berikutnya: {job.enabled ? relativeTime(job.nextAt, now) : "Misi nonaktif"}</p>}
        <div className={styles.actions}>
          <Switch
            checked={job.enabled}
            label={job.enabled ? "Aktif" : "Nonaktif"}
            aria-label={`Aktifkan ${job.title}`}
            disabled={busy}
            onClick={() => { setError(null); setConfirm({ id: job.id, action: "toggle" }); }}
          />
          <Button disabled={busy} onClick={() => { setError(null); setConfirm({ id: job.id, action: "run" }); }}>Jalankan</Button>
          <Button variant="ghost" disabled={busy} onClick={() => { setError(null); setConfirm({ id: job.id, action: "dry" }); }}>Uji coba</Button>
        </div>
        {confirm?.id === job.id && <div className={styles.confirm} role="group" aria-label="Konfirmasi misi">
          <p>{confirm.action === "toggle" ? `${job.enabled ? "Nonaktifkan" : "Aktifkan"} misi ini?` : confirm.action === "dry" ? "Uji coba misi ini? Tindakan yang perlu izin tetap menunggu keputusanmu." : "Jalankan misi ini sekarang? Tindakan yang perlu izin tetap menunggu keputusanmu."}</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.actions}><Button disabled={busy} onClick={() => void submit()}>{busy ? "Memproses…" : "Ya, lanjutkan"}</Button><Button variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>Batal</Button></div>
        </div>}
      </article>;
    })}</>;
}

const SESSION: Record<StationSession, string> = { active: "Aktif", expired: "Kedaluwarsa", unknown: "Belum dicek", error: "Gagal diperiksa" };
export function StationTab({ stations }: { stations: GalaxyStation[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const [message, setMessage] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, StationSession>>({});
  async function act(id: string, action: "login" | "check") {
    if (lock.current) return;
    lock.current = true; setBusy(id); setError(null);
    try {
      const result = await api<{ message?: string; status?: StationSession }>("POST", `/profiles/${encodeURIComponent(id)}/${action}`, {});
      const text = result.message ?? `Pemeriksaan selesai: ${SESSION[result.status ?? "unknown"]}.`;
      setMessage((prev) => ({ ...prev, [id]: text }));
      if (result.status) setChecked((prev) => ({ ...prev, [id]: result.status! }));
      useGalaxy.getState().transmit({ kind: result.status === "error" ? "bad" : "ok", text });
      await useGalaxy.getState().refreshGalaxy();
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(null); }
  }
  return <><h2>Stasiun planet</h2><p className={styles.muted}>Login sendiri di Mac mini. Claudia tidak pernah mengetik atau menyimpan kata sandi.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!stations.length && <p>Belum ada stasiun untuk planet ini.</p>}
    {stations.map((station) => {
      const session = checked[station.id] ?? station.session;
      return <article key={station.id} className={styles.row}>
        <div className={styles.rowHeading}><h3>{station.label}</h3><span className={styles.badge} data-tone={session === "active" ? "ok" : session === "expired" || session === "error" ? "bad" : "neutral"}>{SESSION[session]}</span></div>
        <div className={styles.actions}><Button disabled={busy !== null} onClick={() => void act(station.id, "login")}>Login</Button><Button variant="ghost" disabled={busy !== null} onClick={() => void act(station.id, "check")}>Periksa</Button></div>
        {busy === station.id && <p role="status">Memproses stasiun…</p>}
        {message[station.id] && <p role="status">{message[station.id]}</p>}
      </article>;
    })}</>;
}
