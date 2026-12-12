"use client";
import { MicButton } from "@/game/ui/MicButton";
import { appendTranscript } from "@/game/ui/mic-state";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { useApi, api } from "@/lib/client";
import { PageHeader, ErrorNote } from "@/components/ui";

interface Detail {
  interview: { id: string; persona_id: string; stage: number; status: string };
  summaries: Record<string, string>;
  messages: { role: string; content: string; stage: number }[];
  stages: { n: number; title: string; goal: string }[];
}
interface GenResult { personaId: string; jobs: { id: string; title: string; enabled: boolean; schedule: string | null }[]; dryRunIds: number[] }

export default function InterviewChat({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<Detail>(`/interviews/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gen, setGen] = useState<GenResult | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [data?.messages.length, busy]);

  // Sapaan pembuka otomatis untuk interview yang belum ada pesannya.
  useEffect(() => {
    if (data && data.messages.length === 0 && !busy) void send("Halo, mari mulai.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.interview.id]);

  async function send(msg?: string) {
    if (busy || micBusy) return;
    const t = (msg ?? text).trim();
    if (!t) return;
    setBusy(true);
    setErr(null);
    setText("");
    try {
      await api("POST", `/interviews/${id}/message`, { text: t });
    } catch (e) {
      setErr((e as Error).message);
      if (!msg) setText(t);
    } finally {
      setBusy(false);
      await reload();
    }
  }

  async function generate() {
    setBusy(true);
    setErr(null);
    try {
      setGen(await api<GenResult>("POST", `/interviews/${id}/generate`, {}));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      await reload();
    }
  }

  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  const last = Math.max(...data.stages.map((s) => s.n));
  const finished = data.interview.stage > last;
  const done = data.interview.status === "done";

  return (
    <div className="stack">
      <PageHeader title={`Interview: ${data.interview.persona_id}`} sub="Jawab dengan cerita yang konkret. Bisa dijeda dan dilanjutkan kapan saja." />
      <div className="stages">
        {data.stages.map((s) => (
          <span key={s.n} className={`stage ${s.n < data.interview.stage ? "done" : s.n === data.interview.stage ? "now" : ""}`} title={s.goal}>
            {s.n}. {s.title}
          </span>
        ))}
      </div>
      <ErrorNote error={err} />

      {gen && (
        <div className="notice ok">
          Persona <b>{gen.personaId}</b> dibuat. {gen.dryRunIds.length} uji kering sedang dijalankan untuk membuktikan otomasinya bekerja.
          <div style={{ marginTop: 6 }}>
            Otomasi: {gen.jobs.map((j) => `${j.title}${j.enabled ? "" : " (nonaktif)"}`).join(", ")}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <Link className="btn" href={`/mesin/persona/${gen.personaId}`}>Lihat persona</Link>
            <Link className="btn" href="/mesin/otomasi">Atur otomasi</Link>
            <Link className="btn" href="/mesin/akses">Login ke situs</Link>
          </div>
        </div>
      )}

      <div className="interviewGrid">
        <div className="card">
          <div className="chat">
            {data.messages.map((m, i) => (
              <div key={i} className={`bubble ${m.role === "user" ? "user" : "assistant"}`}>{m.content}</div>
            ))}
            {busy && <div className="bubble assistant muted">Claudia sedang berpikir…</div>}
            <div ref={bottom} />
          </div>
          {!done && (
            <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
              <MicButton disabled={busy} onBusyChange={setMicBusy} onTranscript={(result) => setText((draft) => appendTranscript(draft, result))} />
              <textarea
                style={{ flex: 1, minHeight: 60 }}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
                }}
                placeholder="Tulis jawabanmu… (⌘/Ctrl + Enter untuk kirim)"
                disabled={busy}
              />
              <button className="primary" disabled={busy || micBusy || !text.trim()} onClick={() => send()}>Kirim</button>
            </div>
          )}
        </div>

        <div className="card stack">
          <h3>Ringkasan per babak</h3>
          <p className="muted small">Periksa dan perbaiki sebelum membuat persona.</p>
          {data.stages.map((s) => (
            <div key={s.n}>
              <div className="row between">
                <b className="small">{s.n}. {s.title}</b>
                {data.summaries[String(s.n)] && !done && (
                  <button className="small" onClick={() => { setEditing(s.n); setDraft(data.summaries[String(s.n)] ?? ""); }}>Ubah</button>
                )}
              </div>
              {editing === s.n ? (
                <>
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
                  <div className="row">
                    <button className="small primary" onClick={async () => {
                      await api("PUT", `/interviews/${id}/summary`, { stage: s.n, text: draft });
                      setEditing(null);
                      await reload();
                    }}>Simpan</button>
                    <button className="small" onClick={() => setEditing(null)}>Batal</button>
                  </div>
                </>
              ) : (
                <p className="small muted" style={{ whiteSpace: "pre-wrap" }}>{data.summaries[String(s.n)] ?? "—"}</p>
              )}
            </div>
          ))}
          {!done && (
            <div>
              <button className="primary" disabled={busy || Object.keys(data.summaries).length === 0} onClick={generate}>
                {busy ? "Memproses…" : "Buat persona"}
              </button>
              <div className="help">{finished ? "Semua babak selesai." : "Bisa dibuat sekarang; babak yang belum selesai bisa dilengkapi nanti lewat interview ulang."}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
