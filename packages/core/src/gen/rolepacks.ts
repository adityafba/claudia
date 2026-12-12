import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { appRoot } from "../paths.js";
import { PersonaSpecSchema } from "../persona/schema.js";

/** Satu butir informasi yang harus digali pewawancara dalam sebuah babak. */
export const SlotSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_]{0,40}$/, "id slot: huruf kecil, angka, garis bawah"),
  question_hint: z.string().min(3),
  required: z.boolean().default(false),
});

export const StageSchema = z.object({
  n: z.number().int().min(1).max(9),
  title: z.string(),
  goal: z.string(),
  questions: z.array(z.string()).min(1),
  slots: z.array(SlotSchema).default([]),
});

/** Templat "peran Claudia" yang boleh diusulkan pewawancara setelah babak pertama. */
export const RoleTemplateSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  title: z.string().min(2),
  summary: z.string().min(5),
  missions: z.array(z.string().min(3)).min(1).max(6),
  approvals: z.array(z.string()).default([]),
});

export const RolePackSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  stages: z.array(StageSchema).min(1),
  /** nilai bawaan persona (sebagian); digabung dengan hasil interview */
  defaults: PersonaSpecSchema.partial().omit({ id: true, name: true }).default({}),
  /** gagasan otomasi yang boleh diusulkan bila relevan */
  automation_ideas: z.array(z.string()).default([]),
  /** hal yang jujur belum bisa dikerjakan Claudia untuk profesi ini (disebut di wawancara, bukan dijanjikan) */
  limitations: z.array(z.string()).default([]),
  /** contoh peran Claudia yang cocok untuk profesi ini (bahan usulan peran) */
  roles: z.array(RoleTemplateSchema).default([]),
  /** berkas contoh (di folder pack `contoh/`) untuk uji pertama tanpa berkas pemilik */
  samples: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
        file: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}\.(csv|xlsx)$/, "berkas contoh: nama .csv/.xlsx di folder contoh/"),
        label: z.string().min(3),
        description: z.string().min(3),
      }),
    )
    .default([]),
}).superRefine((p, ctx) => {
  const seen = new Set<string>();
  for (const s of p.stages)
    for (const sl of s.slots) {
      if (seen.has(sl.id)) ctx.addIssue({ code: "custom", message: `slot "${sl.id}" dipakai lebih dari sekali` });
      seen.add(sl.id);
    }
});

export type RolePack = z.infer<typeof RolePackSchema>;
export type Slot = z.infer<typeof SlotSchema>;
export type RoleTemplate = z.infer<typeof RoleTemplateSchema>;

export function rolePacksDir(): string {
  return path.join(appRoot(), "role-packs");
}

export function listRolePacks(): RolePack[] {
  const dir = rolePacksDir();
  if (!fs.existsSync(dir)) return [];
  const out: RolePack[] = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith("_")) continue;
    const file = path.join(dir, d.name, "pack.yaml");
    if (!fs.existsSync(file)) continue;
    out.push(RolePackSchema.parse(YAML.parse(fs.readFileSync(file, "utf8"))));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function getRolePack(id: string): RolePack {
  const p = listRolePacks().find((x) => x.id === id);
  if (!p) throw new Error(`Role pack "${id}" tidak ditemukan.`);
  return p;
}

export function templatePath(name: string): string {
  return path.join(rolePacksDir(), "_templates", name);
}
