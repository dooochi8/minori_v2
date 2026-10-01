import { defineConfig } from "@playwright/test";
import path from "node:path";

const output = process.env.BROWSER_EVIDENCE_OUTPUT_DIR;
if (!output) throw new Error("Use pnpm evidence to create an evidence run.");

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 30_000,
  retries: 0,
  workers: 1,
  forbidOnly: true,
  outputDir: path.join(output, "raw"),
  reporter: [["list"], ["./browser-evidence/scripts/reporter.mjs"]],
  use: {
    baseURL: "http://localhost:15173",
    browserName: "chromium",
    viewport: { width: 1280, height: 800 },
    video: { mode: "on", size: { width: 1280, height: 800 } },
    screenshot: "only-on-failure",
    trace: "off",
    launchOptions: {
      slowMo: 80,
      ...(process.env.BROWSER_EVIDENCE_EXECUTABLE_PATH
        ? { executablePath: process.env.BROWSER_EVIDENCE_EXECUTABLE_PATH }
        : {}),
    },
  },
  webServer: [
    {
      command: "node scripts/browser-evidence-api.mjs",
      url: "http://127.0.0.1:18787/api/health",
      reuseExistingServer: false,
      timeout: 90_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
    {
      command: "pnpm --filter @minori/client exec react-router dev --host 127.0.0.1 --port 15173 --strictPort",
      url: "http://localhost:15173",
      env: { MINORI_API_ORIGIN: "http://127.0.0.1:18787" },
      reuseExistingServer: false,
      timeout: 90_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
  ],
});
