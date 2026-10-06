import type { NextConfig } from "next";

const BACKEND_URL = process.env.BACKEND_URL || "http://127.0.0.1:8000";
const isDev = process.env.NODE_ENV !== "production";

// Content-Security-Policy: only our own scripts/API; images may come from https (company logos, QR codes).
// Darpann Meet media server (LiveKit Cloud by default; set NEXT_PUBLIC_LIVEKIT_HOST for a self-hosted one)
const LIVEKIT_HOSTS = ["wss://*.livekit.cloud", "https://*.livekit.cloud",
  ...(process.env.NEXT_PUBLIC_LIVEKIT_HOST ? [`wss://${process.env.NEXT_PUBLIC_LIVEKIT_HOST}`, `https://${process.env.NEXT_PUBLIC_LIVEKIT_HOST}`] : [])];

const csp = (frameAncestors: string, video = false) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // Firebase Cloud Messaging token registration
  `connect-src 'self' https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com https://firebase.googleapis.com${video ? ` ${LIVEKIT_HOSTS.join(" ")}` : ""}${isDev ? " ws: wss:" : ""}`,
  ...(video ? ["media-src 'self' blob: mediastream:"] : []),
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${frameAncestors}`,
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const common = (video = false) => [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // only the video call pages may use the camera, microphone and screen sharing
  { key: "Permissions-Policy", value: video
    ? "camera=(self), microphone=(self), display-capture=(self), autoplay=(self), geolocation=(), payment=()"
    : "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  // Browser talks to Next on one origin; /api/* is forwarded to FastAPI so the
  // httpOnly session cookie stays first-party.
  async rewrites() {
    // On Vercel, vercel.json routes /api/* to the backend service before Next.js sees it.
    if (process.env.VERCEL) return [];
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
  async headers() {
    return [
      // the CRM itself can never be framed (clickjacking)
      { source: "/((?!f/|api/|meet/|join/).*)", headers: [...common(), { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: csp("'none'") }] },
      // hosted public forms are meant to be embedded on the company website
      { source: "/f/:path*", headers: [...common(), { key: "Content-Security-Policy", value: csp("*") }] },
      // Darpann Meet video calls (staff /meet/[id], guests /join/[token])
      ...["/meet/:path*", "/join/:path*"].map((source) => ({ source,
        headers: [...common(true), { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: csp("'none'", true) }] })),
    ];
  },
  // Our only images are small static brand PNGs; serve them directly. (The /_next/image optimizer
  // route isn't available when the frontend runs as a Vercel Service, which caused 404s.)
  images: { unoptimized: true },
  experimental: { proxyClientMaxBodySize: "30mb" },
  poweredByHeader: false,
};

export default nextConfig;
