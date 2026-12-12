"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { useGalaxy, type TransmissionKind } from "../store";
import { Button, ConnectionIndicator, Logo, Panel, ReducedMotionToggle, Transmissions } from "../ui";
import { AccountsSection } from "./AccountsSection";
import { SectionHeader, StatusPill, SwitchRow } from "./Controls";
import {
  ENERGY_MAX,
  ENERGY_MIN,
  ENERGY_PRESETS,
  ENERGY_STEP,
  energyPresetFor,
  fetchDaemon,
  formatTokenBudget,
  timezoneOptionsWith,
  validateEnergyBudget,
  validateOwnerName,
  validatePinChange,
  validateTelegramAllowlist,
  validateTelegramToken,
  validateWhatsappAllowlist,
} from "./helpers";
import { HooksSection } from "./HooksSection";
import { OwnerMemorySection } from "./OwnerMemorySection";
import { PrivacySection } from "./PrivacySection";
import type { ImportSourceDto, SettingsDto } from "./types";
import { UpdateSection } from "./UpdateSection";
import { RemoteSection } from "./RemoteSection";
import { PrereqsSection } from "./PrereqsSection";
import { SpeechSection } from "./SpeechSection";
import { TeamSection } from "./TeamSection";
import { WhatsAppConnect } from "./WhatsAppConnect";
import { HarianCard } from "./HarianCard";
import { InboxSection } from "./InboxSection";
import styles from "./settings.module.css";

const ANCHORS = [
  { id: "profil", label: "Profil" },
  { id: "ingatan-pemilik", label: "Ingatan pemilik" },
  { id: "energi", label: "Energi" },
  { id: "akun", label: "Akun Claude" },
  { id: "kanal", label: "Kanal chat" },
  { id: "kotak-masuk", label: "Kotak masuk pelanggan" },
  { id: "perlengkapan", label: "Perlengkapan" },
  { id: "suara", label: "Suara" },
  { id: "pemicu", label: "Bot & pemicu" },
  { id: "tim-bantuan", label: "Tim bantuan AI" },
  { id: "pembaruan", label: "Pembaruan" },
  { id: "impor", label: "Impor" },
  { id: "tampilan", label: "Tampilan" },
  { id: "keamanan", label: "Keamanan" },
  { id: "komputer-jauh", label: "Komputer jarak jauh" },
] as const;

export function SettingsScreen() {
  const galaxy = useGalaxy((s) => s.galaxy);
  const prefs = useGalaxy((s) => s.prefs);
  const setPref = useGalaxy((s) => s.setPref);
  const transmit = useGalaxy((s) => s.transmit);
  const refreshGalaxy = useGalaxy((s) => s.refreshGalaxy);

  const [settings, setSettings] = useState<SettingsDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // 1. Profil
  const [ownerName, setOwnerName] = useState("");
  const [defaultPersona, setDefaultPersona] = useState("");
  const [timezone, setTimezone] = useState("Asia/Jakarta");
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  // 2. Energi
  const [energyBudget, setEnergyBudget] = useState(3_000_000);
  const [energyCustom, setEnergyCustom] = useState("3000000");
  const [energyErr, setEnergyErr] = useState<string | null>(null);
  const [energyBusy, setEnergyBusy] = useState(false);

  // 4. Kanal chat
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgAllowlist, setTgAllowlist] = useState("");
  const [tgErr, setTgErr] = useState<string | null>(null);
  const [tgBusy, setTgBusy] = useState(false);

  const [waEnabled, setWaEnabled] = useState(false);
  const [waAllowlist, setWaAllowlist] = useState("");
  const [waErr, setWaErr] = useState<string | null>(null);
  const [waBusy, setWaBusy] = useState(false);

  // 7. Impor persona (404 ditoleransi)
  const [importSources, setImportSources] = useState<ImportSourceDto[] | null>(null);
  const [importUnavailable, setImportUnavailable] = useState(false);

  // 9. Keamanan (PIN & jeda otomasi)
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [workerBusy, setWorkerBusy] = useState(false);
  const [securityErr, setSecurityErr] = useState<string | null>(null);

  const feedback = useCallback(
    (text: string, kind: TransmissionKind = "ok") => {
      transmit({ text, kind });
    },
    [transmit],
  );

  const hydrate = useCallback((d: SettingsDto) => {
    setSettings(d);
    setOwnerName(d.owner.name ?? "");
    setDefaultPersona(d.owner.defaultPersona ?? "");
    setTimezone(d.timezone || "Asia/Jakarta");
    const budget = d.energyBudget24h || 3_000_000;
    setEnergyBudget(budget);
    setEnergyCustom(String(budget));
    setTgEnabled(d.channels.telegram.enabled);
    setTgAllowlist(d.channels.telegram.allowlist.join(", "));
    setWaEnabled(d.channels.whatsapp.enabled);
    setWaAllowlist(d.channels.whatsapp.allowlist.join(", "));
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const d = await api<SettingsDto>("GET", "/settings");
      hydrate(d);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message || "Pengaturan belum bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void loadSettings();
    void (async () => {
      const res = await fetchDaemon<ImportSourceDto[]>("GET", "/import/sources");
      if (res.ok) {
        setImportSources(res.data);
      } else if (res.status === 404) {
        setImportUnavailable(true);
      }
    })();
  }, [loadSettings]);

  const personaNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of galaxy?.personas ?? []) map.set(p.id, p.name);
    return map;
  }, [galaxy]);

  const tzOptions = useMemo(() => timezoneOptionsWith(timezone), [timezone]);
  const selectedPreset = energyPresetFor(energyBudget);

  // ---------- Handlers ----------

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErr(null);
    const check = validateOwnerName(ownerName);
    if (!check.ok) {
      setProfileErr(check.error);
      return;
    }
    setProfileBusy(true);
    try {
      await api("PUT", "/settings", {
        ownerName: check.value,
        defaultPersona,
        timezone,
      });
      await Promise.all([loadSettings(), refreshGalaxy()]);
      feedback("Profil tersimpan.");
    } catch (err) {
      setProfileErr((err as Error).message);
    } finally {
      setProfileBusy(false);
    }
  };

  const selectEnergyPreset = (tokens: number) => {
    setEnergyBudget(tokens);
    setEnergyCustom(String(tokens));
    setEnergyErr(null);
  };

  const saveEnergy = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnergyErr(null);
    const check = validateEnergyBudget(energyCustom);
    if (!check.ok) {
      setEnergyErr(check.error);
      return;
    }
    setEnergyBusy(true);
    try {
      await api("PUT", "/settings", { energyBudget24h: check.value });
      setEnergyBudget(check.value);
      setEnergyCustom(String(check.value));
      await Promise.all([loadSettings(), refreshGalaxy()]);
      feedback("Anggaran energi tersimpan.");
    } catch (err) {
      setEnergyErr((err as Error).message);
    } finally {
      setEnergyBusy(false);
    }
  };

  const toggleTelegram = async (next: boolean) => {
    setTgErr(null);
    setTgBusy(true);
    try {
      await api("PUT", "/settings", { telegramEnabled: next });
      setTgEnabled(next);
      await loadSettings();
      feedback(next ? "Telegram diaktifkan." : "Telegram dinonaktifkan.");
    } catch (err) {
      setTgErr((err as Error).message);
    } finally {
      setTgBusy(false);
    }
  };

  const saveTelegramToken = async () => {
    setTgErr(null);
    const check = validateTelegramToken(tgToken);
    if (!check.ok) {
      setTgErr(check.error);
      return;
    }
    setTgBusy(true);
    try {
      await api("POST", "/settings/telegram-token", { token: check.token });
      setTgToken("");
      await loadSettings();
      feedback("Token bot Telegram tersimpan dengan aman.");
    } catch (err) {
      setTgErr((err as Error).message);
    } finally {
      setTgBusy(false);
    }
  };

  const saveTelegramAllowlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setTgErr(null);
    const check = validateTelegramAllowlist(tgAllowlist);
    if (!check.ok) {
      setTgErr(check.error);
      return;
    }
    setTgBusy(true);
    try {
      await api("PUT", "/settings", { telegramAllowlist: check.list });
      await loadSettings();
      feedback("Daftar izin Telegram tersimpan.");
    } catch (err) {
      setTgErr((err as Error).message);
    } finally {
      setTgBusy(false);
    }
  };

  const toggleWhatsapp = async (next: boolean) => {
    setWaErr(null);
    setWaBusy(true);
    try {
      await api("PUT", "/settings", { whatsappEnabled: next });
      setWaEnabled(next);
      await loadSettings();
      feedback(next ? "WhatsApp diaktifkan." : "WhatsApp dinonaktifkan.");
    } catch (err) {
      setWaErr((err as Error).message);
    } finally {
      setWaBusy(false);
    }
  };

  const saveWhatsappAllowlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaErr(null);
    const check = validateWhatsappAllowlist(waAllowlist);
    if (!check.ok) {
      setWaErr(check.error);
      return;
    }
    setWaBusy(true);
    try {
      await api("PUT", "/settings", { whatsappAllowlist: check.list });
      await loadSettings();
      feedback("Daftar izin WhatsApp tersimpan.");
    } catch (err) {
      setWaErr((err as Error).message);
    } finally {
      setWaBusy(false);
    }
  };

  const submitChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinErr(null);
    const check = validatePinChange(oldPin, newPin, confirmPin);
    if (!check.ok) {
      setPinErr(check.error);
      return;
    }
    setPinBusy(true);
    try {
      const res = await fetch("/api/auth/change-pin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ oldPin, pin: newPin }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Gagal mengganti PIN.");
      setOldPin("");
      setNewPin("");
      setConfirmPin("");
      feedback("PIN berhasil diganti.");
    } catch (err) {
      setPinErr((err as Error).message);
    } finally {
      setPinBusy(false);
    }
  };

  const toggleWorkerPause = async () => {
    setSecurityErr(null);
    setWorkerBusy(true);
    const paused = Boolean(galaxy?.paused);
    try {
      await api("POST", paused ? "/worker/resume" : "/worker/pause", paused ? {} : { reason: "Dijeda dari Pengaturan." });
      await refreshGalaxy();
      feedback(paused ? "Semua otomasi dilanjutkan." : "Semua otomasi dijeda.", paused ? "ok" : "warn");
    } catch (err) {
      setSecurityErr((err as Error).message);
    } finally {
      setWorkerBusy(false);
    }
  };

  const detectedSources = useMemo(
    () => (importSources ? importSources.filter((s) => s.found) : []),
    [importSources],
  );

  return (
    <div className={styles.shell}>
      <Transmissions />

      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <Link href="/peta" className={styles.backLink} prefetch={false}>
            <span aria-hidden="true">←</span>
            <span>Peta</span>
          </Link>
          <span className={styles.brandMark}>
            <Logo size={22} />
          </span>
        </div>
        <div className={styles.topRight}>
          <ConnectionIndicator />
          <ReducedMotionToggle />
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.pageHeader} aria-labelledby="pengaturan-judul">
          <p className={styles.eyebrow}>Pengaturan</p>
          <h1 id="pengaturan-judul" className={styles.heading}>
            Pengaturan
          </h1>
          <p className={styles.subtitle}>
            Atur profil, ingatan pemilik, perkiraan energi, akun, kanal chat, pemicu bot, pembaruan, tampilan, dan
            keamanan Claudia di satu tempat.
          </p>
        </section>

        <nav className={styles.anchorNav} aria-label="Bagian pengaturan">
          {ANCHORS.map((a) => (
            <a key={a.id} href={`#${a.id}`} className={styles.anchorPill}>
              {a.label}
            </a>
          ))}
        </nav>

        {loadError && (
          <p className={styles.inlineError} role="alert">
            {loadError}
          </p>
        )}

        <div className={styles.sections}>
          {/* 1. PROFIL */}
          <Panel as="section" id="profil" className={styles.section} aria-labelledby="sec-profil">
            <SectionHeader
              id="sec-profil"
              title="Profil"
              help="Nama pemilik tampil di bintang pusat peta galaksi; zona waktu dipakai untuk semua jadwal misi."
            />
            <form onSubmit={saveProfile} className={styles.sections}>
              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label htmlFor="profil-nama" className={styles.label}>
                    Nama pemilik
                  </label>
                  <input
                    id="profil-nama"
                    className={styles.input}
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="mis. Aditya"
                    maxLength={200}
                    disabled={loading}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="profil-persona" className={styles.label}>
                    Persona bawaan untuk chat
                  </label>
                  <select
                    id="profil-persona"
                    className={styles.select}
                    value={defaultPersona}
                    onChange={(e) => setDefaultPersona(e.target.value)}
                    disabled={loading}
                  >
                    <option value="">(Persona pertama)</option>
                    {(settings?.personas ?? []).map((id) => (
                      <option key={id} value={id}>
                        {personaNameMap.get(id) ?? id}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <label htmlFor="profil-zona" className={styles.label}>
                    Zona waktu
                  </label>
                  <select
                    id="profil-zona"
                    className={styles.select}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    disabled={loading}
                  >
                    {tzOptions.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {profileErr && (
                <p className={styles.inlineError} role="alert">
                  {profileErr}
                </p>
              )}
              <div className={styles.actions}>
                <Button type="submit" variant="primary" size="sm" disabled={loading || profileBusy}>
                  {profileBusy ? "Menyimpan…" : "Simpan profil"}
                </Button>
              </div>
            </form>
          </Panel>

          {/* 2. INGATAN PEMILIK */}
          <OwnerMemorySection onFeedback={feedback} />

          {/* 3. ENERGI */}
          <Panel as="section" id="energi" className={styles.section} aria-labelledby="sec-energi">
            <SectionHeader
              id="sec-energi"
              title="Energi"
              help="Anggaran 24 jam dipakai untuk menghitung bar energi di peta. Ini adalah perkiraan dari pemakaian lokal, bukan sisa kuota resmi dari Claude."
            />
            <form onSubmit={saveEnergy} className={styles.sections}>
              <div className={styles.presetGrid} role="group" aria-label="Pilihan cepat anggaran energi">
                {ENERGY_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={styles.presetCard}
                    aria-pressed={selectedPreset === p.key}
                    onClick={() => selectEnergyPreset(p.tokens)}
                  >
                    <span className={styles.presetTitle}>{p.label}</span>
                    <span className={styles.presetValue}>{formatTokenBudget(p.tokens)}</span>
                    <span className={styles.presetDesc}>{p.description}</span>
                  </button>
                ))}
              </div>

              <div className={styles.sliderWrap}>
                <div className={styles.sliderHead}>
                  <label htmlFor="energi-slider" className={styles.label}>
                    Geser anggaran 24 jam
                  </label>
                  <span className={styles.sliderValue}>{formatTokenBudget(energyBudget)}</span>
                </div>
                <input
                  id="energi-slider"
                  type="range"
                  className={styles.slider}
                  min={ENERGY_MIN}
                  max={ENERGY_MAX}
                  step={ENERGY_STEP}
                  value={Math.min(ENERGY_MAX, Math.max(ENERGY_MIN, energyBudget))}
                  onChange={(e) => selectEnergyPreset(Number(e.target.value))}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="energi-kustom" className={styles.label}>
                  Anggaran kustom (token / 24 jam)
                </label>
                <input
                  id="energi-kustom"
                  type="number"
                  min={100_000}
                  max={100_000_000}
                  step={50_000}
                  className={`${styles.input} ${styles.monoInput}`}
                  value={energyCustom}
                  onChange={(e) => {
                    setEnergyCustom(e.target.value);
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= ENERGY_MIN && n <= ENERGY_MAX) setEnergyBudget(n);
                  }}
                />
                <p className={styles.helpText}>
                  Saat kuota Claude benar-benar habis, bar energi otomatis turun ke batas kritis dan menampilkan
                  perkiraan waktu pulih.
                </p>
              </div>

              {energyErr && (
                <p className={styles.inlineError} role="alert">
                  {energyErr}
                </p>
              )}
              <div className={styles.actions}>
                <Button type="submit" variant="primary" size="sm" disabled={loading || energyBusy}>
                  {energyBusy ? "Menyimpan…" : "Simpan anggaran energi"}
                </Button>
              </div>
            </form>
          </Panel>

          {/* 3. AKUN CLAUDE */}
          <AccountsSection onFeedback={feedback} />
          <PrereqsSection />
          <SpeechSection />

          {/* 4. KANAL CHAT */}
          <Panel as="section" id="kanal" className={styles.section} aria-labelledby="sec-kanal">
            <SectionHeader
              id="sec-kanal"
              title="Kanal chat"
              help="Hubungkan Telegram atau WhatsApp agar kamu bisa memberi perintah dan menyetujui keputusan langsung dari HP."
            />

            {/* Telegram */}
            <div className={styles.subCard}>
              <div className={styles.subCardHead}>
                <h3 className={styles.subTitle}>Telegram</h3>
                <StatusPill tone={settings?.telegramTokenSet ? "ok" : "muted"}>
                  Token: {settings?.telegramTokenSet ? "Tersimpan" : "Belum diisi"}
                </StatusPill>
              </div>

              <div className={styles.switchGroup}>
                <SwitchRow
                  label="Aktifkan Telegram"
                  description="Nyalakan bot Telegram untuk chat dan notifikasi keputusan."
                  checked={tgEnabled}
                  disabled={loading || tgBusy}
                  onChange={(next) => void toggleTelegram(next)}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="tg-token" className={styles.label}>
                  <span>Token bot Telegram</span>
                  {settings?.telegramTokenSet && <StatusPill tone="ok">tersimpan</StatusPill>}
                </label>
                <input
                  id="tg-token"
                  type="password"
                  autoComplete="new-password"
                  className={`${styles.input} ${styles.monoInput}`}
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                  placeholder={
                    settings?.telegramTokenSet ? "Tersimpan — isi hanya untuk mengganti" : "123456:ABC-DEF…"
                  }
                />
                <p className={styles.helpText}>
                  Buat bot lewat @BotFather lalu tempel tokennya. Token disimpan di brankas rahasia dan tidak pernah
                  ditampilkan kembali.
                </p>
                {tgToken.trim().length > 0 && (
                  <div className={styles.actions}>
                    <Button variant="primary" size="sm" disabled={tgBusy} onClick={() => void saveTelegramToken()}>
                      {tgBusy ? "Menyimpan…" : "Simpan token Telegram"}
                    </Button>
                  </div>
                )}
              </div>

              <form onSubmit={saveTelegramAllowlist} className={styles.field}>
                <label htmlFor="tg-allowlist" className={styles.label}>
                  Chat ID yang diizinkan
                </label>
                <input
                  id="tg-allowlist"
                  className={`${styles.input} ${styles.monoInput}`}
                  value={tgAllowlist}
                  onChange={(e) => setTgAllowlist(e.target.value)}
                  placeholder="mis. 123456789"
                />
                <p className={styles.helpText}>
                  Pisahkan beberapa ID dengan koma. Kirim <code className={styles.codeInline}>/start</code> ke botmu
                  untuk melihat Chat ID.
                </p>
                <div className={styles.actions}>
                  <Button type="submit" variant="ghost" size="sm" disabled={loading || tgBusy}>
                    Simpan daftar izin Telegram
                  </Button>
                </div>
              </form>

              {tgErr && (
                <p className={styles.inlineError} role="alert">
                  {tgErr}
                </p>
              )}
            </div>

            {/* WhatsApp */}
            <div className={styles.subCard}>
              <div className={styles.subCardHead}>
                <h3 className={styles.subTitle}>WhatsApp</h3>
                <StatusPill tone={waEnabled ? "ok" : "muted"}>{waEnabled ? "Aktif" : "Nonaktif"}</StatusPill>
              </div>

              <div className={styles.switchGroup}>
                <SwitchRow
                  label="Aktifkan WhatsApp"
                  description="Memakai WhatsApp Web (tidak resmi), jadi ada risiko nomor diblokir. Pakai nomor khusus."
                  checked={waEnabled}
                  disabled={loading || waBusy}
                  onChange={(next) => void toggleWhatsapp(next)}
                />
              </div>

              <WhatsAppConnect
                enabled={waEnabled}
                allowlistEmpty={!settings?.channels.whatsapp.allowlist.length}
                onChanged={loadSettings}
              />

              <form onSubmit={saveWhatsappAllowlist} className={styles.field}>
                <label htmlFor="wa-allowlist" className={styles.label}>
                  Nomor yang diizinkan
                </label>
                <input
                  id="wa-allowlist"
                  className={`${styles.input} ${styles.monoInput}`}
                  value={waAllowlist}
                  onChange={(e) => setWaAllowlist(e.target.value)}
                  placeholder="mis. 6281234567890"
                />
                <p className={styles.helpText}>
                  Format nomor Indonesia otomatis dinormalisasi (awalan 0 menjadi 62).
                </p>
                <div className={styles.actions}>
                  <Button type="submit" variant="ghost" size="sm" disabled={loading || waBusy}>
                    Simpan daftar izin WhatsApp
                  </Button>
                </div>
              </form>

              {waErr && (
                <p className={styles.inlineError} role="alert">
                  {waErr}
                </p>
              )}
            </div>

            <HarianCard value={settings?.daily} disabled={loading} onSaved={loadSettings} onFeedback={(t) => feedback(t)} />
          </Panel>

          {/* 5. BOT & PEMICU */}
          <HooksSection onFeedback={feedback} />
          <InboxSection />
          <TeamSection />

          {/* 6. PEMBARUAN */}
          <UpdateSection onFeedback={feedback} />

          {/* 7. IMPOR PERSONA */}
          <Panel as="section" id="impor" className={styles.section} aria-labelledby="sec-impor">
            <SectionHeader
              id="sec-impor"
              title="Impor persona"
              help="Punya asisten lama di Hermes, OpenClaw, atau daftar agent Claude Code? Bawa gaya kerja dan jadwalnya ke Claudia."
              badge={
                !importUnavailable && importSources !== null ? (
                  <StatusPill tone={detectedSources.length > 0 ? "teal" : "muted"}>
                    {detectedSources.length} sumber terdeteksi
                  </StatusPill>
                ) : undefined
              }
            />
            <p className={styles.helpText}>
              {importUnavailable
                ? "Pemeriksaan sumber otomatis belum tersedia, namun kamu tetap bisa membuka alur impor."
                : detectedSources.length > 0
                  ? `Terdeteksi di Mac ini: ${detectedSources.map((s) => s.displayName).join(", ")}. Semua rahasia otomatis disaring sebelum masuk ke persona.`
                  : "Belum ada sumber asisten lain yang terdeteksi di folder utama Mac ini."}
            </p>
            <div className={styles.actions}>
              <Link href="/mesin/impor" className={styles.linkButton} prefetch={false}>
                Buka alur impor persona →
              </Link>
            </div>
          </Panel>

          {/* 8. TAMPILAN */}
          <Panel as="section" id="tampilan" className={styles.section} aria-labelledby="sec-tampilan">
            <SectionHeader
              id="sec-tampilan"
              title="Tampilan"
              help="Preferensi ini tersimpan langsung di peramban yang sedang kamu pakai."
            />
            <div className={styles.switchGroup}>
              <SwitchRow
                label="Kurangi gerakan"
                description="Hentikan animasi orbit, parallax bintang, dan transisi panjang di seluruh layar Rasi."
                checked={prefs.reducedMotion}
                onChange={(next) => {
                  setPref("reducedMotion", next);
                  feedback(next ? "Mode kurangi gerakan aktif." : "Animasi standar aktif.", "info");
                }}
              />
              <SwitchRow
                label="Suara"
                description="Dengung latar halus dan nada lembut saat transmisi atau keputusan masuk (mati bawaan)."
                checked={prefs.sound}
                onChange={(next) => {
                  setPref("sound", next);
                  feedback(next ? "Suara dinyalakan." : "Suara dimatikan.", "info");
                }}
              />
              <div className={styles.field}>
                <label htmlFor="volume-suara" className={styles.label}>
                  Volume suara · {Math.round(prefs.volume * 100)}%
                </label>
                <input id="volume-suara" type="range" min={0} max={100} step={1}
                  value={Math.round(prefs.volume * 100)} disabled={!prefs.sound}
                  aria-valuetext={`${Math.round(prefs.volume * 100)} persen`}
                  onChange={(e) => setPref("volume", Number(e.target.value) / 100)} />
              </div>
              <SwitchRow
                label="Tampilan daftar bawaan"
                description="Buka peta galaksi langsung dalam tampilan daftar terstruktur (ramah pembaca layar)."
                checked={prefs.listView}
                onChange={(next) => {
                  setPref("listView", next);
                  feedback(next ? "Tampilan daftar bawaan aktif." : "Peta galaksi 3D menjadi bawaan.", "info");
                }}
              />
            </div>
          </Panel>

          <RemoteSection />

          {/* 9. KEAMANAN */}
          <Panel as="section" id="keamanan" className={styles.section} aria-labelledby="sec-keamanan">
            <SectionHeader
              id="sec-keamanan"
              title="Keamanan"
              help="Ganti PIN masuk, jeda seluruh otomasi, lihat apa yang tetap di Mac dan apa yang dikirim ke AI, atau buat cadangan terkunci."
              badge={
                settings ? (
                  <StatusPill tone={settings.secretStore === "keychain" ? "ok" : "muted"}>
                    {settings.secretStore === "keychain" ? "macOS Keychain" : "File lokal (dev)"}
                  </StatusPill>
                ) : undefined
              }
            />

            <form onSubmit={submitChangePin} className={styles.subCard}>
              <h3 className={styles.subTitle}>Ganti PIN</h3>
              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label htmlFor="pin-lama" className={styles.label}>
                    PIN lama
                  </label>
                  <input
                    id="pin-lama"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    className={styles.input}
                    value={oldPin}
                    onChange={(e) => setOldPin(e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="pin-baru" className={styles.label}>
                    PIN baru (4–12 digit)
                  </label>
                  <input
                    id="pin-baru"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    className={styles.input}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                  />
                </div>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <label htmlFor="pin-konfirmasi" className={styles.label}>
                    Ulangi PIN baru
                  </label>
                  <input
                    id="pin-konfirmasi"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    className={styles.input}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value)}
                  />
                </div>
              </div>
              {pinErr && (
                <p className={styles.inlineError} role="alert">
                  {pinErr}
                </p>
              )}
              <div className={styles.actions}>
                <Button type="submit" variant="primary" size="sm" disabled={pinBusy}>
                  {pinBusy ? "Mengganti…" : "Ganti PIN"}
                </Button>
              </div>
            </form>

            <div className={styles.subCard}>
              <div className={styles.subCardHead}>
                <h3 className={styles.subTitle}>Kendali semua otomasi</h3>
                <StatusPill tone={galaxy?.paused ? "warn" : "ok"}>
                  {galaxy?.paused ? "Dijeda" : "Berjalan"}
                </StatusPill>
              </div>
              <p className={styles.helpText}>
                {galaxy?.paused
                  ? `Semua misi terjadwal dan pemicu sedang dijeda (${galaxy.paused}).`
                  : "Semua misi terjadwal dan pemicu berjalan normal. Jeda sementara jika kamu ingin menghentikan seluruh pekerjaan otomatis."}
              </p>
              {securityErr && (
                <p className={styles.inlineError} role="alert">
                  {securityErr}
                </p>
              )}
              <div className={styles.actions}>
                <Button
                  variant={galaxy?.paused ? "primary" : "ghost"}
                  size="sm"
                  disabled={workerBusy}
                  onClick={() => void toggleWorkerPause()}
                >
                  {workerBusy
                    ? "Memproses…"
                    : galaxy?.paused
                      ? "Lanjutkan semua otomasi"
                      : "Jeda semua otomasi"}
                </Button>
              </div>
            </div>

            <PrivacySection />

            <div className={styles.actions}>
              <Link href="/mesin/setup" className={styles.linkButton} prefetch={false}>
                Pemeriksaan sistem
              </Link>
              <Link href="/mesin" className={styles.linkButton} prefetch={false}>
                Ruang mesin
              </Link>
            </div>
          </Panel>
        </div>
      </main>
    </div>
  );
}
