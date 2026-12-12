import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["game/**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
  },
});
