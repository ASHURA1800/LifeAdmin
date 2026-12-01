import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/* The browser/PWA build has no response headers to carry a policy, so inject one into the built
   HTML only: the dev server needs its inline refresh preamble and HMR socket. wasm-unsafe-eval is
   for the local OCR engine; blob: workers are how pdf.js/OCR boot their bundles. */

// CSP split into elem / attr directives for proper hardening.
// style-src-elem: only external stylesheets / nonce-hashed style blocks.
// style-src-attr: needed for React style={} prop (lower risk than style blocks).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src-elem 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function cspMeta(): Plugin {
  return {
    name: "lifeadmin:csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html) =>
        html.replace(
          "</head>",
          `    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />\n  </head>`,
        ),
    },
  };
}

// Tauri expects a fixed port and ignores VITE_ env leakage into the binary.
export default defineConfig({
  plugins: [react(), cspMeta()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 5273,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "safari15",
    sourcemap: false,
  },
});
