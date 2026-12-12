"use client";
import { useState } from "react";
import { TeamSection } from "@/game/settings/TeamSection";
import { api, useApi } from "@/lib/client";
import styles from "@/game/settings/team.module.css";

export default function OrcaEnginePage() {
  const { data: personas } = useApi<{ id: string; name?: string }[]>("/personas");
  const [selected, setSelected] = useState("");
  const [proposal, setProposal] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [botId, setBotId] = useState("");
  const { data: team, reload } = useApi<{ bots: { id: string; name: string }[] }>("/orca");
  const prepare = async () => {
    setBusy(true); setMessage("");
    try { setProposal(JSON.stringify(await api("GET", `/personas/${encodeURIComponent(selected)}/orca-proposal`), null, 2)); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  };
  return <main><h1>Orca — diagnosis mesin bantuan</h1><TeamSection technical />
    <section><h2>Paket proposal bot (belum membuat bot)</h2>
      <p>Kru selalu siaga di Claudia menggunakan persona, jadwal, dan webhook native. Bot Orca tambahan tidak menjadi syarat.</p>
      <div className={styles.form}><label>Persona<select value={selected} onChange={(e) => { setSelected(e.target.value); setProposal(""); }}>
        <option value="">Pilih persona</option>{personas?.map((p) => <option key={p.id} value={p.id}>{p.name || p.id}</option>)}
      </select></label><button disabled={!selected || busy} onClick={() => void prepare()}>Siapkan paket teknis</button></div>
      {proposal && <><label>Paket proposal dan templat SOUL.md<textarea className={styles.proposal} readOnly value={proposal} /></label>
        <button onClick={() => void navigator.clipboard.writeText(proposal).then(() => setMessage("Paket disalin."), () => setMessage("Salin teks dari kotak paket."))}>Salin paket</button></>}
      <h3>Catat tautan ke bot yang sudah tersedia</h3><p>Ini hanya mencatat pilihan lokal setelah memverifikasi daftar bot; tidak membuat atau mengatur bot.</p>
      <div className={styles.form}><label>Bot<select value={botId} onChange={(e) => setBotId(e.target.value)}><option value="">Pilih bot</option>
        {team?.bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}</select></label>
        <button disabled={!selected || !botId || busy} onClick={() => {
          setBusy(true); void api("PUT", `/personas/${encodeURIComponent(selected)}/orca-link`, { botId, confirmed: true })
            .then(async () => { setMessage("Tautan diverifikasi dan dicatat."); await reload(); }, (e: Error) => setMessage(e.message)).finally(() => setBusy(false));
        }}>Konfirmasi tautan persona dan bot</button></div>
      {message && <p role="status">{message}</p>}
    </section></main>;
}
