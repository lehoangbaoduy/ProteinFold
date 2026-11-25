// End-to-end checks against the PRODUCTION build (CSP included), served locally.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4174", ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
  webServer: { command: "npm run build && npx vite preview --port 4174 --strictPort", url: "http://localhost:4174", reuseExistingServer: false, timeout: 180_000 },
});
