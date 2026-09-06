import { defineConfig, type Plugin } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Dev-only screenshot sink.
 *
 * The remaster is reviewed by agents that score rendered frames against
 * reference art. Comparing images requires them to exist as FILES, and a
 * browser cannot write to disk — so the page POSTs a PNG here and this writes
 * it under reference/captures/.
 *
 * `apply: "serve"` keeps this out of production builds entirely; it never ships.
 */
function captureSink(): Plugin {
  const root = resolve(process.cwd(), "reference/captures");
  return {
    name: "golf-capture-sink",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__capture", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST only");
          return;
        }
        const name = String(req.headers["x-capture-name"] ?? "frame").replace(/[^a-z0-9._-]/gi, "_");
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          try {
            const file = resolve(root, `${name}.png`);
            // Refuse anything that escapes the capture directory — the name
            // comes from a header and is otherwise attacker-controlled.
            if (!file.startsWith(root)) {
              res.statusCode = 400;
              res.end("bad name");
              return;
            }
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, Buffer.concat(chunks));
            res.statusCode = 200;
            res.end(file);
          } catch (error) {
            res.statusCode = 500;
            res.end(String(error));
          }
        });
      });
    },
  };
}

// Honor the PORT env var when a preview harness assigns one (launch.json "autoPort": true);
// fall back to Vite's defaults (dev 5173 / preview 4173) when run by hand.
const __dirname = dirname(fileURLToPath(import.meta.url));

const envPort = Number(process.env.PORT) || undefined;

export default defineConfig({
  base: "./",
  plugins: [captureSink()],
  server: { port: envPort },
  preview: { port: envPort },
  build: {
    rollupOptions: {
      // TWO entry points. index.html is the shipping Phaser game and must keep
      // building exactly as before; three.html is the Three.js remaster.
      //
      // Naming any input replaces Vite's default of "index.html alone", so
      // index.html MUST stay listed here or the live game silently stops being
      // built. Both are emitted to dist/; three.html is an unlisted page nothing
      // links to, so publishing it does not change what players see.
      input: {
        // index.html IS the Three.js remaster — it was promoted to the root so
        // the site serves it by default. The original Phaser game is still built
        // and shipped, reachable at /classic, as a working fallback.
        index: resolve(__dirname, "index.html"),
        classic: resolve(__dirname, "classic.html"),
      },
    },
    // Vite's default target (~Chrome87/Safari14-era) predates top-level await, which
    // clint-engine's engine/core/context.js uses by design (dynamically imports
    // audio.js/speech.js/feedback.js so it can never fail to load if a sibling module
    // is missing — see that file's header comment). Bumped to the lowest versions that
    // support it; still comfortably within what auto-updating school Chromebooks and
    // any currently-supported iPad run in 2026. Revisit if that stops being true.
    target: ["es2022", "chrome89", "edge89", "firefox89", "safari15"],
  },
});
