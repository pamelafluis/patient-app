import { defineConfig } from "@playwright/test";
import synthetic from "./playwright.synthetic.config.ts";

// Records the demo video (demo/demo.e2e.ts) against the same local servers as the
// synthetic data checks. Needs the synthetic cases loaded on the FHIR server.
//   bunx playwright test -c playwright.demo.config.ts
export default defineConfig({
  ...synthetic,
  testDir: "./demo",
  outputDir: "./test-results/demo",
  timeout: 600_000,
  workers: 1,
});
