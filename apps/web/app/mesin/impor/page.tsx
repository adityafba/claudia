"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi, api } from "@/lib/client";
import { Badge, Empty, ErrorNote, PageHeader } from "@/components/ui";

interface Source {
  source: string; displayName: string; root: string; found: boolean;
  counts: { soul: boolean; profile: boolean; agents: number; jobs: number; skills: number };
}
interface Pack { id: string; name: string; description: string }
interface Preview {
  displayName: string; exists: boolean;
  persona: { id: string; name: string; rolePack: string; summary: string };
  rules: string[];
  agents: { id: string; name: string; description: string }[];
  jobs: { id: string; title: string; schedule: string | null; enabled: boolean }[];
  archive: { file: string; bytes: number } | null;
  warnings: string[];
  skipped: { item: string; reason: string }[];
  notes: string[];
}

const ABOUT: Record<string, string> = {
  hermes: "Gaya bicara, memori pemilik, dan jadwal dari Hermes Agent.",
  openclaw: "Gaya, profil pemilik, agent tambahan, dan jadwal dari OpenClaw.",
  "claude-agents": "Agent buatan Anda di Claude Code (folder agents).",
};

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function contents(c: Source["counts"]): string {
  const parts = [c.soul && "gaya kerja", c.profile && "profil pemilik", c.agents && `${c.agents} agent`, c.jobs && `${c.jobs} jadwal`, c.skills && `${c.skills} skill`];
  return parts.filter(Boolean).join(" · ") || "kosong";
}

export default function Impor() {
  const sources = useApi<Source[]>("/import/sources");
  const packs = useApi<Pack[]>("/rolepacks");
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [pack, setPack] = useState("umum");
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<{ personaId: string; overwritten: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const personaId = id || slug(name);
  const input = { source, personaId, personaName: name, rolePack: pack };

  function pick(s: Source) {
    setSource(s.source);
    setPreview(null);
    setDone(null);
    if (!name) setName(s.source === "claude-agents" ? "" : s.displayName.replace(/^OpenClaw \((.+)\)$/, "$1"));
  }

  async function act<T>(fn: () => Promise<T>) {
    setErr(null);
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const found = sources.data?.filter((s) => s.found) ?? [];
  const missing = sources.data?.filter((s) => !s.found) ?? [];

  return (
    <div className="stack">
      <PageHeader title="Impor persona" sub="Sudah memakai aplikasi asisten lain? Bawa gaya kerja, agent, dan jadwalnya ke Claudia, tanpa mulai dari nol." />
      <ErrorNote error={sources.error || err} />

      <section className="card stack" aria-labelledby="pilih-sumber">
        <h2 id="pilih-sumber">1. Pilih sumber</h2>
        <p className="muted small">Claudia hanya membaca. Berkas di aplikasi lama tidak diubah. Kunci, kata sandi, dan riwayat chat tidak ikut.</p>
        {sources.loading ? <p role="status">Mencari aplikasi di Mac ini…</p> : null}
        {sources.data && !found.length ? <Empty>Tidak ada aplikasi asisten lain yang ditemukan di Mac ini. Buat persona lewat <Link href="/mesin/interview">Interview</Link>.</Empty> : null}
        <div className="grid g2">
          {found.map((s) => (
            <button
              key={s.source}
              type="button"
              aria-pressed={source === s.source}
              onClick={() => pick(s)}
              className="card"
              style={{ textAlign: "left", display: "block", borderColor: source === s.source ? "var(--accent)" : undefined, background: source === s.source ? "var(--accent-soft)" : undefined }}
            >
              <strong>{s.displayName}</strong>
              <div className="small">{ABOUT[s.source]}</div>
              <div className="help">Ditemukan: {contents(s.counts)}</div>
            </button>
          ))}
        </div>
        {missing.length ? <p className="small muted">Tidak ditemukan: {missing.map((s) => s.displayName).join(", ")}.</p> : null}
      </section>

      {source ? (
        <section className="card stack" aria-labelledby="beri-nama">
          <h2 id="beri-nama">2. Beri nama persona</h2>
          <div className="grid g2">
            <div className="field">
              <label htmlFor="imp-nama">Nama persona</label>
              <input id="imp-nama" value={name} onChange={(e) => { setName(e.target.value); setPreview(null); }} placeholder="mis. Asisten Riset" />
              <div className="help">Kode: {personaId || "-"}</div>
            </div>
            <div className="field" style={{ marginTop: 0 }}>
              <label htmlFor="imp-kelas">Jenis peran</label>
              <select id="imp-kelas" value={pack} onChange={(e) => { setPack(e.target.value); setPreview(null); }}>
                {(packs.data ?? [{ id: "umum", name: "Umum (peran lain)", description: "" }]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="help">Pilih &quot;Umum&quot; bila ragu.</div>
            </div>
          </div>
          <details>
            <summary className="small">Ubah kode persona</summary>
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="imp-id">Kode persona (huruf kecil, angka, tanda minus)</label>
              <input id="imp-id" value={id} onChange={(e) => { setId(e.target.value); setPreview(null); }} placeholder={slug(name)} />
            </div>
          </details>
          <div>
            <button className="primary" disabled={!name.trim() || !personaId || busy} onClick={() => act(async () => { setDone(null); setPreview(await api<Preview>("POST", "/import/preview", input)); })}>
              {busy && !preview ? "Membaca…" : "Lihat pratinjau"}
            </button>
          </div>
        </section>
      ) : null}

      {preview ? (
        <section className="card stack" aria-labelledby="pratinjau">
          <h2 id="pratinjau">3. Periksa lalu buat</h2>
          <p>Persona <strong>{preview.persona.name}</strong> akan dibuat dari {preview.displayName}.</p>

          <h3>Yang akan dibuat</h3>
          <div className="grid g2">
            <div>
              <strong>Gaya kerja ({preview.rules.length})</strong>
              {preview.rules.length ? <ul className="small">{preview.rules.map((r, i) => <li key={i}>{r.replace(/^(Gaya kerja|Tentang pemilik): /, "")}</li>)}</ul> : <p className="muted small">Tidak ada.</p>}
              {preview.archive ? <p className="help">Teks lengkapnya disimpan di Arsip persona ({preview.archive.file}).</p> : null}
            </div>
            <div>
              <strong>Agent ({preview.agents.length})</strong>
              {preview.agents.length ? <ul className="small">{preview.agents.map((a) => <li key={a.id}><b>{a.name}</b> — {a.description}</li>)}</ul> : <p className="muted small">Tidak ada.</p>}
              <strong>Pekerjaan terjadwal ({preview.jobs.length})</strong>
              {preview.jobs.length ? <ul className="small">{preview.jobs.map((j) => <li key={j.id}>{j.title} <span className="muted">({j.schedule ?? "dijalankan manual"})</span> <Badge status="pending" label="Mati" /></li>)}</ul> : <p className="muted small">Tidak ada.</p>}
              {preview.jobs.length ? <p className="help">Semua pekerjaan dibuat mati. Nyalakan di Otomasi setelah Anda periksa.</p> : null}
            </div>
          </div>

          {preview.warnings.length ? <div className="notice warn"><strong>Perhatikan</strong><ul>{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div> : null}

          {preview.skipped.length || preview.notes.length ? (
            <details>
              <summary>Tidak ikut diimpor ({preview.skipped.length + preview.notes.length})</summary>
              <ul className="small">
                {preview.skipped.map((s, i) => <li key={`s${i}`}><b>{s.item}</b> — {s.reason}</li>)}
                {preview.notes.map((n, i) => <li key={`n${i}`} className="muted">{n}</li>)}
              </ul>
            </details>
          ) : null}

          {preview.exists ? (
            <div className="notice warn">
              Persona dengan kode <b>{preview.persona.id}</b> sudah ada.
              <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, fontWeight: 400 }}>
                <input type="checkbox" style={{ width: "auto" }} checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                Timpa persona itu. Versi lama tetap bisa dikembalikan dari Riwayat.
              </label>
            </div>
          ) : null}

          {done ? (
            <p role="status" className="notice ok">
              Persona {done.personaId} {done.overwritten ? "ditimpa" : "dibuat"}. <Link href={`/mesin/persona/${done.personaId}`}>Buka persona</Link>
            </p>
          ) : (
            <div>
              <button className="primary" disabled={busy || (preview.exists && !overwrite)} onClick={() => act(async () => {
                const r = await api<{ personaId: string; overwritten: boolean }>("POST", "/import/apply", { ...input, overwrite: preview.exists && overwrite });
                setDone(r);
              })}>
                {busy ? "Membuat…" : "Buat persona"}
              </button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
