import { defineConfig } from "vite";

// Honor the PORT env var when a preview harness assigns one (launch.json "autoPort": true);
// fall back to Vite's defaults (dev 5173 / preview 4173) when run by hand.
const envPort = Number(process.env.PORT) || undefined;

export default defineConfig({
  base: "./",
  server: { port: envPort },
  preview: { port: envPort },
  build: {
    // Vite's default target (~Chrome87/Safari14-era) predates top-level await, which
    // clint-engine's engine/core/context.js uses by design (dynamically imports
    // audio.js/speech.js/feedback.js so it can never fail to load if a sibling module
    // is missing — see that file's header comment). Bumped to the lowest versions that
    // support it; still comfortably within what auto-updating school Chromebooks and
    // any currently-supported iPad run in 2026. Revisit if that stops being true.
    target: ["es2022", "chrome89", "edge89", "firefox89", "safari15"],
  },
});
