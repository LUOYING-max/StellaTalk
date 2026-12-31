import { defineConfig, devices } from "@playwright/test";

/** Isolated origin and output so DSH protocol UI checks can run beside normal UI checks. */
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "dsh-hosts.spec.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  outputDir: "artifacts/dsh-e2e-results",
  expect: { timeout: 60_000 },
  use: {
    baseURL: "http://127.0.0.1:4180",
    trace: "retain-on-failure",
    navigationTimeout: 60_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: "msedge" },
    },
  ],
  webServer: {
    command:
      "node --input-type=module -e \"import {build,preview} from 'vite'; await build({build:{outDir:'artifacts/dsh-preview'}}); await preview({build:{outDir:'artifacts/dsh-preview'},preview:{host:'127.0.0.1',port:4180,strictPort:true}});\"",
    url: "http://127.0.0.1:4180",
    reuseExistingServer: !process.env.CI,
    timeout: 90_000,
  },
});
