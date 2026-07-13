import { defineConfig } from "vite";

// Honor the PORT env var when a preview harness assigns one (launch.json "autoPort": true);
// fall back to Vite's defaults (dev 5173 / preview 4173) when run by hand.
const envPort = Number(process.env.PORT) || undefined;

export default defineConfig({
  base: "./",
  server: { port: envPort },
  preview: { port: envPort },
});
