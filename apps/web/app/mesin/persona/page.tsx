"use client";
import Link from "next/link";
import { useApi } from "@/lib/client";
import { PageHeader, ErrorNote, Empty, Badge } from "@/components/ui";

interface P { id: string; name: string; rolePack?: string; summary?: string; jobs?: number; agents?: number; ok: boolean; error?: string }

export default function PersonaList() {
  const { data, error } = useApi<P[]>("/personas");
  return (
    <div className="stack">
      <PageHeader title="Persona" sub="Peran-peranmu. Masing-masing punya knowledge, agent, login, dan aturan sendiri.">
        <Link className="btn primary" href="/mesin/interview">+ Persona baru</Link>
      </PageHeader>
      <ErrorNote error={error} />
      {data && data.length === 0 && <Empty>Belum ada persona. Mulai dari <Link href="/mesin/interview">interview</Link>.</Empty>}
      <div className="grid g2">
        {data?.map((p) => (
          <Link key={p.id} href={`/mesin/persona/${p.id}`} className="card" style={{ color: "inherit", textDecoration: "none" }}>
            <div className="row between">
              <h2 style={{ margin: 0 }}>{p.name}</h2>
              {p.ok ? <Badge status="ok" label={p.rolePack} /> : <Badge status="failed" label="bermasalah" />}
            </div>
            <p className="muted small" style={{ marginTop: 6 }}>{p.ok ? p.summary || "—" : p.error}</p>
            {p.ok && <p className="small">{p.agents} agent · {p.jobs} otomasi</p>}
          </Link>
        ))}
      </div>
    </div>
  );
}
