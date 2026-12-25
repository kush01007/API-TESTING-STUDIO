import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/workspace/reports": ["./node_modules/geist/dist/fonts/geist-sans/Geist-{Regular,Bold}.ttf",
      "./node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf"],
  },
  // The provider returns short-lived credentials in the OAuth callback query.
  logging: {
    incomingRequests: {
      ignore: [/\/api\/auth\/google\/callback(?:\?|$)/],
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
