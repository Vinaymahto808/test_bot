import type { NextConfig } from "next";

const securityHeaders = [
  // Only this site may frame the app (clickjacking protection). No connect-src
  // here on purpose: Simli media/signaling hosts vary (Gemini is wss://generativelanguage.googleapis.com).
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=()" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // deploy copy (2026-12-23): kb/ (page knowledge, dealers) and site/ (the page script) are read at run time
  outputFileTracingIncludes: { "/api/**": ["./kb/**", "./site/**", "./public/bubble.js"] },
  // Galaxy Toyota test (2026-12-20): the app lives under /lina behind gate_lina.mjs (port 4081), which shows the
  // dealer site mirror from test bot 4063 with Lina's bubble. /lina keeps our /_next apart from the site's own.
  basePath: "/lina",
  devIndicators: false,
  allowedDevOrigins: ["*.trycloudflare.com", "localhost", "127.0.0.1"],
  poweredByHeader: false,
  // the bare port (http://127.0.0.1:4084/) opened the app outside its basePath: a 404. Send it to /lina.
  async redirects() {
    // deploy copy (2026-12-23): the demo Hyryder page is served by this app at /lina/api/site/page (was
    // gate_neha_live.mjs), so the page and the card share one origin, as on the real site
    return [
      { source: "/", destination: "/lina/api/site/page", basePath: false, permanent: false },
      { source: "/offer/uchyryder/newoffer.php", destination: "/lina/api/site/page", basePath: false, permanent: false },
    ];
  },
  async headers() {
    // owner 2026-12-22 "remove cache": the browser keeps no old copy of Neha's files (clips, lips, background); every
    // visit asks the server, so a change shows at once (unchanged files answer 304 quickly). Was: max-age=86400
    const media = [{ key: "Cache-Control", value: "no-cache, must-revalidate" }];
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/neha/:path*", headers: media },
      { source: "/gt_bg.jpg", headers: media },
    ];
  },
};

export default nextConfig;
