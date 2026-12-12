"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi, api } from "@/lib/client";
import { PageHeader, ErrorNote, Badge, ActionButton } from "@/components/ui";
import { PrivacyNotice, type PrivacyNoticeDto } from "@/game/privacy";

interface Privacy { notice: PrivacyNoticeDto; acknowledgedAt: string | null; commandPersonas: string[] }
interface Check { id: string; title: string; status: string; detail: string; fix?: string; canFix: boolean }
interface Doc { checks: Check[]; summary: { ok: number; warn: number; fail: number } }

const STEPS = [
  { title: "Login akun Claude", ids: ["claude", "claude-login"], how: "Buka Terminal di Mac mini, jalankan `claude`, lalu ikuti login di browser." },
  { title: "Izin macOS", ids: ["filevault", "sleep"], how: "System Settings → Privacy & Security: izinkan Accessibility dan Screen Recording untuk Terminal; aktifkan Screen Sharing di General → Sharing." },
  { title: "Remote (Tailscale)", ids: ["tailscale"], how: "Buka aplikasi Tailscale, login, lalu akses Claudia dari HP/laptop lewat alamat Tailscale." },
  { title: "Kanal chat", ids: ["telegram"], how: "Atur di Pengaturan → Telegram atau WhatsApp." },
  { title: "Persona pertama", ids: ["personas"], how: "Mulai interview." },
];

export default function Setup() {
  const { data, error, reload } = useApi<Doc>("/doctor");
  const [fix, setFix] = useState<{ id: string; result: string }[] | null>(null);
  const privacy = useApi<Privacy>("/privacy");
  const byId = new Map(data?.checks.map((c) => [c.id, c]));
  return (
    <div className="stack">
      <PageHeader title="Setup & Doctor" sub="Status semua komponen dan langkah manual yang tersisa.">
        <ActionButton onClick={async () => { await reload(); }}>Periksa ulang</ActionButton>
        <ActionButton onClick={async () => { const r = await api<{ results: { id: string; result: string }[] }>("POST", "/doctor/fix", {}); setFix(r.results); await reload(); }}>Perbaiki otomatis</ActionButton>
      </PageHeader>
      <ErrorNote error={error} />
      {fix && <div className="notice ok">{fix.map((f) => `${f.id}: ${f.result}`).join(" · ") || "Tidak ada yang perlu diperbaiki otomatis."}</div>}

      <div className="card">
        <h2>Langkah manual</h2>
        {STEPS.map((s, i) => {
          const checks = s.ids.map((id) => byId.get(id)).filter(Boolean) as Check[];
          const done = checks.length > 0 && checks.every((c) => c.status === "ok");
          return (
            <div key={s.title} className="step">
              <div className="row between">
                <b>{i + 1}. {s.title}</b>
                <Badge status={done ? "ok" : "warn"} label={done ? "selesai" : "perlu dicek"} />
              </div>
              <div className="small muted">{s.how}</div>
              {s.title === "Kanal chat" && <Link className="small" href="/mesin/pengaturan">Buka Pengaturan →</Link>}
              {s.title === "Persona pertama" && <Link className="small" href="/mesin/interview">Mulai interview →</Link>}
            </div>
          );
        })}
      </div>

      {privacy.data && (
        <div className="card" id="privasi">
          <h2>{privacy.data.notice.title}</h2>
          <PrivacyNotice notice={privacy.data.notice} commandPersonas={privacy.data.commandPersonas} />
        </div>
      )}

      {data && (
        <div className="card">
          <div className="row between">
            <h2>Pemeriksaan</h2><Link href="/pengaturan#perlengkapan">Siapkan perlengkapan →</Link>
            <span className="small">{data.summary.ok} baik · {data.summary.warn} peringatan · {data.summary.fail} gagal</span>
          </div>
          <table>
            <tbody>
              {data.checks.map((c) => (
                <tr key={c.id}>
                  <td><Badge status={c.status} label={{ ok: "baik", warn: "peringatan", fail: "gagal", skip: "lewati" }[c.status] ?? c.status} /></td>
                  <td><b>{c.title}</b><div className="muted small">{c.detail}</div></td>
                  <td className="small">{c.status !== "ok" && c.status !== "skip" && c.fix ? <code>{c.fix}</code> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
