"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useApi, api, fmtDate } from "@/lib/client";
import { Badge, PageHeader, ErrorNote } from "@/components/ui";

interface Pack { id: string; name: string; description: string }
interface Iv { id: string; persona_id: string; role_pack: string; stage: number; status: string; updated_at: string }

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export default function InterviewList() {
  const router = useRouter();
  const packs = useApi<Pack[]>("/rolepacks");
  const ivs = useApi<Iv[]>("/interviews");
  const [name, setName] = useState("");
  const [pack, setPack] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setErr(null);
    setBusy(true);
    try {
      const iv = await api<Iv>("POST", "/interviews", { personaId: slug(name) || "persona", personaName: name, rolePack: pack });
      router.push(`/mesin/interview/${iv.id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <PageHeader title="Interview" sub="Ceritakan pekerjaanmu. Claudia menyusun persona, agent, aturan, dan otomasi dari ceritamu." />
      <div className="card">
        <h2>Persona baru</h2>
        <p className="muted small">Satu persona untuk satu peran. Misalnya &quot;Dosen&quot; dan &quot;Bisnis Kopi&quot; adalah dua persona milikmu.</p>
        <ErrorNote error={err} />
        <div className="grid g2">
          <div className="field">
            <label>Nama peran</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Dosen, Bisnis Kopi" />
            <div className="help">id: {slug(name) || "-"}</div>
          </div>
          <div className="field">
            <label>Jenis peran</label>
            <select value={pack} onChange={(e) => setPack(e.target.value)}>
              <option value="">Pilih…</option>
              {packs.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div className="help">{packs.data?.find((p) => p.id === pack)?.description ?? "Pilih yang paling mirip; detailnya ditanyakan di interview."}</div>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="primary" disabled={!name || !pack || busy} onClick={start}>{busy ? "Menyiapkan…" : "Mulai interview"}</button>
        </div>
      </div>

      <div className="card">
        <h2>Interview sebelumnya</h2>
        {!ivs.data?.length ? <p className="muted">Belum ada.</p> : (
          <table>
            <thead><tr><th>Persona</th><th>Jenis</th><th>Babak</th><th>Status</th><th>Diperbarui</th></tr></thead>
            <tbody>
              {ivs.data.map((iv) => (
                <tr key={iv.id}>
                  <td><Link href={`/mesin/interview/${iv.id}`}>{iv.persona_id}</Link></td>
                  <td>{iv.role_pack}</td>
                  <td>{iv.stage}</td>
                  <td><Badge status={iv.status === "done" ? "succeeded" : iv.status === "failed" ? "failed" : "running"} label={iv.status} /></td>
                  <td className="small">{fmtDate(iv.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
