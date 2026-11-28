// Time helpers that work in the club's time zone (Melbourne) regardless of the
// computer's own time zone setting, including daylight saving changes.
import { config } from './config.js';

const tz = () => config.timeZone;

function offsetMs(epochMs, timeZone = tz()) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(epochMs))
    .find((p) => p.type === 'timeZoneName').value; // e.g. "GMT+11:00" or "GMT"
  const m = part.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0)) * 60_000;
}

/** Epoch ms for a wall-clock date ("YYYY-MM-DD") and time ("HH:MM" or "HH:MM:SS") in the club's zone. */
export function zonedEpoch(dateStr, timeStr, timeZone = tz()) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi, s = 0] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let result = guess - offsetMs(guess, timeZone);
  result = guess - offsetMs(result, timeZone); // second pass settles DST edges
  return result;
}

/** Club-zone date parts for an epoch. */
export function zonedParts(epochMs = Date.now(), timeZone = tz()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(new Date(epochMs)).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    weekday: parts.weekday,
  };
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** When the tee sheet for playDate opens: N days before at the release time. */
export function releaseEpoch(playDate, { daysBefore = 5, time = '20:00' } = {}) {
  return zonedEpoch(addDays(playDate, -daysBefore), time);
}

/** "11:48 am" / "7:04 PM" / "13:20" -> minutes after midnight. */
export function parseClock(text) {
  const m = String(text).trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return h * 60 + min;
}

export function fmtMinutes(mins) {
  const h = Math.floor(mins / 60), m = mins % 60;
  const ap = h >= 12 ? 'pm' : 'am';
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(m).padStart(2, '0')}${ap}`;
}

export function fmtEpoch(epochMs, opts = {}) {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: tz(), weekday: 'short', day: 'numeric', month: 'short',
    hour: 'numeric', minute: '2-digit', second: opts.seconds ? '2-digit' : undefined,
    fractionalSecondDigits: opts.ms ? 3 : undefined,
  }).format(new Date(epochMs));
}

export function fmtDate(dateStr) {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${dateStr}T00:00:00Z`));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Sat 28 Nov" (no year) -> "2026-11-28", choosing the year closest to today. */
export function resolveDayLabel(label, todayStr = zonedParts().date) {
  const m = String(label).match(/(\d{1,2})\s+([A-Za-z]{3})/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  const ty = Number(todayStr.slice(0, 4));
  const today = Date.parse(`${todayStr}T00:00:00Z`);
  let best = null;
  for (const y of [ty - 1, ty, ty + 1]) {
    const t = Date.UTC(y, month, day);
    if (!best || Math.abs(t - today) < Math.abs(best - today)) best = t;
  }
  return new Date(best).toISOString().slice(0, 10);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** Sleep until an epoch; wakes early and spins briefly for accuracy. */
export async function sleepUntil(epochMs, now = () => Date.now()) {
  for (;;) {
    const left = epochMs - now();
    if (left <= 0) return;
    await sleep(left > 1500 ? left - 1000 : Math.min(left, 20));
  }
}
