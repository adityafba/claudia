"use client";
import { MicButton } from "@/game/ui/MicButton";
import { appendTranscript } from "@/game/ui/mic-state";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { useApi, api } from "@/lib/client";
import { streamInterviewTurn } from "@/lib/interview-stream";
import { PageHeader, ErrorNote } from "@/components/ui";
import { missingSlots, rolesChoiceMessage, slotLabel, stageViews, toggleId } from "@/game/create/chat";
import type { InterviewDetailDto, RoleChoice } from "@/game/create/types";

interface GenResult {
  personaId: string;
  jobs: { id: string; title: string; enabled: boolean; schedule: string | null }[];
  dryRunIds: number[];
  quality?: { fixed: string[]; dropped: string[] };
}

const OPENING = "Halo, mari mulai.";

export default function InterviewChat({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<InterviewDetailDto>(`/interviews/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [live, setLive] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [gen, setGen] = useState<GenResult | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [data?.messages.length, busy, live]);

  // Sapaan pembuka otomatis untuk interview yang belum ada pesannya.
  useEffect(() => {
    if (data && data.messages.length === 0 && !busy) void send(OPENING);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.interview.id]);

  async function send(msg?: string, opts: { skip?: boolean } = {}) {
    if (busy || micBusy) return;
    const t = (msg ?? text).trim();
    if (!t && !opts.skip) return;
    setBusy(true);
    setErr(null);
    setText("");
    setLive("");
    try {
      await streamInterviewTurn(id, { text: t, skip: opts.skip }, { onText: setLive, onDone: () => undefined });
    } catch (e) {
      setErr((e as Error).message);
      if (!msg) setText(t);
    } finally {
      setLive(null);
      setBusy(false);
      await reload();
    }
  }

  async function chooseRoles(roles: RoleChoice[]) {
    setErr(null);
    try {
      await api("POST", `/interviews/${id}/roles`, { roles });
      await send(rolesChoiceMessage(roles));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function generate(singleMission = false) {
    setBusy(true);
    setErr(null);
    try {
      setGen(await api<GenResult>("POST", `/interviews/${id}/generate`, singleMission ? { singleMission } : {}));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      await reload();
    }
  }

  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Memuat…</p>;
  const stages = stageViews(data);
  const last = Math.max(...stages.map((s) => s.n));
  const finished = data.interview.stage > last;
  const done = data.interview.status === "done";
  const state = data.state;
  const current = stages.find((s) => s.n === data.interview.stage);
  const need = missingSlots(current ?? null);
  const proposed = state?.roles.status === "menunggu" ? state.roles.proposed : [];

  return (
    <div className="stack">
      <PageHeader title={`Interview: ${data.interview.persona_id}`} sub="Jawab dengan cerita yang konkret. Bisa dijeda dan dilanjutkan kapan saja." />
      <div className="stages">
        {stages.map((s) => (
          <span key={s.n} className={`stage ${s.n < data.interview.stage ? "done" : s.n === data.interview.stage ? "now" : ""}`} title={s.goal}>
            {s.n}. {s.title}{state?.deep ? ` · ${s.coverage}%` : ""}
          </span>
        ))}
      </div>
      <ErrorNote error={err} />

      {gen && (
        <div className="notice ok">
          Persona <b>{gen.personaId}</b> siap. {gen.dryRunIds.length} uji kering sedang dijalankan untuk membuktikan otomasinya bekerja.
          <div style={{ marginTop: 6 }}>Otomasi: {gen.jobs.map((j) => `${j.title}${j.enabled ? "" : " (usulan, nonaktif)"}`).join(", ")}</div>
          {gen.quality && gen.quality.fixed.length > 0 && <div className="small muted">Kontrak misi dilengkapi otomatis: {gen.quality.fixed.join(", ")}</div>}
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
            {data.messages
              .filter((m, i) => !(i === 0 && m.role === "user" && m.content === OPENING))
              .map((m, i) => (
                <div key={i} className={`bubble ${m.role === "user" ? "user" : "assistant"}`}>{m.content}</div>
              ))}
            {live !== null && <div className="bubble assistant">{live || <span className="muted">Claudia sedang mengetik…</span>}</div>}
            <div ref={bottom} />
          </div>

          {proposed.length > 0 && !busy && (
            <div className="stack" style={{ marginTop: 12 }}>
              <b>Pilih peran Claudia (boleh lebih dari satu)</b>
              {proposed.map((r) => (
                <label key={r.id} className="step">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => setPicked((p) => toggleId(p, r.id))} /> <b>{r.title}</b>
                  <div className="muted small">{r.summary}</div>
                  <div className="small">Misi: {r.missions.join("; ")}</div>
                  {r.approvals.length > 0 && <div className="small muted">Perlu izin: {r.approvals.join(", ")}</div>}
                  {r.limits && r.limits.length > 0 && <div className="small muted">Belum bisa: {r.limits.join(" ")}</div>}
                </label>
              ))}
              <div>
                <button className="primary" disabled={picked.length === 0 || picked.length > 3} onClick={() => void chooseRoles(proposed.filter((r) => picked.includes(r.id)))}>
                  Pakai peran ini
                </button>
              </div>
            </div>
          )}

          {!done && (
            <>
              <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
                <MicButton disabled={busy} onBusyChange={setMicBusy} onTranscript={(result) => setText((draft) => appendTranscript(draft, result))} />
                <textarea
                  style={{ flex: 1, minHeight: 60 }}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder="Tulis jawabanmu… (Enter kirim, Shift+Enter baris baru)"
                  disabled={busy}
                />
                <button className="primary" disabled={busy || micBusy || !text.trim()} onClick={() => send()}>Kirim</button>
              </div>
              {state?.asking && !busy && (
                <button className="small" style={{ marginTop: 8 }} onClick={() => send("", { skip: true })}>Lewati pertanyaan ini</button>
              )}
            </>
          )}
        </div>

        <div className="card stack">
          {current && state?.deep && !finished && (
            <div>
              <h3>Kelengkapan bab {current.n}: {current.coverage}%</h3>
              {need.length > 0 ? (
                <>
                  <p className="small">Yang masih perlu kuketahui:</p>
                  <ul className="small muted">{need.map((s) => <li key={s.id}>{slotLabel(s)}{s.required ? "" : " (boleh dilewati)"}</li>)}</ul>
                </>
              ) : <p className="small muted">Bab ini sudah lengkap.</p>}
            </div>
          )}
          {state?.roles.status === "dipilih" && <p className="small">Peran Claudia: <b>{state.roles.chosen.map((r) => r.title).join(" + ")}</b></p>}
          <h3>Ringkasan per babak</h3>
          <p className="muted small">Periksa dan perbaiki sebelum membuat persona.</p>
          {stages.map((s) => (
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
            <div className="row">
              <button className="primary" disabled={busy || Object.keys(data.summaries).length === 0} onClick={() => generate()}>
                {busy ? "Memproses…" : "Buat persona"}
              </button>
              {!finished && (
                <button disabled={busy || Object.keys(data.summaries).length === 0} onClick={() => generate(true)}>Cukup dulu, satu misi</button>
              )}
              <div className="help">{finished ? "Semua babak selesai." : "Bisa dibuat sekarang; babak yang belum selesai bisa dilengkapi nanti lewat \"Ajari lagi\"."}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
