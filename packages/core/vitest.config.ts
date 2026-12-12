import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
    pool: "forks",
    // Several worktrees run gates concurrently; bound forks so git/installer fixtures keep their real timeouts.
    maxWorkers: 2,
    poolOptions: { forks: { singleFork: false } },
    testTimeout: 30_000,
    // Persiapan tes menulis persona lewat git; di mesin yang sibuk bisa lebih dari 10 detik bawaan.
    hookTimeout: 60_000,
  },
});
