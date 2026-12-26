import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  outputFileTracingExcludes: { "/*": ["./.journal-local/**/*", "./.env*"] },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path((?:api|login|join|reset)(?:/.*)?)",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/:page(library|calendar|dashboard|settings|guest)",
        headers: [{ key: "X-Journal-Shell", value: "public-v1" }],
      },
      {
        source: "/guest/:page(calendar|dashboard|settings)",
        headers: [{ key: "X-Journal-Shell", value: "public-v1" }],
      },
      {
        source: "/version.json",
        headers: [{ key: "Cache-Control", value: "no-store, must-revalidate" }],
      },
      {
        source: "/downloads/bangumi-journal-android.apk",
        headers: [
          { key: "Content-Type", value: "application/vnd.android.package-archive" },
          { key: "Content-Disposition", value: 'attachment; filename="bangumi-journal-android.apk"' },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self'; connect-src 'self' https://lain.bgm.tv https://bgm.tv",
          },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};
export default config;
