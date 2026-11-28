// Loads settings from the .env file in the project folder.
// The .env file holds your MiClub login and Twilio keys; it never leaves your computer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnvFile(path.join(ROOT, '.env'));

const env = (k, d = '') => (process.env[k] ?? d).trim();

export const config = {
  baseUrl: env('MICLUB_BASE_URL', 'https://sandhurst.miclub.com.au').replace(/\/+$/, ''),
  username: env('MICLUB_USERNAME'),
  password: env('MICLUB_PASSWORD'),
  // Your name as it appears on the tee sheet, e.g. "Smith, John". Used to spot your own bookings.
  myName: env('MY_SHEET_NAME'),
  myMobile: env('MY_MOBILE'),
  twilio: {
    sid: env('TWILIO_ACCOUNT_SID'),
    token: env('TWILIO_AUTH_TOKEN'),
    from: env('TWILIO_FROM'),
  },
  port: Number(env('PORT', '3000')),
  uiPassword: env('UI_PASSWORD'),
  headless: env('HEADLESS', 'true') !== 'false',
  timeZone: env('CLUB_TIMEZONE', 'Australia/Melbourne'),
};

export function missingLoginSettings() {
  return ['MICLUB_USERNAME', 'MICLUB_PASSWORD'].filter((k) => !env(k));
}
