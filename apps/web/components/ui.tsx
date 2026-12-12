"use client";
import { useState } from "react";

const STATUS_TONE: Record<string, string> = {
  succeeded: "ok", executed: "ok", active: "ok", ok: "ok", approved: "ok",
  running: "info", queued: "info", pending: "warn", waiting_approval: "warn", deferred: "warn", blocked: "warn",
  timeout: "warn", interrupted: "warn", unknown: "", warn: "warn", uncertain: "warn",
  failed: "bad", rejected: "bad", expired: "bad", canceled: "", error: "bad", fail: "bad",
};

const STATUS_ID: Record<string, string> = {
  queued: "Antre", running: "Berjalan", waiting_approval: "Menunggu izin", succeeded: "Selesai", failed: "Gagal",
  timeout: "Waktu habis", interrupted: "Terputus", deferred: "Ditunda", rejected: "Ditolak", expired: "Kedaluwarsa",
  blocked: "Terblokir", canceled: "Dibatalkan", pending: "Menunggu", approved: "Disetujui", executed: "Dieksekusi",
  uncertain: "Perlu dicek",
};

export function Badge({ status, label }: { status: string; label?: string }) {
  return <span className={`badge ${STATUS_TONE[status] ?? ""}`}>{label ?? STATUS_ID[status] ?? status}</span>;
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="header row between">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="notice err">{error}</div>;
}

/** Tombol yang menjalankan aksi async dan menampilkan status/error-nya sendiri. */
export function ActionButton({
  onClick, children, className, confirm: confirmText, disabled,
}: {
  onClick: () => Promise<unknown>;
  children: React.ReactNode;
  className?: string;
  confirm?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span>
      <button
        className={className}
        disabled={busy || disabled}
        onClick={async () => {
          if (confirmText && !window.confirm(confirmText)) return;
          setBusy(true);
          setErr(null);
          try {
            await onClick();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "…" : children}
      </button>
      {err && <span className="small" style={{ color: "var(--bad)", marginLeft: 8 }}>{err}</span>}
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="card empty">{children}</div>;
}
