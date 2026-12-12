/** @type {import('next').NextConfig} */
const nextConfig = {
  // Audit produksi dan harness pengembangan dapat berjalan bersamaan tanpa menimpa hasil build.
  distDir: process.env.CLAUDIA_WEB_DIST || ".next",
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // Unggahan knowledge dikirim sebagai base64 lewat proxy.
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};
export default nextConfig;
