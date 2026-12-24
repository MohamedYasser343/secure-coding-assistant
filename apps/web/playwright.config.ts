import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  reporter: "list",
  fullyParallel: true,
  use: {
    baseURL: "http://localhost:4173",
    ...devices["Desktop Chrome"],
    // the installed browser locally, Playwright's own in CI
    ...(process.env["CI"] ? {} : { channel: "chrome" }),
  },
  // the production build: the policy is only there
  webServer: {
    command: "pnpm build && pnpm preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
