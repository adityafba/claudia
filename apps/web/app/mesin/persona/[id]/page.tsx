"use client";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton } from "@/components/ui";

interface Detail {
  id: string;
  spec: {
    name: string; summary: string; role_pack: string;
    agents: { id: string; name: string; description: string }[];
    jobs: { id: string; title: string; schedule?: string; trigger: string; approval: string; enabled: boolean }[];
    browser_profiles: { id: string; label: string; login_url: string }[];
    addons: string[];
    plugins: Record<string, string>;
  } | null;
  error: string | null;
  files: Record<string, string | null>;
  history: { hash: string; date: string; message: string }[];
  knowledge: { name: string; size: number }[];
}

export default function PersonaDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<Detail>(`/personas/${id}`);
  const [tab, setTab] = useState<"ringkas" | "yaml" | "file" | "riwayat">("ringkas");
  const [yaml, setYaml] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  const [form, setForm] = useState({ what: "", when: "", source: "", needsApproval: true });

  useEffect(() => {
    if (data?.files["persona.yaml"]) setYaml(data.files["persona.yaml"]);
  }, [data?.files]);

  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  const s = data.spec;

  return (
    <div className="stack">
      <PageHeader title={s?.name ?? id} sub={s?.summary}>
        <ActionButton onClick={async () => { const r = await api<{ runIds: number[] }>("POST", `/personas/${id}/dry-run`, {}); setMsg(`${r.runIds.length} uji kering diantre. Lihat di Aktivitas.`); }}>Uji kering semua</ActionButton>
        <ActionButton onClick={async () => {
          const iv = await api<{ id: string }>("POST", "/interviews", { personaId: id, update: true });
          router.push(`/persona-baru?i=${encodeURIComponent(iv.id)}`);
        }}>Ajari lagi</ActionButton>
        <a className="btn" href={`/api/d/personas/${id}/export`}>Ekspor</a>
      </PageHeader>
      {msg && <div className="notice ok">{msg}</div>}
      <ErrorNote error={data.error ?? err} />
      <div className="row">
        {(["ringkas", "yaml", "file", "riwayat"] as const).map((t) => (
          <button key={t} className={tab === t ? "primary small" : "small"} onClick={() => setTab(t)}>
            {{ ringkas: "Ringkasan", yaml: "Edit persona.yaml", file: "File turunan", riwayat: "Riwayat versi" }[t]}
          </button>
        ))}
      </div>

      {tab === "ringkas" && s && (
        <div className="grid g2">
          <div className="card">
            <h2>Agent</h2>
            {s.agents.map((a) => <div key={a.id} className="step"><b>{a.name}</b><div className="muted small">{a.description}</div></div>)}
          </div>
          <div className="card">
            <h2>Otomasi</h2>
            {s.jobs.map((j) => (
              <div key={j.id} className="step">
                <b>{j.title}</b> {!j.enabled && <span className="badge">nonaktif</span>}
                <div className="muted small">{j.trigger === "schedule" ? j.schedule : "manual"} · izin: {j.approval}</div>
              </div>
            ))}
          </div>
          <div className="card stack">
            <h2>Tambah misi</h2>
            <p className="muted small">Misi sederhana tanpa wawancara. Untuk misi yang rumit, pakai &quot;Ajari lagi&quot;.</p>
            <label className="small">Apa yang dikerjakan
              <textarea value={form.what} onChange={(e) => setForm({ ...form, what: e.target.value })} placeholder="mis. Rekap orderan Shopee kemarin dan tandai yang telat kirim" />
            </label>
            <label className="small">Kapan (kosongkan bila dijalankan manual)
              <input value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} placeholder="setiap hari 08:00 · Senin 07:00 · hari kerja 17:00" />
            </label>
            <label className="small">Dari mana datanya
              <input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="berkas di Arsip, folder, atau alamat halaman" />
            </label>
            <label className="small row">
              <input type="checkbox" checked={form.needsApproval} onChange={(e) => setForm({ ...form, needsApproval: e.target.checked })} />
              Minta izinku sebelum mengirim atau mengubah apa pun
            </label>
            <div>
              <ActionButton className="primary" disabled={form.what.trim().length < 5 || form.source.trim().length < 3} onClick={async () => {
                setErr(null);
                try {
                  const j = await api<{ title: string }>("POST", `/personas/${id}/missions`, { ...form, when: form.when.trim() || undefined });
                  setMsg(`Misi "${j.title}" ditambahkan.`);
                  setForm({ what: "", when: "", source: "", needsApproval: true });
                  await reload();
                } catch (e) { setErr((e as Error).message); }
              }}>Tambah misi</ActionButton>
            </div>
          </div>
          <div className="card">
            <h2>Login situs</h2>
            {s.browser_profiles.length === 0 ? <p className="muted">Tidak ada.</p> : s.browser_profiles.map((b) => <div key={b.id} className="step">{b.label}<div className="muted small">{b.login_url}</div></div>)}
          </div>
          <div className="card">
            <h2>Plugin & add-on</h2>
            <p className="small">claude-mem: {s.plugins["claude-mem"]} · Superpowers: {s.plugins.superpowers} · Caveman: {s.plugins.caveman}</p>
            <p className="small">Add-on: {s.addons.join(", ") || "—"}</p>
            <p className="small">Knowledge: {data.knowledge.length} dokumen</p>
          </div>
        </div>
      )}

      {tab === "yaml" && (
        <div className="card">
          <p className="muted small">Semua file persona (CLAUDE.md, agent, aturan) dibuat ulang dari file ini. Perubahan divalidasi dulu; jika salah, tidak ada yang tersimpan.</p>
          <textarea className="mono" style={{ minHeight: 480 }} value={yaml} onChange={(e) => setYaml(e.target.value)} spellCheck={false} />
          <div className="row" style={{ marginTop: 10 }}>
            <ActionButton className="primary" onClick={async () => {
              setErr(null);
              try {
                await api("PUT", `/personas/${id}/yaml`, { yaml });
                setMsg("Tersimpan dan file persona dibuat ulang.");
                await reload();
              } catch (e) { setErr((e as Error).message); }
            }}>Simpan</ActionButton>
            <button onClick={() => setYaml(data.files["persona.yaml"] ?? "")}>Batalkan perubahan</button>
          </div>
        </div>
      )}

      {tab === "file" && (
        <div className="stack">
          {Object.entries(data.files).filter(([k]) => k !== "persona.yaml").map(([k, v]) => (
            <details key={k} className="card"><summary><b>{k}</b></summary><pre>{v ?? "(tidak ada)"}</pre></details>
          ))}
        </div>
      )}

      {tab === "riwayat" && (
        <div className="card">
          {data.history.length === 0 ? <p className="muted">Belum ada riwayat.</p> : (
            <table><tbody>
              {data.history.map((h, i) => (
                <tr key={h.hash}>
                  <td className="mono">{h.hash}</td><td>{h.message}</td><td className="small">{fmtDate(h.date)}</td>
                  <td>{i > 0 && <ActionButton className="small" confirm={`Kembalikan persona ke versi ${h.hash}?`} onClick={async () => { await api("POST", `/personas/${id}/restore`, { hash: h.hash }); await reload(); }}>Kembalikan</ActionButton>}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
    </div>
  );
}
