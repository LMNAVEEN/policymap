import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5179', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', grepInvert: /@perf/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // Timings run last and one at a time: other tests drawing in parallel would slow them down.
    { name: 'performance', grep: /@perf/, dependencies: ['chromium'], workers: 1, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npx vite --port 5179 --strictPort',
    url: 'http://localhost:5179',
    reuseExistingServer: true,
  },
});
