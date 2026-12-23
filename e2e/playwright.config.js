import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: {
    baseURL: 'http://localhost:3123',
    channel: 'chrome', // the installed Chrome; nothing to download
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    permissions: ['camera', 'microphone'],
  },
  webServer: {
    command: 'npm run dev -- --port 3123',
    cwd: '../web',
    url: 'http://localhost:3123',
    env: { NEXT_PUBLIC_API_URL: 'http://localhost:4123', NEXT_TELEMETRY_DISABLED: '1' },
    timeout: 120_000,
  },
});
