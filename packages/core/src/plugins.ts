/**
 * Plugin Claude Code yang dipasang Claudia. Satu tempat untuk nama marketplace dan id,
 * dipakai oleh installer, doctor, dan generator persona (settings.json).
 */
export interface PluginDef {
  key: "claude-mem" | "superpowers" | "caveman";
  /** argumen `claude plugin marketplace add` (kosong = marketplace resmi sudah ada) */
  marketplace?: string;
  /** id lengkap untuk `claude plugin install` dan enabledPlugins */
  installId: string;
  description: string;
}

export const PLUGINS: PluginDef[] = [
  {
    key: "claude-mem",
    marketplace: "thedotmack/claude-mem",
    installId: "claude-mem@thedotmack",
    description: "Ingatan lintas sesi (hooks + SQLite lokal)",
  },
  {
    key: "superpowers",
    installId: "superpowers@claude-plugins-official",
    description: "Alur kerja disiplin: brainstorm → rencana → eksekusi",
  },
  {
    key: "caveman",
    marketplace: "JuliusBrussee/caveman",
    installId: "caveman@caveman",
    description: "Hemat token output (gaya bicara ringkas)",
  },
];

/** enabledPlugins untuk .claude/settings.json persona. */
export function enabledPluginsFor(p: { "claude-mem": string; superpowers: string; caveman: string }): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const def of PLUGINS) out[def.installId] = p[def.key] !== "off";
  return out;
}
