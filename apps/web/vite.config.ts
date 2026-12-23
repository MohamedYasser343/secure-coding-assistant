import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** `connect-src 'none'`: nothing the page does can send code anywhere. */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // Monaco writes style elements
  "worker-src 'self'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Only in the build: the dev server's hot reload needs what the policy forbids. */
const policy: Plugin = {
  name: "sca-csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  plugins: [react(), tailwindcss(), policy],
  build: { modulePreload: { polyfill: false }, chunkSizeWarningLimit: 6000 },
  worker: { format: "es" },
  // A meta policy does not reach workers; a host must send this header.
  preview: { headers: { "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff" } },
});
