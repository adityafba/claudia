import Link from "next/link";
import { Footer } from "@/game/ui/Footer";
import { Logo } from "@/game/ui/Logo";

export default function NotFound() {
  return (
    <div className="center">
      <div className="card login">
        <div className="loginBrand">
          <Logo size={36} />
        </div>
        <h1>Halaman tidak ditemukan</h1>
        <p className="muted">Alamat ini tidak ada di Claudia. Mungkin salah ketik atau sudah dipindahkan.</p>
        <Link href="/peta" className="btn primary">
          Kembali ke peta
        </Link>
      </div>
      <Footer />
    </div>
  );
}
