// Runner diunduh oleh npx; aplikasi tidak memerlukan dependensi pengujian tambahan.
export default {
  testDir: "./e2e",
  testMatch: "**/*.spec.mjs",
  workers: 1,
  timeout: 60_000,
  use: { baseURL: process.env.CLAUDIA_WEB_URL || "http://127.0.0.1:3737", channel: "chrome", headless: true },
};
