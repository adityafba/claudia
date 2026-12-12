"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import { SectionHeader } from "./Controls";
import type { InboxData } from "../inbox/types";
import styles from "./settings.module.css";
export function InboxSection() {
  const { data: personas } = useApi<{ id: string; name: string }[]>("/personas");
  const [selected, setSelected] = useState("");
  const persona = selected || personas?.[0]?.id || "";
  const { data, reload, error: loadError } = useApi<InboxData>(persona ? `/inbox/${persona}` : null);
  const [step, setStep] = useState(1);
  const [phone, setPhone] = useState("");
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [verify, setVerify] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [path, setPath] = useState("");
  useEffect(() => {
    setStep(1);
    setPath("");
    setToken("");
    setSecret("");
    setVerify("");
    setPhone("");
    setMessage("");
    setError("");
  }, [persona]);
  const connection = data?.connections.find((c) => c.channel === "whatsapp-cloud");
  async function save(enabled: boolean) {
    if (!persona) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api<{ webhookPath: string }>("PUT", `/inbox/${persona}/connection`, {
        enabled,
        ...(phone ? { phoneNumberId: phone } : {}),
        ...(token ? { token } : {}),
        ...(secret ? { appSecret: secret } : {}),
        ...(verify ? { verifyToken: verify } : {}),
      });
      setToken("");
      setSecret("");
      setVerify("");
      setPath(result.webhookPath);
      setMessage(
        enabled
          ? "Sambungan tersimpan. Selesaikan pengaturan penerimaan di Meta."
          : "Penerimaan dan pengiriman pelanggan dihentikan untuk persona ini.",
      );
      if (enabled) setStep(3);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel as="section" id="kotak-masuk" className={styles.section} aria-labelledby="sec-kotak-masuk">
      <SectionHeader
        id="sec-kotak-masuk"
        title="Kotak masuk pelanggan"
        help="WhatsApp Business resmi menerima pertanyaan pelanggan. Setiap balasan tetap perlu izinmu. Kanal chat pemilik tetap terpisah."
      />
      <label className={styles.field}>
        Persona
        <select className={styles.select} value={persona} onChange={(e) => setSelected(e.target.value)}>
          {personas?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <p className={styles.helpText}>
        {connection?.enabled ? "Aktif · WhatsApp Business" : "Belum aktif untuk persona ini"}
      </p>
      <nav className={styles.actions} aria-label="Langkah menyambungkan pelanggan">
        {["Siapkan nomor bisnis", "Simpan kunci", "Terima pesan"].map((label, index) => (
          <Button
            key={label}
            variant="ghost"
            size="sm"
            aria-current={step === index + 1 ? "step" : undefined}
            onClick={() => setStep(index + 1)}
          >
            {index + 1}. {label}
          </Button>
        ))}
      </nav>
      {step === 1 ? (
        <div>
          <p className={styles.helpText}>
            Buat aplikasi WhatsApp pada akun Meta Business milikmu. Di bagian WhatsApp → API Setup, gunakan nomor uji
            Meta terlebih dahulu. Catat Phone number ID dan access token; App secret ada di pengaturan dasar aplikasi.
          </p>
          <p className={styles.helpText}>
            Pesan pelanggan yang dibaca AI dikirim ke Anthropic. Meta memproses pesan sesuai ketentuannya. Balasan teks
            memerlukan pesan pelanggan dalam 24 jam terakhir.
          </p>
          <Button disabled={!persona} onClick={() => setStep(2)}>
            Lanjutkan
          </Button>
        </div>
      ) : null}
      {step === 2 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
          className={styles.fieldGrid}
        >
          <label className={styles.field}>
            Phone number ID
            <input
              className={styles.input}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              placeholder={connection ? "Nomor bisnis sudah tersimpan" : "Dari API Setup di Meta"}
            />
          </label>
          <label className={styles.field}>
            Access token
            <input
              type="password"
              className={styles.input}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="new-password"
              placeholder={connection ? "Kosongkan untuk memakai kunci tersimpan" : "Tempel access token"}
            />
          </label>
          <label className={styles.field}>
            App secret
            <input
              type="password"
              className={styles.input}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <label className={styles.field}>
            Kunci verifikasi pilihanmu
            <input
              type="password"
              minLength={16}
              className={styles.input}
              value={verify}
              onChange={(e) => setVerify(e.target.value)}
              autoComplete="new-password"
              aria-describedby="inbox-verify-help"
            />
            <span id="inbox-verify-help" className={styles.helpText}>
              Buat minimal 16 karakter. Pakai nilai yang sama sebagai Verify token di Meta. Kunci hanya disimpan di
              penyimpanan rahasia Mac.
            </span>
          </label>
          <div className={styles.actions}>
            <Button type="submit" disabled={busy || !persona}>
              {busy ? "Menyimpan…" : "Simpan dan lanjutkan"}
            </Button>
          </div>
        </form>
      ) : null}
      {step === 3 ? (
        <div className={styles.field}>
          <p className={styles.helpText}>
            Buka jalur penerimaan ini dari internet menggunakan Tailscale Funnel. Di Meta, isi Callback URL dengan
            alamat publikmu diikuti jalur di bawah, isi Verify token yang sama, lalu berlangganan messages. Jangan buka
            API atau ruang mesin ke internet.
          </p>
          <label className={styles.field}>
            Jalur penerimaan
            <input
              className={styles.input}
              readOnly
              value={path || (connection ? `/hooks/customer/${connection.id}/messages` : "Simpan kunci dahulu")}
            />
          </label>
          <p className={styles.helpText}>
            Claudia tetap mendengarkan di 127.0.0.1. Panduan perintah dan uji nomor Meta ada di docs/08-pengujian.md
            pada bagian Fase T.
          </p>
        </div>
      ) : null}
      {error || loadError ? (
        <p role="alert" className={styles.inlineError}>
          {error || loadError}
        </p>
      ) : null}
      {message ? (
        <p role="status" className={styles.inlineInfo}>
          {message}
        </p>
      ) : null}
      <div className={styles.actions}>
        <Link href="/kotak-masuk" className={styles.inlineLink}>
          Buka kotak masuk pelanggan
        </Link>
        {connection?.enabled ? (
          <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>
            Nonaktifkan untuk persona ini
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}
