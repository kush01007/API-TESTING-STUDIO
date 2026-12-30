import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    // Next's inline bootstrap and theme script also run on statically rendered pages.
    // Keep the policy compatible with those pages while restricting external origins and framing.
    const policy = [
      "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
      "form-action 'self'", "frame-src 'self' blob:", "img-src 'self' data: blob:",
      "font-src 'self' data:", "style-src 'self' 'unsafe-inline'", "script-src 'self' 'unsafe-inline'",
      "connect-src 'self'", "worker-src 'self' blob:",
    ].join("; ");
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: policy }] : []),
      ],
    }];
  },
  outputFileTracingIncludes: {
    "/api/workspace/contracts": ["./node_modules/geist/dist/fonts/geist-sans/Geist-{Regular,Bold}.ttf",
      "./node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf"],
    "/api/workspace/coverage": ["./node_modules/geist/dist/fonts/geist-sans/Geist-{Regular,Bold}.ttf",
      "./node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf"],
    "/api/workspace/reports": ["./node_modules/geist/dist/fonts/geist-sans/Geist-{Regular,Bold}.ttf",
      "./node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf"],
  },
  // The provider returns short-lived credentials in the OAuth callback query.
  logging: {
    incomingRequests: {
      ignore: [/\/api\/auth\/google\/callback(?:\?|$)/, /\/api\/workspace\/source\/github(?:\?|$)/],
    },
  },
  turbopack: {
    root: process.cwd(),
    rules: {
      // Let Turbopack handle CSS Modules directly so their class bindings stay scoped.
      "globals.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
