"use client";
import { useState } from "react";
import Link from "next/link";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton, Empty } from "@/components/ui";

interface Job {
  id: string; persona_id: string; kind: string; schedule_label: string; approval_mode: string; enabled: number;
  prompt: string; last_scheduled_at: string | null; requires_profiles: string;
}

const APPROVAL: Record<string, string> = { policy: "sesuai aturan", required: "selalu minta izin", none: "tanpa izin" };

export default function Otomasi() {
  const { data, error, reload } = useApi<Job[]>("/jobs", 20_000);
  const personas = useApi<{ id: string; name: string }[]>("/personas");
  const [msg, setMsg] = useState<string | null>(null);
  const [adhoc, setAdhoc] = useState({ persona: "", prompt: "" });

  return (
    <div className="stack">
      <PageHeader title="Otomasi" sub="Pekerjaan terjadwal dan manual per persona. Jadwal diubah lewat persona.yaml." />
      {msg && <div className="notice ok">{msg}</div>}
      <ErrorNote error={error} />
      {data && data.length === 0 && <Empty>Belum ada otomasi. Buat persona lewat interview.</Empty>}
      {data && data.length > 0 && (
        <div className="card">
          <table>
            <thead><tr><th>Otomasi</th><th>Jadwal</th><th>Izin</th><th>Terakhir</th><th /></tr></thead>
            <tbody>
              {data.map((j) => (
                <tr key={`${j.persona_id}/${j.id}`} style={{ opacity: j.enabled ? 1 : 0.55 }}>
                  <td><b>{j.id}</b><div className="muted small">{j.persona_id} · {j.prompt.slice(0, 90)}</div></td>
                  <td className="small">{j.schedule_label}</td>
                  <td className="small">{APPROVAL[j.approval_mode]}</td>
                  <td className="small">{fmtDate(j.last_scheduled_at)}</td>
                  <td>
                    <div className="row">
                      <ActionButton className="small primary" onClick={async () => { const r = await api<{ runId: number }>("POST", `/jobs/${j.persona_id}/${j.id}/run`, {}); setMsg(`Diantre sebagai run #${r.runId}.`); }}>Jalankan</ActionButton>
                      <ActionButton className="small" onClick={async () => { const r = await api<{ runId: number }>("POST", `/jobs/${j.persona_id}/${j.id}/run`, { dry: true }); setMsg(`Uji kering diantre sebagai run #${r.runId}.`); }}>Uji kering</ActionButton>
                      <ActionButton className="small" onClick={async () => { await api("POST", `/jobs/${j.persona_id}/${j.id}/toggle`, { enabled: !j.enabled }); await reload(); }}>{j.enabled ? "Nonaktifkan" : "Aktifkan"}</ActionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h2>Perintah sekali jalan</h2>
        <p className="muted small">Sama seperti mengirim pesan lewat chat, tetapi dari sini.</p>
        <div className="grid" style={{ gridTemplateColumns: "200px 1fr auto", alignItems: "end" }}>
          <div className="field">
            <label>Persona</label>
            <select value={adhoc.persona} onChange={(e) => setAdhoc({ ...adhoc, persona: e.target.value })}>
              <option value="">Pilih…</option>
              {personas.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Perintah</label>
            <input value={adhoc.prompt} onChange={(e) => setAdhoc({ ...adhoc, prompt: e.target.value })} placeholder="mis. Rangkum tugas yang belum dikumpulkan kelas B" />
          </div>
          <ActionButton className="primary" disabled={!adhoc.persona || !adhoc.prompt} onClick={async () => {
            const r = await api<{ runId: number }>("POST", "/runs", adhoc);
            setMsg(`Diantre sebagai run #${r.runId}.`);
            setAdhoc({ ...adhoc, prompt: "" });
          }}>Kirim</ActionButton>
        </div>
        {msg?.includes("run #") && <p className="small" style={{ marginTop: 8 }}><Link href="/mesin/aktivitas">Pantau di Aktivitas →</Link></p>}
      </div>
    </div>
  );
}
