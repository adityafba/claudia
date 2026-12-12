"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApi } from "@/lib/client";

const ITEMS: [string, string][] = [
  ["/", "Beranda"],
  ["/interview", "Interview"],
  ["/persona", "Persona"],
  ["/knowledge", "Knowledge"],
  ["/akses", "Login & Akses"],
  ["/otomasi", "Otomasi"],
  ["/approval", "Approval"],
  ["/aktivitas", "Aktivitas"],
  ["/addon", "Add-on"],
  ["/pengaturan", "Pengaturan"],
  ["/setup", "Setup & Doctor"],
];

export default function Nav() {
  const path = usePathname();
  const { data } = useApi<{ id: number }[]>("/approvals?status=pending", 15_000);
  const pending = data?.length ?? 0;
  return (
    <nav className="nav">
      <div className="brand">
        <span>●</span> Claudia
      </div>
      {ITEMS.map(([href, label]) => {
        const active = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link key={href} href={href} className={active ? "active" : ""}>
            {label}
            {href === "/approval" && pending > 0 && <span className="count">{pending}</span>}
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
