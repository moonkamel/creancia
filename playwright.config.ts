import { defineConfig, devices } from '@playwright/test';
import { config } from 'dotenv';

config({ path: '.env.test', override: true });

const PORT = 3100;

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions: { executablePath: '/opt/pw-browsers/chromium' },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: { ...(process.env as Record<string, string>), CREANCIA_ALLOW_FIXED_TODAY: '1', CREANCIA_ALLOW_FILE_MAILER: '1', CREANCIA_TODAY: '2026-11-15', INBOUND_DOMAIN: 'factures.exemple.test', ANTHROPIC_API_KEY: '', BRIDGE_CLIENT_ID: 'e2e', BRIDGE_CLIENT_SECRET: 'e2e', SMS_TRANSPORT: 'file' },
  },
});
