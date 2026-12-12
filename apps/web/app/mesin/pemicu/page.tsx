"use client";
import { useState } from "react";
import Link from "next/link";
import { useApi, api, fmtDate } from "@/lib/client";
import { ActionButton, Empty, ErrorNote, PageHeader } from "@/components/ui";
import { eventJobLabel } from "@/game/settings/helpers";
import type { DaemonJobDto } from "@/game/settings/types";

interface Hook {
  persona: string; job: string; title: string; url: string; enabled: boolean; created_at: string; rotated_at: string | null;
  deliveries: { id: number; status: string; received_at: string; run_id: number | null }[];
}
const STATUS: Record<string, string> = { accepted: "Diterima", duplicate: "Ganda, dilewati", rejected: "Verifikasi ditolak", limited: "Melebihi batas", filtered: "Tidak cocok dengan penyaring" };
const endpoint = (persona: string, job: string) => `/hooks/${encodeURIComponent(persona)}/${encodeURIComponent(job)}`;

export default function Pemicu() {
  const { data, error, loading, reload } = useApi<Hook[]>("/hooks", 20_000);
  const jobs = useApi<DaemonJobDto[]>("/jobs");
  const [selected, setSelected] = useState("");
  const [revealed, setRevealed] = useState<{ secret: string; path: string; url: string } | null>(null);
  const [message, setMessage] = useState("");
  const candidates = jobs.data?.filter((j) => j.kind === "event" && !data?.some((h) => h.persona === j.persona_id && h.job === j.id)) ?? [];

  async function reveal(path: string, rotate = false) {
    setRevealed(null);
    const result = await api<{ secret: string; url: string }>("POST", `${path}${rotate ? "/rotate" : ""}`, {});
    setRevealed({ secret: result.secret, url: result.url, path });
    setMessage(rotate ? "Rahasia diganti. Perbarui rahasia di layanan pengirim." : "Pemicu dibuat. Hubungkan layanan pengirim dengan path dan rahasia berikut.");
    await reload();
  }

  return <div className="stack">
    <PageHeader title="Pemicu kejadian" sub="Jalankan pekerjaan ketika layanan lain mengirim webhook. Hasilnya diberitahukan ke kanal pemilik." />
    <ErrorNote error={error || jobs.error} />
    {message ? <p role="status" className="notice ok">{message}</p> : null}
    {revealed ? <section className="card stack" aria-label="Rahasia pemicu baru">
      <h2>Simpan rahasia sekarang</h2>
      <p className="notice warn">Rahasia ini hanya ditampilkan sekali. Setelah ditutup, rahasia tidak bisa dilihat lagi. Simpan di layanan pengirim; jangan masukkan ke persona atau bagikan.</p>
      <div className="field"><label htmlFor="hook-path">URL lokal (untuk internet, ganti alamat dengan alamat Funnel)</label><input id="hook-path" readOnly value={revealed.url} /></div>
      <div className="field"><label htmlFor="hook-secret">Rahasia</label><textarea id="hook-secret" readOnly rows={2} value={revealed.secret} spellCheck={false} autoComplete="off" /></div>
      <div className="row">
        <ActionButton onClick={async () => { await navigator.clipboard.writeText(revealed.url); setMessage("URL lokal disalin. Gunakan alamat Funnel untuk pengirim dari internet."); }}>Salin URL</ActionButton>
        <ActionButton onClick={async () => { await navigator.clipboard.writeText(revealed.secret); setMessage("Rahasia disalin. Simpan di layanan pengirim."); }}>Salin rahasia</ActionButton>
        <button onClick={() => { setRevealed(null); setMessage(""); }}>Sudah disimpan, tutup</button>
      </div>
    </section> : null}
    <section className="card stack" aria-labelledby="buat-pemicu">
      <h2 id="buat-pemicu">Buat pemicu</h2>
      <p className="muted">Pilih pekerjaan dengan <code>trigger: event</code> dan <code>event.source: webhook</code> pada persona.yaml. Pemicu tidak dibuat otomatis dari wawancara.</p>
      {candidates.length ? <>
        <div className="field"><label htmlFor="hook-job">Pekerjaan</label><select id="hook-job" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Pilih pekerjaan…</option>
          {candidates.map((j) => <option key={`${j.persona_id}/${j.id}`} value={`${j.persona_id}/${j.id}`}>{eventJobLabel(j)}{j.enabled ? "" : " (nonaktif)"}</option>)}
        </select></div>
        <div><ActionButton className="primary" disabled={!selected || !data} onClick={async () => { const [p, j] = selected.split("/"); await reveal(endpoint(p!, j!)); setSelected(""); }}>Buat pemicu</ActionButton></div>
      </> : <p>{jobs.loading ? "Memuat pekerjaan…" : "Belum ada pekerjaan kejadian yang belum memiliki pemicu. Atur pekerjaan di halaman Persona terlebih dahulu."} <Link href="/mesin/persona">Buka Persona</Link></p>}
      <p className="small muted">Pengirim dari internet memerlukan Tailscale Funnel yang dibuka pemilik hanya untuk <code>/hooks/</code>. Jangan buka seluruh port atau <code>/api/</code>. Lihat petunjuk melalui <code>claudia pemicu buat</code> atau Setup &amp; Doctor.</p>
    </section>
    {loading ? <p role="status">Memuat pemicu…</p> : null}
    {data?.length === 0 ? <Empty>Belum ada pemicu. Pilih pekerjaan kejadian di atas untuk menghubungkannya.</Empty> : null}
    {data?.map((hook) => <section key={`${hook.persona}/${hook.job}`} className="card stack" aria-label={`Pemicu ${hook.persona}/${hook.job}`}>
      <div><h2>{eventJobLabel({ persona_id: hook.persona, persona_name: jobs.data?.find((j) => j.persona_id === hook.persona)?.persona_name, id: hook.job, title: hook.title })}</h2><p className="muted">{hook.persona} / {hook.job} · {hook.enabled ? "Aktif" : "Nonaktif"}</p></div>
      <p className="small">Dibuat {fmtDate(hook.created_at)} · Rahasia diganti {fmtDate(hook.rotated_at)}</p>
      <p style={{ overflowWrap: "anywhere" }}><code>{hook.url}</code></p>
      <div className="row">
        <ActionButton confirm="Ganti rahasia? Rahasia lama langsung tidak berlaku. Perbarui layanan pengirim setelahnya." onClick={() => reveal(endpoint(hook.persona, hook.job), true)}>Putar rahasia</ActionButton>
        <ActionButton className="danger" confirm={`Hapus pemicu ${hook.persona}/${hook.job}? Pengiriman berikutnya tidak diterima. Riwayat pekerjaan tetap tersimpan.`} onClick={async () => {
          await api("DELETE", endpoint(hook.persona, hook.job), {});
          if (revealed?.path === endpoint(hook.persona, hook.job)) setRevealed(null);
          setMessage("Pemicu dihapus."); await reload();
        }}>Hapus pemicu</ActionButton>
      </div>
      <details><summary>10 pengiriman terakhir ({hook.deliveries.length})</summary>
        {hook.deliveries.length ? <ul>{hook.deliveries.map((d) => <li key={d.id} style={{ marginBlock: 12 }}>{fmtDate(d.received_at)} — {STATUS[d.status] ?? d.status}{d.run_id ? <> · <Link href={`/mesin/aktivitas/${d.run_id}`}>Laporan #{d.run_id}</Link></> : null}</li>)}</ul> : <p className="muted">Belum ada pengiriman.</p>}
      </details>
    </section>)}
  </div>;
}
