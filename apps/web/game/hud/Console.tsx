"use client";
import { useState } from "react";
import { api } from "../../lib/client";
import { parseCommand } from "../derive";
import { useGalaxy } from "../store";
import type { GalaxyPersona } from "../types";
import styles from "./hud.module.css";
import { MicButton } from "../ui/MicButton";
import { appendTranscript } from "../ui/mic-state";

/** Konsol: "Perintahkan atau tanya Claudia…". Awalan `@persona` mengarahkan ke persona lain. */
export function Console({ personas, activePersona }: { personas: readonly GalaxyPersona[]; activePersona: string | null }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const transmit = useGalaxy((s) => s.transmit);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending || micBusy) return;
    const cmd = parseCommand(text, personas, activePersona);
    if (!cmd.ok) {
      setError(cmd.error);
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api("POST", "/runs", { persona: cmd.persona, prompt: cmd.prompt });
      setText("");
      const who = personas.find((p) => p.id === cmd.persona)?.name ?? cmd.persona;
      transmit({ text: `Perintah diterima — ${who} mulai bekerja`, kind: "info" });
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : "coba lagi sebentar lagi";
      setError(`Perintah belum terkirim: ${msg}`);
    } finally {
      setSending(false);
    }
  };

  const target = text.trimStart().startsWith("@") ? null : personas.find((p) => p.id === activePersona)?.name;

  return (
    <form className={styles.console} onSubmit={submit} aria-label="Konsol">
      <div className={styles.consoleRow}>
        <label htmlFor="konsol" className={styles.srOnly}>
          Perintahkan atau tanya Claudia
        </label>
        <input
          id="konsol"
          className={styles.consoleInput}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
          placeholder="Perintahkan atau tanya Claudia…"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={20_000}
          aria-invalid={error ? true : undefined}
          aria-describedby="konsol-bantuan"
        />
        <MicButton disabled={sending} onBusyChange={setMicBusy} onTranscript={(result) => setText((draft) => appendTranscript(draft, result))} />
        <button type="submit" className={styles.consoleSend} disabled={sending || micBusy || !text.trim()}>
          {sending ? "Mengirim…" : "Kirim"}
        </button>
      </div>
      <p id="konsol-bantuan" className={error ? styles.consoleError : styles.consoleHint} role={error ? "alert" : undefined}>
        {error ??
          (target
            ? `Ke ${target}. Awali dengan @nama untuk persona lain.`
            : personas.length
              ? "Awali dengan @nama untuk memilih persona."
              : "Belum ada persona.")}
      </p>
    </form>
  );
}
