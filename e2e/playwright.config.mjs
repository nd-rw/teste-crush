import { defineConfig } from "@playwright/test";

const devices = [
  ["iphone15pro", 393, 852, "webkit", true],
  ["duo-folded-portrait", 466, 678, "webkit", true],
  ["duo-folded-landscape", 678, 466, "webkit", true],
  ["duo-unfolded-landscape", 890, 626, "webkit", true],
  ["duo-unfolded-portrait", 626, 890, "webkit", true],
  ["desktop-smoke", 1280, 800, "chromium", false],
];

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.mjs",
  outputDir: "./test-results",
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    browserName: "webkit",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "python3 -m http.server 4173 --bind 127.0.0.1",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
  },
  projects: devices.map(([name, width, height, browserName, hasTouch]) => ({
    name,
    use: {
      browserName,
      viewport: { width, height },
      deviceScaleFactor: name === "desktop-smoke" ? 1 : 3,
      hasTouch,
      isMobile: hasTouch,
    },
  })),
});
