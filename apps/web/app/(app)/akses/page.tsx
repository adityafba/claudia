"use client";
import { useState } from "react";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton, Badge, Empty } from "@/components/ui";

interface Profile { id: string; persona_id: string | null; label: string; login_url: string; sensitive: number; session_status: string; checked_at: string | null }

const LABEL: Record<string, string> = { active: "Login aktif", expired: "Perlu login ulang", unknown: "Belum dicek", error: "Gagal dicek" };

export default function Akses() {
  const { data, error, reload } = useApi<Profile[]>("/profiles");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="stack">
      <PageHeader title="Login & Akses" sub="Situs berlogin yang dipakai agent. Kamu login sendiri; Claudia tidak pernah melihat atau menyimpan password." />
      <div className="card small">
        <b>Cara login:</b> tekan &quot;Login&quot; → Chrome terbuka di layar Mac mini → buka Mac mini lewat Screen Sharing (atau langsung di depannya) → login seperti biasa → <b>tutup jendela Chrome itu</b> → tekan &quot;Cek sesi&quot;.
      </div>
      {msg && <div className="notice ok">{msg}</div>}
      <ErrorNote error={error} />
      {data && data.length === 0 && <Empty>Belum ada situs berlogin. Situs ditambahkan dari interview (babak 3) atau persona.yaml.</Empty>}
      {data && data.length > 0 && (
        <div className="card">
          <table>
            <thead><tr><th>Situs</th><th>Persona</th><th>Status</th><th>Dicek</th><th /></tr></thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.label}</b><div className="muted small">{p.login_url}</div>{p.sensitive ? <div className="small">klik/isi form wajib izin</div> : null}</td>
                  <td>{p.persona_id}</td>
                  <td><Badge status={p.session_status} label={LABEL[p.session_status]} /></td>
                  <td className="small">{fmtDate(p.checked_at)}</td>
                  <td>
                    <div className="row">
                      <ActionButton className="small primary" onClick={async () => { const r = await api<{ message: string }>("POST", `/profiles/${p.id}/login`, {}); setMsg(r.message); }}>Login</ActionButton>
                      <ActionButton className="small" onClick={async () => { await api("POST", `/profiles/${p.id}/check`, {}); await reload(); }}>Cek sesi</ActionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
