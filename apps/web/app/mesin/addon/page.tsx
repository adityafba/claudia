"use client";
import { useState } from "react";
import { useApi, api, fmtDate } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton, Badge } from "@/components/ui";

interface Field { key: string; label: string; type: string; options?: string[]; default?: string; help?: string; when?: string; required: boolean; hasCommand: boolean }
interface Addon {
  id: string; name: string; version: string; description: string; category: string; cost_note?: string; permissions: string[];
  fields: Field[]; enabled: boolean; personaIds: string[]; settings: Record<string, string>; lastTestOk: number | null; lastTestAt: string | null;
}

function visible(f: Field, v: Record<string, string>): boolean {
  if (!f.when) return true;
  const m = f.when.match(/^\s*([a-z0-9_]+)\s*==\s*([\w.-]+)\s*$/);
  return !m || v[m[1]!] === m[2];
}

function Configure({ a, personas, onDone }: { a: Addon; personas: { id: string; name: string }[]; onDone: () => void }) {
  const init: Record<string, string> = {};
  for (const f of a.fields) init[f.key] = a.settings[f.key] ?? f.default ?? "";
  const [values, setValues] = useState(init);
  const [pids, setPids] = useState<string[]>(a.personaIds);
  const [err, setErr] = useState<string | null>(null);
  const [test, setTest] = useState<{ ok: boolean; output: string } | null>(null);
  const [loginCmd, setLoginCmd] = useState<string | null>(null);

  return (
    <div className="stack" style={{ marginTop: 12 }}>
      {a.fields.filter((f) => visible(f, values)).map((f) => (
        <div className="field" key={f.key}>
          <label>{f.label}{f.required && f.type !== "cli-login" ? " *" : ""}</label>
          {f.type === "select" ? (
            <select value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
              <option value="">Pilih…</option>
              {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : f.type === "cli-login" ? (
            <div>
              <ActionButton onClick={async () => { const r = await api<{ command: string | null }>("POST", `/addons/${a.id}/login-command`, { values }); setLoginCmd(r.command); }}>Tampilkan langkah login</ActionButton>
              {loginCmd && (
                <div className="small" style={{ marginTop: 6 }}>
                  Buka Terminal di Mac mini (atau lewat Screen Sharing), jalankan perintah ini, lalu login dengan akun langgananmu di browser:
                  <pre>{loginCmd}</pre>
                </div>
              )}
            </div>
          ) : (
            <input type={f.type === "secret" ? "password" : f.type === "url" ? "url" : "text"} value={values[f.key]} placeholder={f.type === "secret" && a.enabled ? "(tersimpan — isi untuk mengganti)" : ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          )}
          {f.help && <div className="help">{f.help}</div>}
        </div>
      ))}
      <div className="field">
        <label>Dipakai oleh persona</label>
        <div className="row">
          {personas.map((p) => (
            <label key={p.id} className="row" style={{ fontWeight: 400 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={pids.includes(p.id)} onChange={(e) => setPids(e.target.checked ? [...pids, p.id] : pids.filter((x) => x !== p.id))} />
              {p.name}
            </label>
          ))}
        </div>
      </div>
      <ErrorNote error={err} />
      {test && <div className={`notice ${test.ok ? "ok" : "err"}`}>{test.ok ? "Tes koneksi berhasil." : "Tes koneksi gagal."}<pre>{test.output}</pre></div>}
      <div className="row">
        <ActionButton className="primary" disabled={pids.length === 0} onClick={async () => {
          setErr(null);
          try {
            const r = await api<{ test: { ok: boolean; output: string } }>("POST", `/addons/${a.id}/configure`, { values, personaIds: pids });
            setTest(r.test);
            onDone();
          } catch (e) { setErr((e as Error).message); }
        }}>{a.enabled ? "Simpan & tes" : "Aktifkan & tes"}</ActionButton>
        {a.enabled && <ActionButton onClick={async () => setTest(await api("POST", `/addons/${a.id}/test`, {}))}>Tes koneksi</ActionButton>}
        {a.enabled && <ActionButton className="danger" confirm="Nonaktifkan add-on ini dan hapus rahasianya dari Keychain?" onClick={async () => { await api("POST", `/addons/${a.id}/disable`, { purge: true }); onDone(); }}>Nonaktifkan</ActionButton>}
      </div>
    </div>
  );
}

export default function Addons() {
  const { data, error, reload } = useApi<Addon[]>("/addons");
  const personas = useApi<{ id: string; name: string }[]>("/personas");
  const [open, setOpen] = useState<string | null>(null);
  const cats = [...new Set(data?.map((a) => a.category) ?? [])];
  return (
    <div className="stack">
      <PageHeader title="Add-on" sub="Kemampuan tambahan. Saat diaktifkan, Claudia meminta data koneksinya, menyimpan rahasia di Keychain, lalu mengujinya." />
      <ErrorNote error={error} />
      {cats.map((cat) => (
        <div key={cat} className="stack">
          <h2 style={{ textTransform: "capitalize" }}>{cat}</h2>
          <div className="grid g2">
            {data!.filter((a) => a.category === cat).map((a) => (
              <div key={a.id} className="card">
                <div className="row between">
                  <h3 style={{ margin: 0 }}>{a.name}</h3>
                  {a.enabled ? <Badge status={a.lastTestOk === 0 ? "failed" : "ok"} label={a.lastTestOk === 0 ? "koneksi gagal" : "aktif"} /> : <Badge status="" label="nonaktif" />}
                </div>
                <p className="muted small" style={{ marginTop: 6 }}>{a.description}</p>
                {a.cost_note && <p className="small muted">Biaya: {a.cost_note}</p>}
                {a.enabled && <p className="small">Persona: {a.personaIds.join(", ")} · dites {fmtDate(a.lastTestAt)}</p>}
                <button className="small" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "Tutup" : a.enabled ? "Atur" : "Aktifkan"}</button>
                {open === a.id && <Configure a={a} personas={personas.data ?? []} onDone={() => void reload()} />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
