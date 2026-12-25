import type { PlaywrightTestConfig } from '@playwright/test'
import { devices } from '@playwright/test'

const targetedPort = process.env.PORT ? Number(process.env.PORT) : 3000
const noAppPort = targetedPort + 1

const startStubs = (port: number, env: Record<string, string> = {}) => ({
  // Start Node directly, not through `pnpm dev:stubs`. Since pnpm 12.6,
  // scripts run in their own process group. Playwright stops the server by
  // killing the group it started, so the server survives, keeps the output
  // pipe open, and Playwright waits for it forever.
  command: 'node stubs/dev.ts',
  env: { PORT: String(port), ...env },
  url: `http://localhost:${port}/__stubs`,
  reuseExistingServer: !process.env.CI,
})

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
const config: PlaywrightTestConfig = {
  testDir: './tests',
  /* Maximum time one test can run for. */
  timeout: 30 * 1000,
  expect: {
    /**
     * Maximum time expect() should wait for the condition to be met.
     * For example in `await expect(locator).toHaveText();`
     */
    timeout: 5000,
  },
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  // In CI, failures also show up as annotations on the commit.
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Maximum time each action such as `click()` can take. Defaults to 0 (no limit). */
    actionTimeout: 0,
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:' + targetedPort,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: process.env.CI ? 'on' : 'on-first-retry',
    video: 'on',
    screenshot: 'on',
    // video: process.env.CI ? 'on' : 'off',
    // screenshot: process.env.CI ? 'on' : 'off',
  },

  /* Configure projects for major browsers */
  projects: [
    /* Requests only. Runs anywhere, also where no browser can be installed. */
    {
      name: 'http',
      testDir: './tests/http',
    },
    /* Saving when the site has no GitHub App, so the wiki checks the team. */
    {
      name: 'http-no-app',
      testDir: './tests/http',
      testMatch: /wiki-.*\.spec\.ts/,
      use: { baseURL: `http://localhost:${noAppPort}` },
    },
    {
      name: 'chromium',
      testDir: './tests/browser',
      use: {
        ...devices['Desktop Chrome'],
      },
    },

    // {
    //   name: 'firefox',
    //   use: {
    //     ...devices['Desktop Firefox'],
    //   },
    // },

    // {
    //   name: 'webkit',
    //   use: {
    //     ...devices['Desktop Safari'],
    //   },
    // },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: {
    //     ...devices['Pixel 5'],
    //   },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: {
    //     ...devices['iPhone 12'],
    //   },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: {
    //     channel: 'msedge',
    //   },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: {
    //     channel: 'chrome',
    //   },
    // },
  ],

  /* Folder for test artifacts such as screenshots, videos, traces, etc. */
  // outputDir: 'test-results/',

  /* The site runs on stubs, never on production. See docs/stubs.md. */
  webServer: [
    startStubs(targetedPort),
    startStubs(noAppPort, { STUBS_GITHUB_APP: 'off' }),
  ],
}

export default config
