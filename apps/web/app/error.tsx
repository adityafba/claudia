"use client";
import { Footer } from "@/game/ui/Footer";
import { Logo } from "@/game/ui/Logo";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="center">
      <div className="card login">
        <div className="loginBrand">
          <Logo size={36} />
        </div>
        <h1>Ada yang tidak beres</h1>
        <p className="muted">Layar ini gagal dimuat. Coba lagi; bila terulang, periksa Pemeriksaan sistem di Ruang mesin.</p>
        <button type="button" className="btn primary" onClick={reset}>
          Coba lagi
        </button>
      </div>
      <Footer />
    </div>
  );
}
