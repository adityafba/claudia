"use client";
import { useState } from "react";

export default function LoginForm({ setup }: { setup: boolean }) {
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (setup && pin !== pin2) return setErr("PIN tidak sama.");
    setBusy(true);
    const res = await fetch(setup ? "/api/auth/setup" : "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) window.location.href = setup ? "/mesin/setup" : "/";
    else if (data.needsSetup) window.location.reload();
    else setErr(data.error ?? "Gagal masuk.");
  }

  return (
    <form onSubmit={submit}>
      <p className="muted">{setup ? "Buat PIN untuk mengamankan Claudia (4–12 digit)." : "Masukkan PIN untuk masuk."}</p>
      {err && <div className="notice err">{err}</div>}
      <div className="field">
        <label htmlFor="pin">PIN</label>
        <input id="pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus />
      </div>
      {setup && (
        <div className="field">
          <label htmlFor="pin2">Ulangi PIN</label>
          <input id="pin2" type="password" inputMode="numeric" value={pin2} onChange={(e) => setPin2(e.target.value)} />
        </div>
      )}
      <div style={{ marginTop: 20 }}>
        <button className="primary loginSubmit" disabled={busy || pin.length < 4} type="submit">
          {busy ? "Memproses…" : setup ? "Simpan PIN" : "Masuk"}
        </button>
      </div>
    </form>
  );
}
