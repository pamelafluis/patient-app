import { defineConfig } from "@playwright/test";

// Phase 7 UI checks against the real FHIR server: the local API (reading .env) and the
// Vite dev server. Read-only. Needs scripts/seed/out/expected.json (bun run seed:manifest).
// Uses ports 8788 and 5198, so a running dev API or web server is left alone.
export default defineConfig({
  testDir: "./e2e-synthetic",
  testMatch: "**/*.e2e.ts",
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 2,
  use: { baseURL: "http://localhost:5198", channel: "msedge", viewport: { width: 1200, height: 700 } },
  webServer: [
    { command: "bun --env-file=.env apps/api/src/local.ts", cwd: "../..", env: { CURSOR_KEY: "x".repeat(40), PORT: "8788" }, port: 8788, reuseExistingServer: false },
    { command: "bunx vite --port 5198 --strictPort", env: { API_PORT: "8788" }, url: "http://localhost:5198", reuseExistingServer: false, timeout: 60_000 },
  ],
});
