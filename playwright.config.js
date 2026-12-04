// @ts-check
// The page is served the way launch serves it in window mode (see
// tests/fixtures.js): no web server.
const { defineConfig, devices } = require('@playwright/test');
const { ORIGIN } = require('./launch');

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '*.spec.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    trace: 'off',
    // A Chromium of your own instead of Playwright's download, e.g.
    // PW_CHROMIUM=/usr/bin/chromium npx playwright test
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
