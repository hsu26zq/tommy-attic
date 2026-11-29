import { defineConfig, devices } from "@playwright/test";

// Browser tests run against a production build with the backend mocked (see e2e/fixtures.ts).
// CI runs Chromium (computer + phone size) and WebKit (iPhone Safari engine).
// Locally, set PW_CHROME to a Chrome binary to skip downloading browsers; WebKit then only runs in CI.
const PORT = Number(process.env.PW_PORT ?? 3100);
const chrome = process.env.PW_CHROME ? { launchOptions: { executablePath: process.env.PW_CHROME, args: ["--no-sandbox"] } } : {};
const iphone = devices["iPhone 15"];

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: { command: `npx next start -p ${PORT}`, port: PORT, reuseExistingServer: !process.env.CI, timeout: 60_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, ...chrome } },
    { name: "phone", use: { ...devices["Pixel 7"], viewport: iphone.viewport, userAgent: iphone.userAgent, ...chrome } },
    ...(process.env.PW_CHROME ? [] : [{ name: "iphone-webkit", use: { ...iphone } }]),
  ],
});
