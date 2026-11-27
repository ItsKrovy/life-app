import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', workers: 1, timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:3102', browserName: 'chromium', headless: true },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 3102', url: 'http://127.0.0.1:3102/login', reuseExistingServer: false,
    env: { APP_PASSWORD: 'fixture-password', MOBILE_SECRET: 'fixture-mobile', DATABASE_URL: '', DOCUMENT_STORAGE: 'legacy', COORDINATOR_URL: '', TMDB_READ_ACCESS_TOKEN: '', TMDB_API_KEY: '', PUSHER_APP_ID: '', PUSHER_KEY: '', PUSHER_SECRET: '', PUSHER_CLUSTER: '' },
  },
});
