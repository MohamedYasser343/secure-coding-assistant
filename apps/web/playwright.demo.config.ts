import { defineConfig, devices } from "@playwright/test";

/** `pnpm --filter @sca/web demo`: runs the demonstration and records it. */
export default defineConfig({
  testDir: "demo",
  reporter: "list",
  timeout: 600_000,
  use: {
    baseURL: "http://localhost:4180",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 760 },
    colorScheme: "dark",
    video: { mode: "on", size: { width: 1280, height: 760 } },
    ...(process.env["CI"] ? {} : { channel: "chrome" }),
  },
  webServer: {
    command: "pnpm build && pnpm preview --port 4180 --strictPort",
    url: "http://localhost:4180",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
