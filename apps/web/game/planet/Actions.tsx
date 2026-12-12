"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { GalaxyPersona, GalaxyStation, StationSession } from "../types";
import { useGalaxy } from "../store";
import { Button, Switch } from "../ui";
import { blockedStations, browseOption, relativeTime, STATUS } from "./helpers";
import type { PersonaDetail, StationProfile } from "./types";
import styles from "./planet.module.css";

const BROWSE_LABEL = "Izinkan klik untuk membuka menu (tanpa mengisi form)";

export function MissionTab({ persona, detail, onChanged }: { persona: GalaxyPersona; detail: PersonaDetail | null; onChanged: () => Promise<void> }) {
  const [confirm, setConfirm] = useState<{ id: string; action: "run" | "dry" | "toggle" | "browse" } | null>(null);
  const [station, setStation] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loginNote, setLoginNote] = useState<string | null>(null);
  async function login(stationId: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const r = await api<{ message?: string }>("POST", `/profiles/${encodeURIComponent(stationId)}/login`, {});
      setLoginNote(`${r.message ?? "Chrome dibuka di Mac mini."} Setelah itu buka tab Stasiun dan tekan Periksa; misi dilanjutkan otomatis.`);
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  async function submit() {
    if (!confirm || lock.current) return;
    const job = persona.jobs.find((j) => j.id === confirm.id);
    if (!job) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      if (confirm.action === "browse") {
        const option = browseOption(detail?.spec?.jobs.find((j) => j.id === job.id), detail?.spec?.browser_profiles);
        if (!option) return;
        const pick = option.choices.length ? station[job.id] ?? option.choices[0]!.id : undefined;
        await api("POST", `/jobs/${encodeURIComponent(persona.id)}/${encodeURIComponent(job.id)}/browse`, { enabled: !option.enabled, ...(pick && !option.enabled ? { station: pick } : {}) });
        useGalaxy.getState().transmit({ kind: "ok", text: option.enabled ? `Klik menu dikunci lagi untuk ${job.title}.` : `Klik menu diizinkan untuk ${job.title}. Claudia tetap bertanya setiap misi ini jalan.` });
        setConfirm(null); await onChanged(); await useGalaxy.getState().refreshGalaxy();
        return;
      }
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
      const browse = browseOption(detail?.spec?.jobs.find((j) => j.id === job.id), detail?.spec?.browser_profiles);
      const browseAt = browse?.stations.length ? browse.stations.map((s) => s.label).join(", ") : browse?.choices.find((c) => c.id === (station[job.id] ?? browse.choices[0]?.id))?.label ?? "";
      return <article key={job.id} className={styles.row}>
        <div className={styles.rowHeading}><h3>{job.title}</h3><span className={styles.badge} data-tone={status.tone}>{status.label}</span></div>
        <p className={styles.schedule}>{event ? <Link href="/mesin/pemicu">Pemicu: webhook →</Link> : job.label || "Jalankan saat diperlukan"}</p>
        {!event && <p className={styles.muted}>Berikutnya: {job.enabled ? relativeTime(job.nextAt, now) : "Misi nonaktif"}</p>}
        {job.lastStatus === "blocked" && (() => {
          const waiting = blockedStations(detail?.spec?.jobs.find((j) => j.id === job.id)?.requires_profiles, persona.stations);
          return waiting.length ? <div className={styles.confirm} role="group" aria-label="Misi menunggu login">
            <p>Misi ini menunggu kamu login ke {waiting.map((s) => s.label).join(", ")}. Login dilakukan sendiri di layar Mac mini.</p>
            {loginNote && <p className={styles.muted}>{loginNote}</p>}
            <div className={styles.actions}>{waiting.map((s) => <Button key={s.id} disabled={busy} onClick={() => void login(s.id)}>Login ke stasiun {s.label}</Button>)}</div>
          </div> : null;
        })()}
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
        {browse && <div className={styles.option}>
          <Switch checked={browse.enabled} label={BROWSE_LABEL} aria-label={`${BROWSE_LABEL}: ${job.title}`} disabled={busy}
            onClick={() => { setError(null); setConfirm({ id: job.id, action: "browse" }); }} />
          {browse.enabled && <p className={styles.muted}>Setiap kali misi ini jalan, Claudia bertanya dulu sebelum mengklik menu di {browseAt}. Mengetik dan mengisi form tetap terkunci.</p>}
        </div>}
        {confirm?.id === job.id && <div className={styles.confirm} role="group" aria-label="Konfirmasi misi">
          <p>{confirm.action === "browse" ? (browse?.enabled
            ? `Kunci lagi klik menu untuk misi ini? Claudia kembali hanya boleh melihat di ${browseAt}.`
            : `Izinkan klik menu di ${browseAt} untuk misi ini? Claudia tetap bertanya satu kali setiap misi jalan, dan mengisi form tetap terkunci. Perlu diingat: satu klik bisa memicu aksi di situs, misalnya tautan "Hapus". Kalau alamat halamannya tetap, lebih aman menambahkannya di tab Stasiun.`)
            : confirm.action === "toggle" ? `${job.enabled ? "Nonaktifkan" : "Aktifkan"} misi ini?` : confirm.action === "dry" ? "Uji coba misi ini? Tindakan yang perlu izin tetap menunggu keputusanmu." : "Jalankan misi ini sekarang? Tindakan yang perlu izin tetap menunggu keputusanmu."}</p>
          {confirm.action === "browse" && browse && !browse.enabled && browse.choices.length > 1 && <label className={styles.field}>Stasiun yang boleh diklik
            <select value={station[job.id] ?? browse.choices[0]!.id} disabled={busy} onChange={(e) => setStation((prev) => ({ ...prev, [job.id]: e.target.value }))}>
              {browse.choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select></label>}
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.actions}><Button disabled={busy} onClick={() => void submit()}>{busy ? "Memproses…" : "Ya, lanjutkan"}</Button><Button variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>Batal</Button></div>
        </div>}
      </article>;
    })}</>;
}

const SESSION: Record<StationSession, string> = { active: "Aktif", expired: "Kedaluwarsa", unknown: "Belum dicek", error: "Gagal diperiksa" };
export function StationTab({ stations, profiles, onChanged }: { stations: GalaxyStation[]; profiles: StationProfile[]; onChanged: () => Promise<void> }) {
  const [draft, setDraft] = useState<Record<string, { url: string; name: string }>>({});
  const [pageError, setPageError] = useState<Record<string, string>>({});
  async function changePages(id: string, method: "POST" | "DELETE", body: { url: string; name?: string }) {
    if (lock.current) return;
    lock.current = true; setBusy(id); setPageError((prev) => ({ ...prev, [id]: "" }));
    try {
      await api(method, `/profiles/${encodeURIComponent(id)}/pages`, body);
      if (method === "POST") setDraft((prev) => ({ ...prev, [id]: { url: "", name: "" } }));
      useGalaxy.getState().transmit({ kind: "ok", text: method === "POST" ? "Halaman ditambahkan." : "Halaman dihapus dari daftar." });
      await onChanged();
    } catch (e) { setPageError((prev) => ({ ...prev, [id]: (e as Error).message })); }
    finally { lock.current = false; setBusy(null); }
  }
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
        {(() => {
          const profile = profiles.find((p) => p.id === station.id);
          if (!profile) return null;
          const pages = profile.pages ?? [];
          const value = draft[station.id] ?? { url: "", name: "" };
          return <section className={styles.pages} aria-label={`Halaman yang sering dibuka di ${station.label}`}>
            <h4>Halaman yang sering dibuka</h4>
            <p className={styles.muted}>{profile.sensitive
              ? "Di stasiun ini Claudia boleh melihat, tetapi klik menunggu izinmu. Alamat di daftar ini dibuka langsung, tanpa klik."
              : "Alamat yang dibuka Claudia langsung saat bekerja di stasiun ini."}</p>
            {pages.length > 0 && <ul className={styles.pageList}>
              {pages.map((page) => <li key={page.url}><span><b>{page.name}</b><small className={styles.muted}>{page.url}</small></span>
                <Button variant="ghost" size="sm" aria-label={`Hapus halaman ${page.name}`} disabled={busy !== null} onClick={() => void changePages(station.id, "DELETE", { url: page.url })}>Hapus</Button></li>)}
            </ul>}
            {!pages.length && <p className={styles.muted}>Belum ada. Buka halamannya di browser-mu, salin alamat dari bilah alamat, lalu tempel di sini.</p>}
            <form onSubmit={(e) => { e.preventDefault(); if (value.url.trim()) void changePages(station.id, "POST", { url: value.url.trim(), ...(value.name.trim() ? { name: value.name.trim() } : {}) }); }}>
              <label className={styles.field}>Alamat halaman<input type="url" inputMode="url" required maxLength={2000} value={value.url} disabled={busy !== null}
                onChange={(e) => { setDraft((prev) => ({ ...prev, [station.id]: { ...value, url: e.target.value } })); setPageError((prev) => ({ ...prev, [station.id]: "" })); }} placeholder="https://… tempel dari bilah alamat" /></label>
              <label className={styles.field}>Nama halaman (boleh kosong)<input maxLength={80} value={value.name} disabled={busy !== null}
                onChange={(e) => setDraft((prev) => ({ ...prev, [station.id]: { ...value, name: e.target.value } }))} placeholder="Misalnya, Rekap nilai" /></label>
              {pageError[station.id] && <p role="alert" className={styles.error}>{pageError[station.id]}</p>}
              <div className={styles.actions}><Button type="submit" variant="ghost" disabled={busy !== null || !value.url.trim()}>Tambah halaman</Button></div>
            </form>
          </section>;
        })()}
      </article>;
    })}</>;
}
