import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

it("Clock usang berasal dari fiber; scene Claudia tidak membuat Clock sendiri", () => {
  const require = createRequire(import.meta.url);
  const dist = path.dirname(require.resolve("@react-three/fiber"));
  const fiber = fs.readdirSync(dist).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(dist, f), "utf8")).join("\n");
  expect(fiber).toMatch(/new THREE(?:__namespace)?\.Clock\(/);
  const scene = path.resolve(__dirname, "../game/scene");
  for (const file of fs.readdirSync(scene).filter((f) => /\.tsx?$/.test(f))) {
    expect(fs.readFileSync(path.join(scene, file), "utf8"), file).not.toMatch(/new\s+(?:THREE\.)?Clock\(/);
  }
});
