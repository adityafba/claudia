"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { SectionHeader, SwitchRow } from "./Controls";
import { GmailConnection } from "./GmailConnection";
import { teamCapError, teamStatusText, type TeamStatus } from "./team";
import styles from "./settings.module.css";
import teamStyles from "./team.module.css";

export function TeamSection({ technical = false }: { technical?: boolean }) {
  const { data, error, loading, reload } = useApi<TeamStatus>("/orca");
  const { data: personas } = useApi<{ id: string; name?: string }[]>("/personas");
  const [cap, setCap] = useState<string | null>(null);
  const [persona, setPersona] = useState("");
  const [connectorPersona, setConnectorPersona] = useState("");
  const [personaCap, setPersonaCap] = useState("5");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const save = async (changes: Partial<TeamStatus["settings"]>) => {
    if (!data) return;
    setBusy(true); setFormError(""); setMessage("");
    try {
      await api("PUT", "/orca", { ...data.settings, ...changes });
      await reload(); setMessage("Pengaturan tim bantuan disimpan.");
    } catch (e) { setFormError((e as Error).message); }
    finally { setBusy(false); }
  };
  const currentCap = cap ?? String(data?.settings.dailyCap ?? 5);
  return <Panel as="section" id="tim-bantuan" className={styles.section} aria-labelledby="sec-tim-bantuan">
    <SectionHeader id="sec-tim-bantuan" title={technical ? "Orca — mesin bantuan" : "Tim bantuan AI"}
      help="Minta rekan AI lain membantu riset, draf, analisis, atau memeriksa hasil misi. Pilihan ini opsional." />
    {loading && <p role="status">Memeriksa tim bantuan…</p>}
    {error && <p role="alert" className={styles.inlineError}>{error}</p>}
    {data && <>
      <p role="status">{teamStatusText(data)}</p>
      <SwitchRow label="Gunakan tim bantuan" description="Kru tambahan hanya membaca dan menyiapkan hasil. Biaya dan kuota mengikuti akun AI yang tersedia pada komputer ini."
        checked={data.settings.enabled} disabled={!data.installed || busy} onChange={(enabled) => void save({ enabled })} />
      <div className={teamStyles.form}>
        <label>Batas bantuan per persona per hari
          <input type="number" min="0" max="100" step="1" value={currentCap} disabled={busy}
            onChange={(event) => setCap(event.target.value)} onBlur={() => setFormError(teamCapError(currentCap) ?? "")} /></label>
        <Button disabled={busy || !!teamCapError(currentCap)} onClick={() => void save({ dailyCap: Number(currentCap) })}>Simpan batas</Button>
      </div>
      <details className={teamStyles.details}><summary>Batas khusus persona</summary>
        <div className={teamStyles.form}>
          <label>Persona<select value={persona} onChange={(event) => {
            setPersona(event.target.value); setPersonaCap(String(data.settings.personaCaps[event.target.value] ?? data.settings.dailyCap));
          }}><option value="">Pilih persona</option>{personas?.map((p) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}</select></label>
          <label>Bantuan per hari<input type="number" min="0" max="100" step="1" value={personaCap} onChange={(event) => setPersonaCap(event.target.value)}
            onBlur={() => setFormError(teamCapError(personaCap) ?? "")} /></label>
          <Button disabled={busy || !persona || !!teamCapError(personaCap)} onClick={() => void save({ personaCaps: { ...data.settings.personaCaps, [persona]: Number(personaCap) } })}>Simpan batas persona</Button>
        </div>
        <ul>{Object.entries(data.settings.personaCaps).map(([id, limit]) => <li key={id}>{personas?.find((p) => p.id === id)?.name || id}: {limit} bantuan/hari</li>)}</ul>
      </details>
      <p className={styles.helpText}>Pemakaian dicatat di log misi. Angka 0 menutup permintaan baru. Pesan atau perubahan di layanan luar tetap membutuhkan persetujuanmu.</p>
      <GmailConnection enabled={data.installed && data.settings.enabled} />
      <section aria-labelledby="akses-sambungan-persona"><h3 id="akses-sambungan-persona">Akses sambungan persona</h3>
        <p className={styles.helpText}>Pilih siapa yang boleh membaca Gmail/Slack yang tersambung. Alat kirim tetap menunggu persetujuanmu; Slack masih terbatas ketersediaan sambungan.</p>
        <div className={teamStyles.form}><label>Persona untuk sambungan<select value={connectorPersona} onChange={(e) => setConnectorPersona(e.target.value)}>
          <option value="">Pilih persona</option>{personas?.map((p) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}</select></label>
          <Button disabled={busy || !connectorPersona || !data.settings.enabled} onClick={() => {
            setBusy(true); setFormError("");
            void api("PUT", `/personas/${encodeURIComponent(connectorPersona)}/orca-connectors`, { enabled: !data.connectorPersonaIds?.includes(connectorPersona) })
              .then(async () => { await reload(); setMessage("Akses sambungan persona diperbarui."); }).catch((e: Error) => setFormError(e.message)).finally(() => setBusy(false));
          }}>{data.connectorPersonaIds?.includes(connectorPersona) ? "Cabut akses sambungan" : "Izinkan akses sambungan"}</Button></div>
      </section>
      <p className={styles.helpText}>Sambungan Slack belum dapat disiapkan sepenuhnya dari sini. Misi terjadwal dan kru selalu siaga tetap tersedia melalui pemicu Claudia.</p>
      {technical && <div className={teamStyles.details}>
        <h3>Diagnosis Orca</h3>
        <p>CLI: {data.installed ? "terdeteksi" : "tidak ditemukan"} · versi: {data.runtime.version ?? "belum terbaca"} · runtime: {data.runtime.running ? "aktif" : "belum terkonfirmasi"} · pengelola: {data.runtime.owned ? "child daemon Claudia" : "runtime yang sudah ada / tidak ada"}</p>
        {data.botError && <p role="alert">{data.botError}</p>}
        <h4>Bot yang terjangkau (read-only)</h4>
        {data.bots.length ? <ul>{data.bots.map((bot) => <li key={bot.id}>{bot.name} ({bot.id}) — {bot.purpose}</li>)}</ul> : <p>Belum ada bot terjangkau.</p>}
        <h4>Tautan persona ↔ bot terverifikasi</h4>
        <ul>{Object.entries(data.links).map(([id, bot]) => <li key={id}>{id} → {bot}{!data.bots.some((b) => b.id === bot) && " (belum terjangkau)"}</li>)}</ul>
        <p>Pembuatan bot tanpa kartu persetujuan Orca belum didukung versi ini. Tidak ada file atau DB internal mesin yang diubah.</p>
      </div>}
    </>}
    {formError && <p role="alert" className={styles.inlineError}>{formError}</p>}
    {message && <p role="status">{message}</p>}
    <Button variant="ghost" disabled={busy} onClick={() => void reload()}>Periksa lagi</Button>
  </Panel>;
}
