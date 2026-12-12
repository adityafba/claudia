"use client";
import { useEffect, useState } from "react";
import { useApi, api, fmtDate } from "@/lib/client";
import { ActionButton, Badge, ErrorNote } from "@/components/ui";
import { UpdateSourceField } from "@/game/settings/UpdateSourceField";

/** Bentuk respons GET /api/update (docs/02-api.md "Pembaruan"). */
interface UpdateStatus {
  state: { state: "idle" | "checking" | "applying" | "failed" | "done"; message: string; at: string; action?: "update" | "rollback" };
  current: { version: string; commit: string };
  channel: "stable" | "main";
  autoCheck: boolean;
  autoInstall: boolean;
  source: { configured: boolean; url: string | null; hint?: string };
  lastCheckedAt: string | null;
  available: boolean;
  latest: { version: string; commit: string; ref: string } | null;
  notes: string[];
  checkError: string | null;
  busy: { running: number; waitingApproval: number };
  canRollback: boolean;
  previous: { version: string; commit: string } | null;
}

const chk = { display: "flex", gap: 8, alignItems: "center", fontWeight: 400, margin: 0, width: "auto" } as const;
const chkIn = { width: "auto", flex: "none", margin: 0 } as const;
const label = (l: { version: string; commit: string; ref: string }) => (l.ref === "main" ? `main ${l.commit.slice(0, 7)}` : `v${l.version}`);

/**
 * Kartu "Pembaruan" di Ruang mesin → Pengaturan. Kemajuan dibaca dengan polling GET /update tiap 2 detik; galat jaringan
 * dianggap wajar karena layanan Claudia memang dimulai ulang di tengah pembaruan.
 */
export default function UpdateCard() {
  const [polling, setPolling] = useState(false);
  const { data, error, reload } = useApi<UpdateStatus>("/update", polling ? 2000 : 0);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const applying = data?.state.state === "applying";
  // polling menyala selama pembaruan berjalan (juga bila halaman dibuka di tengah pembaruan) dan mati sendiri sesudahnya
  useEffect(() => {
    if (applying) setPolling(true);
    else if (data && !error) setPolling(false);
  }, [applying, data, error]);

  if (!data) return <div className="card"><h2>Pembaruan</h2>{error ? <ErrorNote error={error} /> : <p className="muted">Memuat…</p>}</div>;

  const busyCount = data.busy.running + data.busy.waitingApproval;
  async function start(path: string, body: unknown) {
    setErr(null);
    setMsg(null);
    try {
      await api("POST", path, body);
      setPolling(true);
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function saveSettings(patch: Record<string, unknown>) {
    setErr(null);
    try {
      await api("PUT", "/update/settings", patch);
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="card">
      <h2>Pembaruan</h2>
      <p className="small">
        Versi terpasang: <b>v{data.current.version}</b> <span className="muted">({data.current.commit.slice(0, 7) || "-"})</span>
      </p>

      {applying && (
        <div className="notice warn" role="status">
          <b>{data.state.action === "rollback" ? "Mengembalikan versi…" : "Memperbarui Claudia…"}</b> {data.state.message}
          <div className="small muted" style={{ marginTop: 4 }}>
            {error ? "Claudia sedang memulai ulang; halaman ini akan tersambung lagi sendiri. " : ""}
            Jangan matikan Mac mini. Bila gagal, versi lama tetap dipakai.
          </div>
        </div>
      )}
      {!applying && data.state.state === "done" && data.state.message && <div className="notice ok">{data.state.message}</div>}
      {!applying && data.state.state === "failed" && <div className="notice err">Pembaruan gagal: {data.state.message} Versi lama tetap dipakai.</div>}
      {msg && <div className="notice ok">{msg}</div>}
      <ErrorNote error={err} />

      <UpdateSourceField url={data.source.url} disabled={applying} onSaved={reload} />
      {!data.source.configured ? (
        <div className="notice warn">
          Isi sumber pembaruan di atas, lalu tekan Simpan sumber.
        </div>
      ) : (
        <>
          <div className="grid g2" style={{ marginTop: 8 }}>
            <div className="field">
              <label>Jenis pembaruan</label>
              <select value={data.channel} disabled={applying} onChange={(e) => saveSettings({ channel: e.target.value })}>
                <option value="stable">Rilis stabil (disarankan)</option>
                <option value="main">Terbaru (untuk uji coba)</option>
              </select>
              <div className="help">Stabil hanya memasang versi yang sudah diberi nomor rilis.</div>
            </div>
            <div className="field">
              <label>Terakhir diperiksa</label>
              <div className="small">{data.lastCheckedAt ? fmtDate(data.lastCheckedAt) : "Belum pernah"}</div>
              <div className="help">Pemeriksaan otomatis berjalan sekali sehari, dini hari.</div>
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="small" style={chk}><input type="checkbox" style={chkIn} checked={data.autoCheck} onChange={(e) => saveSettings({ autoCheck: e.target.checked })} /> Periksa pembaruan tiap hari dan beri tahu saya</label>
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            <label className="small" style={chk}><input type="checkbox" style={chkIn} checked={data.autoInstall} onChange={(e) => saveSettings({ autoInstall: e.target.checked })} /> Pasang otomatis dini hari bila tidak ada pekerjaan berjalan</label>
          </div>
          {data.checkError && <p className="small" style={{ color: "var(--warn)", marginTop: 8 }}>Pemeriksaan terakhir gagal: {data.checkError}</p>}

          <div style={{ marginTop: 12 }}>
            {data.available && data.latest ? (
              <>
                <p><Badge status="warn" label="Ada pembaruan" /> <b>{label(data.latest)}</b></p>
                {data.notes.length > 0 && (
                  <>
                    <p className="small muted" style={{ marginTop: 8 }}>Yang berubah:</p>
                    <ul className="small" style={{ margin: "4px 0 0 18px" }}>{data.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                  </>
                )}
              </>
            ) : (
              <p className="small"><Badge status="ok" label="Terbaru" /> {data.lastCheckedAt ? "Claudia sudah memakai versi terbaru." : "Tekan “Periksa sekarang” untuk memastikan."}</p>
            )}
          </div>
        </>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <ActionButton
          disabled={applying || !data.source.configured}
          onClick={async () => {
            setMsg(null);
            setErr(null);
            const r = await api<{ error: string | null; available: boolean }>("POST", "/update/check", {});
            await reload();
            if (r.error) setErr(r.error);
            else setMsg(r.available ? "Ada pembaruan." : "Claudia sudah versi terbaru.");
          }}
        >
          Periksa sekarang
        </ActionButton>
        {data.available && (
          <ActionButton
            className="primary"
            disabled={applying}
            confirm={`Perbarui Claudia ke ${data.latest ? label(data.latest) : "versi baru"}?\n\nClaudia dibangun dan diuji dulu di tempat terpisah; bila gagal, versi lama tetap dipakai. Layanan dimulai ulang sebentar.${busyCount ? `\n\nPerhatian: ${data.busy.running} pekerjaan sedang berjalan dan ${data.busy.waitingApproval} menunggu izin. Yang berjalan akan terputus.` : ""}`}
            onClick={() => start("/update/apply", {})}
          >
            Perbarui sekarang
          </ActionButton>
        )}
        {data.canRollback && (
          <ActionButton
            disabled={applying}
            confirm={`Kembali ke versi sebelumnya (v${data.previous?.version ?? "?"})?\n\nLayanan dimulai ulang sebentar.`}
            onClick={() => start("/update/rollback", {})}
          >
            Kembali ke versi sebelumnya
          </ActionButton>
        )}
      </div>
      {data.source.configured && <p className="small muted" style={{ marginTop: 8 }}>Sumber: {data.source.url}</p>}
    </div>
  );
}
