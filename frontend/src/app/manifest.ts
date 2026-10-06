import type { MetadataRoute } from "next";

// Installable app (required for push notifications on iPhone/iPad: Share → Add to Home Screen)
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Darpann Investments CRM",
    short_name: "Darpann CRM",
    description: "Darpann Investments – Real Estate CRM",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f5f7fb",
    theme_color: "#0f1b3d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
