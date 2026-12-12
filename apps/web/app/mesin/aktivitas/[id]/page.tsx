"use client";
import Link from "next/link";
import { use } from "react";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, Badge, ActionButton } from "@/components/ui";

interface Detail {
  run: {
    id: number; persona_id: string; job_id: string | null; source: string; status: string; status_label: string; phase: string;
    prompt: string; result_text: string | null; error: string | null; attempt: number; max_retries: number;
    created_at: string; started_at: string | null; finished_at: string | null; tokens_in: number; tokens_out: number;
    parent_run_id: number | null; session_id: string | null;
  };
  steps: { kind: string; text: string }[];
  approvals: { id: number; action: string; status: string }[];
}

export default function RunDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<Detail>(`/runs/${id}`, 4_000);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  const r = data.run;
  const cancellable = ["queued", "running", "deferred", "blocked"].includes(r.status);
  return (
    <div className="stack">
      <PageHeader title={`Run #${r.id}`} sub={`${r.job_id ?? r.source} · ${r.persona_id}`}>
        <Badge status={r.status} label={r.status_label} />
        {cancellable && <ActionButton className="danger small" confirm="Hentikan run ini?" onClick={async () => { await api("POST", `/runs/${r.id}/cancel`, {}); await reload(); }}>Hentikan</ActionButton>}
      </PageHeader>
      <div className="grid g4">
        <div className="card"><div className="muted small">Dibuat</div>{fmtDate(r.created_at)}</div>
        <div className="card"><div className="muted small">Selesai</div>{fmtDate(r.finished_at)}</div>
        <div className="card"><div className="muted small">Percobaan</div>{r.attempt} / {r.max_retries + 1}</div>
        <div className="card"><div className="muted small">Token</div>{(r.tokens_in + r.tokens_out).toLocaleString("id-ID")}</div>
      </div>
      {r.parent_run_id && <p className="small">Lanjutan dari <Link href={`/mesin/aktivitas/${r.parent_run_id}`}>run #{r.parent_run_id}</Link> setelah approval.</p>}
      {r.error && <div className="notice err">{r.error}</div>}
      {data.approvals.length > 0 && (
        <div className="card">
          <h3>Approval</h3>
          {data.approvals.map((a) => <div key={a.id} className="step">#{a.id} {a.action} <Badge status={a.status} /></div>)}
        </div>
      )}
      <div className="card"><h3>Perintah</h3><pre>{r.prompt}</pre></div>
      {r.result_text && <div className="card"><h3>Hasil</h3><pre>{r.result_text}</pre></div>}
      <div className="card">
        <h3>Langkah agent</h3>
        {data.steps.length === 0 ? <p className="muted">Belum ada langkah tercatat.</p> : data.steps.map((s, i) => (
          <div key={i} className="step"><span className="k">{s.kind}</span> <span style={{ whiteSpace: "pre-wrap" }}>{s.text}</span></div>
        ))}
      </div>
    </div>
  );
}
