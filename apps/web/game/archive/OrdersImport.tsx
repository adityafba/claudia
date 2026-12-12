"use client";
import { useRef, useState } from "react";
import { api, fileToBase64, useApi } from "@/lib/client";
import { Button, Panel } from "../ui";
import styles from "../inbox/inbox.module.css";
export function OrdersImport({ persona }: { persona: string }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [marketplace, setMarketplace] = useState("shopee");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { data, reload } = useApi<{ summary: { label: string; orders: number; qty: number; gross: number }[] }>(
    `/orders/${persona}`,
  );
  async function upload(file: File) {
    setError("");
    setMessage("");
    if (file.size > 10 * 1024 * 1024) {
      setError("Berkas pesanan maksimal 10 MB.");
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ imported: number }>("POST", `/orders/${persona}/import`, {
        name: file.name,
        base64: await fileToBase64(file),
        marketplace,
      });
      setMessage(`${result.imported} baris pesanan tersimpan. Impor ulang memperbarui pesanan yang sama.`);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel as="section" className={styles.detail} aria-labelledby="orders-import-title">
      <h2 id="orders-import-title">Impor pesanan</h2>
      <p className={styles.help}>
        Unggah ekspor rincian pesanan CSV atau Excel dari toko. Claudia menyimpan tanggal, nomor pesanan, produk,
        jumlah, harga satuan, dan status. Kolom pelanggan tidak diimpor. Data ini bisa dipakai misi “rekap omzet”.
      </p>
      <label className={styles.field}>
        Asal toko
        <select
          className={styles.input}
          value={marketplace}
          onChange={(e) => setMarketplace(e.target.value)}
          disabled={busy}
        >
          <option value="shopee">Shopee</option>
          <option value="tokopedia">Tokopedia</option>
          <option value="tiktok">TikTok Shop</option>
          <option value="lazada">Lazada</option>
        </select>
      </label>
      <div className={styles.field}>
        <label htmlFor="order-file">Berkas pesanan (maksimal 10 MB)</label>
        <input
          ref={fileInput}
          id="order-file"
          type="file"
          accept=".csv,.xlsx"
          hidden
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.currentTarget.value = "";
          }}
        />
        <Button variant="ghost" disabled={busy} onClick={() => fileInput.current?.click()}>
          Pilih berkas pesanan
        </Button>
      </div>
      <p className={styles.help}>
        Mengimpor mengaktifkan alat baca pesanan untuk persona ini. Harga harus harga satuan; rekap menampilkan omzet
        bruto semua status, termasuk batal/retur, sebelum biaya toko. Pilih rekap menurut status dalam misi bila perlu.
      </p>
      {busy ? <p role="status">Membaca pesanan…</p> : null}
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {data?.summary.length ? (
        <table className={styles.table}>
          <caption>Rekap pesanan per hari</caption>
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Pesanan</th>
              <th>Omzet bruto</th>
            </tr>
          </thead>
          <tbody>
            {data.summary.slice(-7).map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td>{r.orders}</td>
                <td>
                  {new Intl.NumberFormat("id-ID", {
                    style: "currency",
                    currency: "IDR",
                    maximumFractionDigits: 0,
                  }).format(r.gross)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <Button variant="ghost" onClick={() => void reload()}>
        Perbarui rekap
      </Button>
    </Panel>
  );
}
