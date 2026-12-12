import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { appRoot } from "../paths.js";
import { PersonaSpecSchema } from "../persona/schema.js";

export const StageSchema = z.object({
  n: z.number().int().min(1).max(9),
  title: z.string(),
  goal: z.string(),
  questions: z.array(z.string()).min(1),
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
});

export type RolePack = z.infer<typeof RolePackSchema>;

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
