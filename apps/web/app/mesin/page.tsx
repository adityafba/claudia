"use client";
import Link from "next/link";
import { useApi, api, fmtDate } from "@/lib/client";
import { Badge, PageHeader, ErrorNote, ActionButton } from "@/components/ui";

interface Overview {
  owner: string;
  paused: string | null;
  quotaLimitedAt: string | null;
  counts: Record<string, number>;
  usage24h: { runs: number; tokensIn: number; tokensOut: number };
  pendingApprovals: { id: number; persona_id: string; action: string; summary: string }[];
  recentRuns: { id: number; persona_id: string; job_id: string | null; source: string; status: string; created_at: string }[];
  upcoming: { personaId: string; jobId: string; at: string }[];
  personas: { id: string; name: string; ok: boolean; error?: string }[];
  channels: string[];
  active: number;
}

export default function Home() {
  const { data, error, reload } = useApi<Overview>("/overview", 10_000);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  const hour = new Date().getHours();
  const greet = hour < 11 ? "Selamat pagi" : hour < 15 ? "Selamat siang" : hour < 19 ? "Selamat sore" : "Selamat malam";

  return (
    <div className="stack">
      <PageHeader title={`${greet}${data.owner ? `, ${data.owner}` : ""}`} sub="Ringkasan asisten kerjamu hari ini." />

      {data.paused && (
        <div className="notice warn row between">
          <span>Otomasi dijeda: {data.paused}</span>
          <ActionButton onClick={async () => { await api("POST", "/worker/resume"); await reload(); }}>Lanjutkan</ActionButton>
        </div>
      )}
      {data.personas.length === 0 && (
        <div className="notice ok">
          Belum ada persona. <Link href="/mesin/interview">Mulai interview</Link> supaya Claudia mengenal pekerjaanmu.
        </div>
      )}
      {data.personas.filter((p) => !p.ok).map((p) => (
        <div key={p.id} className="notice err">Persona {p.id} bermasalah: {p.error}</div>
      ))}

      <div className="grid g4">
        <div className="card stat"><div className="muted small">Sedang berjalan</div><div className="n">{data.active}</div></div>
        <div className="card stat"><div className="muted small">Menunggu izin</div><div className="n">{data.pendingApprovals.length}</div></div>
        <div className="card stat"><div className="muted small">Run 24 jam</div><div className="n">{data.usage24h.runs}</div></div>
        <div className="card stat"><div className="muted small">Gagal (total)</div><div className="n">{data.counts.failed ?? 0}</div></div>
      </div>

      {data.pendingApprovals.length > 0 && (
        <div className="card">
          <div className="row between"><h2>Menunggu izinmu</h2><Link href="/mesin/approval">Buka semua →</Link></div>
          {data.pendingApprovals.slice(0, 5).map((a) => (
            <div key={a.id} className="step">
              <b>#{a.id}</b> [{a.persona_id}] {a.action}
              <div className="muted small">{a.summary.split("\n")[0]}</div>
            </div>
          ))}
        </div>
      )}

      <div className="grid g2">
        <div className="card">
          <h2>Jadwal berikutnya</h2>
          {data.upcoming.length === 0 ? <p className="muted">Belum ada otomasi terjadwal.</p> : (
            <table><tbody>
              {data.upcoming.map((u) => (
                <tr key={`${u.personaId}/${u.jobId}`}><td>{fmtDate(u.at)}</td><td>{u.jobId}<div className="muted small">{u.personaId}</div></td></tr>
              ))}
            </tbody></table>
          )}
        </div>
        <div className="card">
          <div className="row between"><h2>Aktivitas terakhir</h2><Link href="/mesin/aktivitas">Semua →</Link></div>
          {data.recentRuns.length === 0 ? <p className="muted">Belum ada aktivitas.</p> : (
            <table><tbody>
              {data.recentRuns.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/mesin/aktivitas/${r.id}`}>#{r.id}</Link></td>
                  <td>{r.job_id ?? r.source}<div className="muted small">{r.persona_id} · {fmtDate(r.created_at)}</div></td>
                  <td><Badge status={r.status} /></td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      </div>

      <p className="muted small">
        Kanal chat aktif: {data.channels.join(", ") || "belum ada — atur di Pengaturan"} · Token 24 jam: {data.usage24h.tokensIn.toLocaleString("id-ID")} masuk / {data.usage24h.tokensOut.toLocaleString("id-ID")} keluar
        {data.quotaLimitedAt && ` · Kuota terakhir habis ${fmtDate(data.quotaLimitedAt)}`}
      </p>
    </div>
  );
}
