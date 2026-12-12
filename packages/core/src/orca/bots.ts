import fs from "node:fs";
import path from "node:path";
import type { PersonaSpec } from "../persona/schema.js";
import { personaDir } from "../persona/store.js";
import { redactSecrets } from "../importers/redact.js";

/** Paket proposal teknis saja: tidak ada create/set, tautan rekaan, atau rahasia webhook. */
export function orcaBotProposal(persona: PersonaSpec) {
  const soulPath = path.join(personaDir(persona.id), "SOUL.md");
  const source = fs.existsSync(soulPath) ? fs.readFileSync(soulPath, "utf8") : persona.summary;
  const purpose = redactSecrets(source.split(/\r?\n/).find((line) => line.trim())?.replace(/^#+\s*/, "").trim() || `Membantu pekerjaan ${persona.name}.`);
  const hooks = persona.jobs.filter((job) => job.trigger === "event").map((job) => `/hooks/${persona.id}/${job.id}`);
  return {
    name: redactSecrets(persona.name), purpose,
    watches: "Kejadian yang sudah disambungkan dan jadwal persona.",
    does: "Membaca, menganalisis, dan menyiapkan draf untuk persona Claudia.",
    reports: "Hasil dan kebutuhan persetujuan dikembalikan ke Claudia.",
    agent: "codex", model: null,
    requiredConnectors: persona.systems.filter((s) => /gmail|google|slack|github|composio/i.test(s)).map(redactSecrets),
    hooks, creationSupported: false,
    limitation: "Versi mesin ini belum menyediakan pembuatan bot tanpa kartu persetujuan di aplikasi mesin. Claudia memakai persona, jadwal, dan pemicu native untuk kru selalu siaga.",
    soul: [purpose, "", "Bertugas untuk persona Claudia. Mulai dari membaca dan melaporkan saja.",
      "Jangan kirim email, pesan Slack, komentar, publikasi, transaksi, atau perubahan sistem luar tanpa approval Claudia.",
      "Untuk konteks persona atau persetujuan, panggil webhook Claudia bertanda tangan HMAC-SHA256 X-Hub-Signature-256 (Fase F).",
      "Rahasia tanda tangan dikelola di Keychain dan dipasang pemilik melalui alur sambungan resmi; jangan tulis di SOUL, log, atau pesan.",
      hooks.length ? `Path webhook: ${hooks.join(", ")}. Gunakan payload kejadian minimal dan ID delivery unik.` : "Pemicu kejadian belum disiapkan; jangan mengarang URL atau rahasia.",
      "Mengirim webhook hanya mengantrekan misi, bukan bukti approval. Tunggu keputusan Claudia; jangan mengeksekusi aksi tulis sendiri.",
    ].join("\n"),
  };
}
