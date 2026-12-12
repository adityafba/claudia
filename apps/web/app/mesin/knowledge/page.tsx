"use client";
import { useState } from "react";
import { useApi, api, fileToBase64, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton } from "@/components/ui";

interface Doc { name: string; size: number; modified: string; private?: boolean }

export default function Knowledge() {
  const personas = useApi<{ id: string; name: string }[]>("/personas");
  const [target, setTarget] = useState("shared");
  const docs = useApi<Doc[]>(`/knowledge/${target}`);
  const [note, setNote] = useState("");
  const [keepFromAi, setKeepFromAi] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      let unread = 0;
      for (const f of Array.from(files)) {
        if (f.size > 50 * 1024 * 1024) throw new Error(`${f.name} lebih dari 50 MB.`);
        const r = await api<{ indexed: boolean; private?: boolean }>("POST", `/knowledge/${target}`, { name: f.name, base64: await fileToBase64(f), note: note || undefined, private: keepFromAi || undefined });
        if (!r.indexed && !r.private) unread++;
      }
      setMsg(keepFromAi
        ? `${files.length} dokumen disimpan dan tidak dikirim ke AI.`
        : `${files.length} dokumen disimpan.${unread ? ` ${unread} tidak bisa dibaca isinya otomatis (tetap bisa dibuka agent).` : ""}`);
      setNote("");
      await docs.reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <PageHeader title="Knowledge" sub="Dokumen rujukan: RPS, rubrik, SOP, daftar harga, contoh. Agent mencarinya sebelum menjawab." />
      <div className="card">
        <div className="grid g2">
          <div className="field">
            <label>Simpan untuk</label>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="shared">Bersama (semua persona)</option>
              {personas.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Catatan (kapan dokumen ini dipakai)</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. rubrik untuk tugas esai" />
          </div>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label>Unggah dokumen</label>
          <input type="file" multiple disabled={busy} onChange={(e) => void upload(e.target.files)} />
          <div className="help">PDF, Word, teks, CSV, Markdown. Maks 50 MB per file. Disimpan di Mac mini; isinya dikirim ke AI saat agent membacanya.</div>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label><input type="checkbox" checked={keepFromAi} disabled={busy} onChange={(e) => setKeepFromAi(e.target.checked)} /> Jangan kirim ke AI</label>
          <div className="help">Dokumen hanya disimpan. Agent tidak bisa membuka atau mencarinya.</div>
        </div>
        {busy && <p className="muted">Mengunggah…</p>}
        {msg && <div className="notice ok" style={{ marginTop: 10 }}>{msg}</div>}
        <ErrorNote error={err ?? docs.error} />
      </div>
      <div className="card">
        <h2>Dokumen</h2>
        {!docs.data?.length ? <p className="muted">Belum ada dokumen.</p> : (
          <table>
            <thead><tr><th>Nama</th><th>Ukuran</th><th>Diubah</th><th>Untuk AI</th><th /></tr></thead>
            <tbody>
              {docs.data.map((d) => (
                <tr key={d.name}>
                  <td>{d.name}</td><td>{(d.size / 1024).toFixed(0)} KB</td><td className="small">{fmtDate(d.modified)}</td>
                  <td className="small">{d.private ? "Tidak dikirim" : "Boleh dibaca"}{" "}
                    <ActionButton className="small" onClick={async () => { await api("PATCH", `/knowledge/${target}/${encodeURIComponent(d.name)}`, { private: !d.private }); await docs.reload(); }}>{d.private ? "Izinkan untuk AI" : "Jangan kirim ke AI"}</ActionButton></td>
                  <td><ActionButton className="small danger" confirm={`Hapus ${d.name}?`} onClick={async () => { await api("DELETE", `/knowledge/${target}/${encodeURIComponent(d.name)}`); await docs.reload(); }}>Hapus</ActionButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
