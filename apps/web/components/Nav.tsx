"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApi } from "@/lib/client";
import { LogoMark } from "@/game/ui/Logo";

const ITEMS: [string, string][] = [
  ["/mesin", "Beranda"],
  ["/mesin/interview", "Interview"],
  ["/mesin/persona", "Persona"],
  ["/mesin/impor", "Impor persona"],
  ["/mesin/knowledge", "Knowledge"],
  ["/mesin/ingatan", "Ingatan"],
  ["/mesin/akses", "Login & Akses"],
  ["/mesin/otomasi", "Otomasi"],
  ["/mesin/pemicu", "Pemicu"],
  ["/mesin/approval", "Approval"],
  ["/mesin/aktivitas", "Aktivitas"],
  ["/mesin/addon", "Add-on"],
  ["/mesin/pengaturan", "Pengaturan"],
  ["/mesin/setup", "Setup & Doctor"],
];

export default function Nav() {
  const path = usePathname();
  const { data } = useApi<{ id: number }[]>("/approvals?status=pending", 15_000);
  const pending = data?.length ?? 0;
  return (
    <nav className="nav" aria-label="Navigasi Ruang mesin">
      <div className="brand">
        <LogoMark size={28} tile title="" />
        <span className="brandMeta">
          <span>Claudia</span>
          <span className="brandSub">Ruang mesin</span>
        </span>
      </div>
      <div className="navLinks">
        {ITEMS.map(([href, label]) => {
          const active = href === "/mesin" ? path === "/mesin" : path.startsWith(href);
          return (
            <Link key={href} href={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
              <span>{label}</span>
              {href === "/mesin/approval" && pending > 0 && (
                <span className="count" aria-label={`${pending} menunggu keputusan`}>
                  {pending}
                </span>
              )}
            </Link>
          );
        })}
        <a
          href="#"
          onClick={async (e) => {
            e.preventDefault();
            await fetch("/api/auth/logout", { method: "POST" });
            window.location.href = "/login";
          }}
          className="navExit"
        >
          Keluar
        </a>
      </div>
    </nav>
  );
}
