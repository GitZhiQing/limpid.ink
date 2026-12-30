import type { NextConfig } from "next";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

// fonts.css keeps its name; pages ask for it with this content version so it can be cached for good.
const fontsVersion = createHash("sha256").update(readFileSync(path.resolve("public/fonts/fonts.css"))).digest("hex").slice(0, 12);
const forever = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];

const nextConfig: NextConfig = {
  // The preview is used for visual review; the dev badge would sit on top of the masthead.
  devIndicators: false,
  // Test and local-preview builds each live in their own directory under node_modules/.cache
  // (scripts/build-cache.ts chooses it through LIMPID_DIST_DIR), so they never rewrite a running
  // development server's cache or each other.
  distDir: process.env.LIMPID_DIST_DIR ?? (process.env.LIMPID_LOCAL_DEVELOPMENT === "1" ? ".next-local" : ".next"),
  // Those builds add their own type paths to a tsconfig next to them instead of the project's.
  typescript: process.env.LIMPID_TSCONFIG ? { tsconfigPath: process.env.LIMPID_TSCONFIG } : undefined,
  serverExternalPackages: ["better-sqlite3", "drizzle-orm", "sharp"],
  output: process.env.LIMPID_DOCKER === "1" ? "standalone" : undefined,
  // The city database lives in the runtime data directory, not the application bundle.
  outputFileTracingExcludes: { "/*": ["./data/dbip-city-lite.mmdb"], "next-server": ["./data/dbip-city-lite.mmdb"] },
  poweredByHeader: false,
  env: { LIMPID_FONTS_VERSION: fontsVersion },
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
      // Font slices are named by their content hash and never change. Without this every page load
      // asks the server again for each one, a round trip apiece.
      { source: "/fonts/:file([a-z]+-[0-9a-f]{20}\\.woff2)", headers: forever },
      { source: "/fonts/fonts.css", has: [{ type: "query", key: "v", value: fontsVersion }], headers: forever },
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
