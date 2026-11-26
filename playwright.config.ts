import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'./tests/e2e',
  use:{baseURL:process.env.E2E_URL || 'http://127.0.0.1:3000', trace:'retain-on-failure',
    channel:process.env.PLAYWRIGHT_CHANNEL || undefined},
});
