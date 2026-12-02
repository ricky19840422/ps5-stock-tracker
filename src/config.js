import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * 簡易載入 .env（不需額外安裝 dotenv，本機測試與 GitHub Actions 皆適用）
 */
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function loadConfig(argv = process.argv.slice(2)) {
  loadDotEnv();

  const configPath = path.join(ROOT_DIR, 'config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const userConfig = JSON.parse(raw);

  const dryRun = argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const testNotify =
    argv.includes('--test-notify') || process.env.SEND_TEST_MESSAGE === 'true';
  const singleRun = argv.includes('--once') || process.env.SINGLE_RUN === 'true';
  const usePlaywright = process.env.USE_PLAYWRIGHT === 'true';

  const lineToken = (process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  const lineUserId = (process.env.LINE_USER_ID || '').trim();

  const statePath = path.join(ROOT_DIR, 'state', 'notified.json');

  return {
    ...userConfig,
    runtime: {
      dryRun,
      testNotify,
      singleRun,
      usePlaywright,
      lineToken,
      lineUserId,
      statePath,
    },
  };
}
