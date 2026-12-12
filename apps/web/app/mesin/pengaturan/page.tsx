"use client";
import { useEffect, useState } from "react";
import { useApi, api } from "@/lib/client";
import { PageHeader, ErrorNote, ActionButton } from "@/components/ui";

interface Settings {
  owner: { name: string; defaultPersona?: string };
  timezone: string;
  concurrency: number;
  runs: { defaultTimeoutSec: number; approvalTtlHours: number };
  channels: { telegram: { enabled: boolean; allowlist: string[] }; whatsapp: { enabled: boolean; allowlist: string[] } };
  telegramTokenSet: boolean;
  pinSet: boolean;
  secretStore: string;
  personas: string[];
}

export default function Pengaturan() {
  const { data, error, reload } = useApi<Settings>("/settings");
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [pins, setPins] = useState({ oldPin: "", pin: "" });

  useEffect(() => {
    if (!data) return;
    setF({
      ownerName: data.owner.name,
      defaultPersona: data.owner.defaultPersona ?? "",
      timezone: data.timezone,
      concurrency: String(data.concurrency),
      defaultTimeoutSec: String(data.runs.defaultTimeoutSec),
      approvalTtlHours: String(data.runs.approvalTtlHours),
      tg: data.channels.telegram.allowlist.join(", "),
      wa: data.channels.whatsapp.allowlist.join(", "),
    });
  }, [data]);

  const list = (s: string) => s.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function save(extra: Record<string, unknown> = {}) {
    setErr(null);
    try {
      await api("PUT", "/settings", {
        ownerName: f.ownerName,
        defaultPersona: f.defaultPersona,
        timezone: f.timezone,
        concurrency: Number(f.concurrency),
        defaultTimeoutSec: Number(f.defaultTimeoutSec),
        approvalTtlHours: Number(f.approvalTtlHours),
        telegramAllowlist: list(f.tg ?? ""),
        whatsappAllowlist: list(f.wa ?? "").map((n) => n.replace(/^\+/, "").replace(/^0/, "62")),
        ...extra,
      });
      setMsg("Tersimpan.");
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  return (
    <div className="stack">
      <PageHeader title="Pengaturan" />
      {msg && <div className="notice ok">{msg}</div>}
      <ErrorNote error={err} />

      <div className="card">
        <h2>Umum</h2>
        <div className="grid g2">
          <div className="field"><label>Nama pemilik</label><input value={f.ownerName ?? ""} onChange={set("ownerName")} /></div>
          <div className="field"><label>Zona waktu</label><input value={f.timezone ?? ""} onChange={set("timezone")} /><div className="help">mis. Asia/Jakarta, Asia/Makassar, Asia/Jayapura</div></div>
          <div className="field">
            <label>Persona default untuk chat</label>
            <select value={f.defaultPersona ?? ""} onChange={set("defaultPersona")}>
              <option value="">(persona pertama)</option>
              {data.personas.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="field"><label>Run bersamaan (1–4)</label><input type="number" min={1} max={4} value={f.concurrency ?? ""} onChange={set("concurrency")} /><div className="help">Lebih kecil = kuota langganan lebih awet.</div></div>
          <div className="field"><label>Batas waktu run (detik)</label><input type="number" value={f.defaultTimeoutSec ?? ""} onChange={set("defaultTimeoutSec")} /></div>
          <div className="field"><label>Approval kedaluwarsa (jam)</label><input type="number" value={f.approvalTtlHours ?? ""} onChange={set("approvalTtlHours")} /></div>
        </div>
        <div style={{ marginTop: 12 }}><button className="primary" onClick={() => save()}>Simpan</button></div>
      </div>

      <div className="card">
        <h2>Telegram</h2>
        <p className="small muted">Buat bot lewat @BotFather, tempel tokennya di sini. Lalu kirim /start ke bot untuk melihat chat id, dan masukkan ke daftar izin.</p>
        <p className="small">Status: {data.channels.telegram.enabled ? "aktif" : "nonaktif"} · token {data.telegramTokenSet ? "tersimpan" : "belum ada"}</p>
        <div className="grid g2">
          <div className="field"><label>Token bot</label><input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={data.telegramTokenSet ? "(tersimpan)" : "123456:ABC…"} /></div>
          <div className="field"><label>Chat id yang diizinkan</label><input value={f.tg ?? ""} onChange={set("tg")} placeholder="mis. 123456789" /></div>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {token && <ActionButton className="primary" onClick={async () => { await api("POST", "/settings/telegram-token", { token }); setToken(""); await save({ telegramEnabled: true }); }}>Simpan token</ActionButton>}
          <button onClick={() => save({ telegramEnabled: !data.channels.telegram.enabled })}>{data.channels.telegram.enabled ? "Nonaktifkan" : "Aktifkan"}</button>
          <button onClick={() => save()}>Simpan daftar izin</button>
        </div>
      </div>

      <div className="card">
        <h2>WhatsApp</h2>
        <p className="small muted">Memakai WhatsApp Web (tidak resmi). Gunakan nomor khusus. Pasang dulu dengan <code>claudia channel whatsapp-install</code>, aktifkan, lalu scan QR yang muncul di log.</p>
        <div className="field"><label>Nomor yang diizinkan</label><input value={f.wa ?? ""} onChange={set("wa")} placeholder="mis. 6281234567890" /></div>
        <div className="row" style={{ marginTop: 12 }}>
          <button onClick={() => save({ whatsappEnabled: !data.channels.whatsapp.enabled })}>{data.channels.whatsapp.enabled ? "Nonaktifkan" : "Aktifkan"}</button>
          <button onClick={() => save()}>Simpan daftar izin</button>
        </div>
      </div>

      <div className="card">
        <h2>Keamanan</h2>
        <p className="small">Rahasia disimpan di: <b>{data.secretStore === "keychain" ? "macOS Keychain" : "file lokal (mode pengembangan)"}</b></p>
        <div className="grid g2">
          <div className="field"><label>PIN lama</label><input type="password" inputMode="numeric" value={pins.oldPin} onChange={(e) => setPins({ ...pins, oldPin: e.target.value })} /></div>
          <div className="field"><label>PIN baru</label><input type="password" inputMode="numeric" value={pins.pin} onChange={(e) => setPins({ ...pins, pin: e.target.value })} /></div>
        </div>
        <div style={{ marginTop: 12 }}>
          <ActionButton onClick={async () => {
            const res = await fetch("/api/auth/change-pin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pins) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error ?? "Gagal mengganti PIN.");
            setPins({ oldPin: "", pin: "" });
            setMsg("PIN diganti.");
          }}>Ganti PIN</ActionButton>
        </div>
      </div>

      <div className="card">
        <h2>Pemeliharaan</h2>
        <div className="row">
          <ActionButton onClick={async () => { const r = await api<{ file: string }>("POST", "/backup", {}); setMsg(`Backup: ${r.file}`); }}>Backup sekarang</ActionButton>
          <ActionButton onClick={async () => { await api("POST", "/worker/pause", { reason: "Dijeda dari web UI." }); setMsg("Otomasi dijeda."); }}>Jeda otomasi</ActionButton>
          <ActionButton onClick={async () => { await api("POST", "/worker/resume", {}); setMsg("Otomasi dilanjutkan."); }}>Lanjutkan otomasi</ActionButton>
          <ActionButton onClick={async () => { await api("POST", "/resync", {}); setMsg("Persona dimuat ulang dari disk."); }}>Muat ulang persona</ActionButton>
        </div>
      </div>
    </div>
  );
}
