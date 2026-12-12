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
    <nav className="nav">
      <div className="brand">
        <LogoMark size={24} tile title="" /> Claudia
      </div>
      {ITEMS.map(([href, label]) => {
        const active = href === "/mesin" ? path === "/mesin" : path.startsWith(href);
        return (
          <Link key={href} href={href} className={active ? "active" : ""}>
            {label}
            {href === "/mesin/approval" && pending > 0 && <span className="count">{pending}</span>}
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
        className="muted"
      >
        Keluar
      </a>
    </nav>
  );
}
