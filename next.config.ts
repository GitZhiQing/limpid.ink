import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // End-to-end builds must not rename or rewrite a running development server's cache.
  distDir: process.env.LIMPID_E2E === "1" ? ".next-e2e" : process.env.LIMPID_LOCAL_DEVELOPMENT === "1" ? ".next-local" : ".next",
  serverExternalPackages: ["better-sqlite3", "drizzle-orm", "sharp"],
  output: process.env.LIMPID_DOCKER === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" }
        ]
      },
      {
        source: "/admin/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }]
      },
      {
        source: "/api/admin/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }]
      },
      {
        source: "/api/auth/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }]
      }
    ];
  }
};

export default nextConfig;
