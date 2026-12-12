"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Button, Panel } from "../ui";
import { SectionHeader, StatusPill, SwitchRow } from "./Controls";
import {
  accountStatusView,
  buildAddAccountCommand,
  maskEmailDisplay,
  reorderAccountIds,
} from "./helpers";
import type { AccountsDto } from "./types";
import styles from "./settings.module.css";

export function AccountsSection({
  onFeedback,
}: {
  onFeedback(text: string, kind?: "ok" | "info" | "warn" | "bad"): void;
}) {
  const [data, setData] = useState<AccountsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const next = await api<AccountsDto>("GET", "/accounts");
      setData(next);
      setNowMs(Date.now());
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Daftar akun Claude belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleAutoSwitch = async (next: boolean) => {
    setError(null);
    setBusyId("autoswitch");
    try {
      await api("PUT", "/settings", { accounts: { autoSwitch: next } });
      await load();
      onFeedback(
        next ? "Pindah akun otomatis dinyalakan." : "Pindah akun otomatis dimatikan.",
        "ok",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const togglePause = async (id: string, paused: boolean, label: string) => {
    setError(null);
    setBusyId(id);
    try {
      await api("POST", `/accounts/${encodeURIComponent(id)}/${paused ? "resume" : "pause"}`, {});
      await load();
      onFeedback(paused ? `Akun ${label} dilanjutkan.` : `Akun ${label} dijeda.`, "ok");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const move = async (index: number, delta: -1 | 1) => {
    if (!data) return;
    const ids = reorderAccountIds(
      data.accounts.map((a) => a.id),
      index,
      delta,
    );
    if (!ids) return;
    setError(null);
    setBusyId(data.accounts[index]!.id);
    try {
      await api("PUT", "/accounts/order", { ids });
      await load();
      onFeedback("Urutan akun Claude diperbarui.", "ok");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const addCmd = buildAddAccountCommand(labelInput);

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(addCmd);
      onFeedback("Perintah Terminal disalin.", "info");
    } catch {
      setError("Gagal menyalin otomatis. Pilih teks perintah secara manual.");
    }
  };

  return (
    <Panel as="section" id="akun" className={styles.section} aria-labelledby="sec-akun">
      <SectionHeader
        id="sec-akun"
        title="Akun Claude"
        help="Kelola akun langganan Claude di Mac mini. Claudia tidak pernah menyimpan kata sandi atau token akunmu."
      />

      {error && (
        <p className={styles.inlineError} role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className={styles.helpText} role="status">
          Memuat daftar akun…
        </p>
      ) : data && data.accounts.length > 0 ? (
        <ul className={styles.itemList} aria-label="Daftar akun Claude">
          {data.accounts.map((acc, i) => {
            const st = accountStatusView(acc, nowMs);
            const busy = busyId === acc.id;
            return (
              <li key={acc.id} className={styles.itemRow}>
                <div className={styles.itemMeta}>
                  <div className={styles.itemTitleRow}>
                    <span className={styles.monoMeta}>#{i + 1}</span>
                    <span className={styles.itemName}>{acc.label}</span>
                    <StatusPill tone={st.tone}>{st.label}</StatusPill>
                  </div>
                  <span className={styles.monoMeta}>{maskEmailDisplay(acc.email)}</span>
                </div>
                <div className={styles.actions}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={styles.orderBtn}
                    disabled={busy || i === 0}
                    aria-label={`Naikkan urutan akun ${acc.label}`}
                    title="Naikkan urutan"
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={styles.orderBtn}
                    disabled={busy || i === data.accounts.length - 1}
                    aria-label={`Turunkan urutan akun ${acc.label}`}
                    title="Turunkan urutan"
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => togglePause(acc.id, acc.paused, acc.label)}
                  >
                    {acc.paused ? "Lanjutkan" : "Jeda"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.inlineInfo}>
          Belum ada akun tambahan terdaftar. Saat ini Claudia memakai login Claude bawaan di Mac mini.
        </p>
      )}

      {data && (
        <div className={styles.switchGroup}>
          <SwitchRow
            label="Pindah akun otomatis saat kuota habis"
            description="Jika menyala, misi berikutnya otomatis beralih ke akun cadangan saat akun aktif mencapai batas kuota atau keluar login."
            checked={data.autoSwitch}
            disabled={busyId === "autoswitch"}
            onChange={toggleAutoSwitch}
          />
        </div>
      )}

      <div className={styles.subCard}>
        <h3 className={styles.subTitle}>Tambah akun Claude</h3>
        <p className={styles.helpText}>
          Login akun dilakukan langsung di browser lewat Terminal Mac mini agar rahasia tetap di luar Claudia.
        </p>
        <div className={styles.field}>
          <label htmlFor="akun-label-baru" className={styles.label}>
            Nama label akun (opsional)
          </label>
          <input
            id="akun-label-baru"
            className={styles.input}
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="mis. Pribadi atau Kantor"
            maxLength={40}
          />
        </div>
        <div className={styles.commandBox}>
          <code className={styles.commandCode}>{addCmd}</code>
          <Button variant="ghost" size="sm" onClick={copyCommand}>
            Salin perintah
          </Button>
        </div>
      </div>
    </Panel>
  );
}
