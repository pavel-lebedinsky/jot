// Layout checks of the real interface in WebKit: `npm run ui`.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir: "results",
  reporter: "list",
  use: {
    ...devices["Desktop Safari"],
    baseURL: "http://localhost:1430",
    viewport: { width: 900, height: 500 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npx vite --config ui-checks/vite.config.ts",
    cwd: "..",
    url: "http://localhost:1430",
    reuseExistingServer: false,
  },
});
