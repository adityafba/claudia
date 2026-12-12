import Link from "next/link";

/** Kru persisten Claudia memakai jadwal/pemicu native; tidak bergantung pada bot mesin. */
export function AlwaysReadyCrew({ scheduled, events }: { scheduled: number; events: number }) {
  return <section aria-labelledby="kru-siaga-title">
    <h3 id="kru-siaga-title">Kru selalu siaga</h3>
    <p>Persona ini dapat bekerja saat jadwal tiba atau ada kejadian masuk, lalu melaporkan hasil kepadamu.</p>
    <p>{scheduled} misi terjadwal · {events} pemicu kejadian</p>
    <p>Pesan dan perubahan di layanan luar tetap menunggu persetujuanmu.</p>
    <Link href="/pengaturan#pemicu">Atur pemicu kejadian</Link>
    <p><Link href="/pengaturan#tim-bantuan">Atur tim bantuan AI</Link> untuk riset, draf, dan pemeriksaan tambahan.</p>
  </section>;
}
