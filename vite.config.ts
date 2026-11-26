// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import process from "node:process";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Load .env into process.env for the SERVER side of the app.
//
// The bundled config calls Vite's loadEnv(mode, cwd, "VITE_"), which only turns VITE_-prefixed
// values into `import.meta.env.*` defines for the CLIENT bundle. Nothing populates process.env,
// so server code — the database pool, the session secret, the OCR keys — saw nothing at all under
// `vite dev`, and connecting failed before it could even try. Deployment platforms inject these
// as real environment variables, so a missing .env here is not an error.
try {
  process.loadEnvFile?.(".env");
} catch {
  /* no .env on disk — use whatever the real environment provides */
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  // This app connects to PostgreSQL over a TCP socket (via `pg`), which cannot run on
  // Cloudflare Workers or an edge runtime. Locally, target a plain Node server so
  // `npm run build` + `npm run preview` work (outputs to .output/). On Vercel, target
  // the "vercel" preset instead — it emits Vercel's Build Output API format
  // (.vercel/output/), which Vercel's platform detects directly regardless of any
  // "Output Directory" project setting, and runs on their Node.js serverless runtime
  // (not Edge), so `pg`/`imapflow`/`mailparser` still work.
  nitro: {
    preset: process.env.VERCEL ? "vercel" : "node-server",
    // The Vercel function region (next to the database, for speed) is set in vercel.json.
  },
  // Server-only native/Node packages — keep Vite's dependency scanner from ever pre-bundling
  // these for the client, regardless of which module graph path discovers them first.
  vite: {
    optimizeDeps: {
      exclude: ["pg", "imapflow", "mailparser"],
    },
    ssr: {
      external: ["pg", "imapflow", "mailparser"],
    },
  },
});
