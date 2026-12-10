import { defineConfig, devices } from "@playwright/test"

// One throwaway PocketBase serves the production build for the whole run (see
// global-setup.ts). Each test seeds the projects it needs under its own names,
// so tests don't depend on each other; one worker keeps the server quiet.
export default defineConfig({
  testDir: "tests",
  globalSetup: "./global-setup.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
})
