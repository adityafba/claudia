import { defineConfig } from "vitest/config";
export default defineConfig({ test: { setupFiles: ["../../packages/core/test/setup.ts"], include: ["test/**/*.test.ts"], maxWorkers: 1, testTimeout: 30_000, hookTimeout: 120_000 } });
