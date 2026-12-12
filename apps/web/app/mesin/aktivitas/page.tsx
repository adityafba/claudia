"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, Badge, Empty } from "@/components/ui";

interface Run {
  id: number; persona_id: string; job_id: string | null; source: string; status: string; status_label: string; phase: string;
  attempt: number; created_at: string; started_at: string | null; finished_at: string | null; tokens_in: number; tokens_out: number; error: string | null;
}

const STATUSES = ["", "running", "queued", "waiting_approval", "succeeded", "failed", "deferred", "blocked", "canceled"];

export default function Aktivitas() {
  const [status, setStatus] = useState("");
  const [persona, setPersona] = useState("");
  const personas = useApi<{ id: string; name: string }[]>("/personas");
  const q = new URLSearchParams({ ...(status && { status }), ...(persona && { persona }), limit: "100" }).toString();
  const { data, error } = useApi<Run[]>(`/runs?${q}`, 5_000);
  return (
    <div className="stack">
      <PageHeader title="Aktivitas" sub="Setiap run: siapa, kapan, hasil, dan langkah yang diambil agent." />
      <div className="row">
        <select style={{ width: "min(220px, 100%)" }} value={persona} onChange={(e) => setPersona(e.target.value)}>
          <option value="">Semua persona</option>
          {personas.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select style={{ width: "min(220px, 100%)" }} value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUSES.map((s) => <option key={s} value={s}>{s || "Semua status"}</option>)}
        </select>
      </div>
      <ErrorNote error={error} />
      {data && data.length === 0 && <Empty>Tidak ada run.</Empty>}
      {data && data.length > 0 && (
        <div className="card">
          <table>
            <thead><tr><th>#</th><th>Pekerjaan</th><th>Status</th><th>Dibuat</th><th>Token</th></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/mesin/aktivitas/${r.id}`}>{r.id}</Link></td>
                  <td>
                    {r.job_id ?? r.source}{r.phase !== "normal" && <span className="badge info" style={{ marginLeft: 6 }}>{r.phase === "dry" ? "uji kering" : "setelah izin"}</span>}
                    <div className="muted small">{r.persona_id} · {r.source}{r.attempt > 1 ? ` · percobaan ${r.attempt}` : ""}</div>
                    {r.error && <div className="small" style={{ color: "var(--bad)" }}>{r.error.slice(0, 160)}</div>}
                  </td>
                  <td><Badge status={r.status} label={r.status_label} /></td>
                  <td className="small">{fmtDate(r.created_at)}</td>
                  <td className="small">{r.tokens_in + r.tokens_out ? (r.tokens_in + r.tokens_out).toLocaleString("id-ID") : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
