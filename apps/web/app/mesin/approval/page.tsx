"use client";
import { useState } from "react";
import Link from "next/link";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, Badge, Empty } from "@/components/ui";

interface A {
  id: number; run_id: number; persona_id: string; action: string; summary: string; preview_json: string | null;
  status: string; decided_by: string | null; note: string | null; decided_at: string | null; expires_at: string; created_at: string;
}

function Card({ a, onDone }: { a: A; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function decide(decision: "approved" | "rejected") {
    setBusy(true);
    setErr(null);
    try {
      await api("POST", `/approvals/${a.id}/decide`, { decision, note: note || undefined });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card">
      <div className="row between">
        <h2 style={{ margin: 0 }}>#{a.id} · {a.action}</h2>
        <span className="muted small">{a.persona_id} · berlaku sampai {fmtDate(a.expires_at)}</span>
      </div>
      <p style={{ whiteSpace: "pre-wrap", marginTop: 8 }}>{a.summary}</p>
      {a.preview_json && <pre>{a.preview_json}</pre>}
      <ErrorNote error={err} />
      <div className="field">
        <label>Catatan untuk agent (opsional)</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. setujui, tapi lewati baris NIM 2101" />
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy} onClick={() => decide("approved")}>Setujui</button>
        <button className="danger" disabled={busy} onClick={() => decide("rejected")}>Tolak</button>
        <Link href={`/mesin/aktivitas/${a.run_id}`} className="small">Lihat langkah agent →</Link>
      </div>
    </div>
  );
}

export default function Approval() {
  const pending = useApi<A[]>("/approvals?status=pending", 10_000);
  const all = useApi<A[]>("/approvals");
  const reload = () => { void pending.reload(); void all.reload(); };
  const history = all.data?.filter((a) => a.status !== "pending") ?? [];
  return (
    <div className="stack">
      <PageHeader title="Approval" sub="Aksi yang mengubah sesuatu di luar Mac mini menunggu keputusanmu di sini, di chat, atau di CLI." />
      <ErrorNote error={pending.error} />
      {pending.data?.length === 0 && <Empty>Tidak ada yang menunggu izin.</Empty>}
      {pending.data?.map((a) => <Card key={a.id} a={a} onDone={reload} />)}
      <div className="card">
        <h2>Riwayat</h2>
        {history.length === 0 ? <p className="muted">Belum ada.</p> : (
          <table>
            <thead><tr><th>#</th><th>Aksi</th><th>Status</th><th>Oleh</th><th>Waktu</th></tr></thead>
            <tbody>
              {history.map((a) => (
                <tr key={a.id}>
                  <td>{a.id}</td>
                  <td>{a.action}<div className="muted small">{a.persona_id}{a.note ? ` · ${a.note}` : ""}</div></td>
                  <td><Badge status={a.status} /></td>
                  <td className="small">{a.decided_by ?? "-"}</td>
                  <td className="small">{fmtDate(a.decided_at ?? a.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {history.some((a) => a.status === "uncertain") && (
          <div className="notice warn" style={{ marginTop: 10 }}>Status &quot;uncertain&quot; berarti eksekusi terputus di tengah jalan. Periksa hasilnya langsung di sistem tujuan; Claudia tidak mengulangnya otomatis.</div>
        )}
      </div>
    </div>
  );
}
