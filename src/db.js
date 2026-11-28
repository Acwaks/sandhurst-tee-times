// Local storage (a single SQLite file in ./data). Holds friends, booking jobs,
// run history and settings. Nothing here is sent anywhere.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR } from './config.js';

const db = new DatabaseSync(process.env.TEE_DB_FILE || path.join(DATA_DIR, 'teetimes.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS friends (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  member_no TEXT NOT NULL,
  mobile TEXT,
  sms INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                 -- 'planned' (8pm opening) or 'watch' (cancellations)
  play_date TEXT NOT NULL,            -- YYYY-MM-DD
  prefs TEXT NOT NULL,                -- JSON [{course, from, to}] in order of preference
  friend_ids TEXT NOT NULL,           -- JSON [id, ...]
  carts INTEGER NOT NULL DEFAULT 0,
  prefer_comp INTEGER NOT NULL DEFAULT 1,
  avoid_ladies INTEGER NOT NULL DEFAULT 1,
  practice INTEGER NOT NULL DEFAULT 0, -- 1 = do everything except the final Confirm
  mode TEXT NOT NULL DEFAULT 'auto',  -- watch only: 'auto' books, 'notify' texts you
  interval_min INTEGER NOT NULL DEFAULT 3,
  active_until INTEGER,               -- watch only: stop checking after this epoch ms
  release_override INTEGER,           -- testing: pretend the sheet opens at this epoch ms
  status TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  job_id INTEGER,
  kind TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  outcome TEXT,
  release_at INTEGER,
  queue_join_at INTEGER,
  queue_seen_at INTEGER,
  queue_exit_at INTEGER,
  inside_before_release INTEGER,
  requeued_after_release INTEGER,
  booked_at INTEGER,
  log TEXT
);
CREATE TABLE IF NOT EXISTS notified (
  job_id INTEGER NOT NULL,
  slot_key TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (job_id, slot_key)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

export const DEFAULT_SETTINGS = {
  release_days_before: '5',
  release_time: '20:00',
  // How many seconds before the release time to join the queue. Tune using run history.
  queue_join_seconds: '45',
  // How many minutes before release to log in and check everything is ready.
  prep_minutes: '10',
};

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}
export function saveSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

// ---- friends
export const listFriends = () => db.prepare('SELECT * FROM friends ORDER BY name').all();
export const getFriends = (ids) => {
  const all = listFriends();
  return ids.map((id) => all.find((f) => f.id === Number(id))).filter(Boolean);
};
export function addFriend({ name, member_no, mobile, sms }) {
  return db.prepare('INSERT INTO friends (name, member_no, mobile, sms) VALUES (?, ?, ?, ?)')
    .run(name.trim(), member_no.trim(), (mobile || '').trim(), sms ? 1 : 0).lastInsertRowid;
}
export function updateFriend(id, { name, member_no, mobile, sms }) {
  db.prepare('UPDATE friends SET name = ?, member_no = ?, mobile = ?, sms = ? WHERE id = ?')
    .run(name.trim(), member_no.trim(), (mobile || '').trim(), sms ? 1 : 0, Number(id));
}
export const deleteFriend = (id) => db.prepare('DELETE FROM friends WHERE id = ?').run(Number(id));

// ---- jobs
function hydrateJob(row) {
  if (!row) return row;
  return { ...row, prefs: JSON.parse(row.prefs), friend_ids: JSON.parse(row.friend_ids) };
}
export function createJob(job) {
  return Number(db.prepare(`INSERT INTO jobs
    (kind, play_date, prefs, friend_ids, carts, prefer_comp, avoid_ladies, practice, mode, interval_min,
     active_until, release_override, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    job.kind, job.play_date, JSON.stringify(job.prefs), JSON.stringify(job.friend_ids.map(Number)),
    Number(job.carts || 0), job.prefer_comp ? 1 : 0, job.avoid_ladies ? 1 : 0, job.practice ? 1 : 0,
    job.mode || 'auto', Number(job.interval_min || 3), job.active_until ?? null, job.release_override ?? null,
    job.status || (job.kind === 'watch' ? 'watching' : 'scheduled'), Date.now(),
  ).lastInsertRowid);
}
export const getJob = (id) => hydrateJob(db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id)));
export const listJobs = () => db.prepare('SELECT * FROM jobs ORDER BY play_date DESC, id DESC').all().map(hydrateJob);
export function setJobStatus(id, status, result) {
  db.prepare('UPDATE jobs SET status = ?, result = COALESCE(?, result) WHERE id = ?').run(status, result ?? null, Number(id));
}
export function setJobMode(id, mode) {
  db.prepare('UPDATE jobs SET mode = ? WHERE id = ?').run(mode, Number(id));
}
export const deleteJob = (id) => db.prepare('DELETE FROM jobs WHERE id = ?').run(Number(id));

// ---- runs
export function startRun(jobId, kind) {
  return Number(db.prepare('INSERT INTO runs (job_id, kind, started_at) VALUES (?, ?, ?)').run(jobId ?? null, kind, Date.now()).lastInsertRowid);
}
const RUN_FIELDS = new Set(['ended_at', 'outcome', 'release_at', 'queue_join_at', 'queue_seen_at', 'queue_exit_at',
  'inside_before_release', 'requeued_after_release', 'booked_at', 'log']);
export function updateRun(id, fields) {
  const keys = Object.keys(fields).filter((k) => RUN_FIELDS.has(k));
  if (!keys.length) return;
  db.prepare(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map((k) => (typeof fields[k] === 'boolean' ? Number(fields[k]) : fields[k] ?? null)), id);
}
export const getRun = (id) => db.prepare('SELECT * FROM runs WHERE id = ?').get(Number(id));
export const listRuns = (limit = 30) => db.prepare('SELECT id, job_id, kind, started_at, ended_at, outcome FROM runs ORDER BY id DESC LIMIT ?').all(limit);
export const openingRuns = () => db.prepare(
  "SELECT * FROM runs WHERE kind = 'planned' AND release_at IS NOT NULL ORDER BY id DESC LIMIT 20").all();

// ---- watcher notification de-duplication
export function markNotified(jobId, key) {
  const r = db.prepare('INSERT OR IGNORE INTO notified (job_id, slot_key, at) VALUES (?, ?, ?)').run(jobId, key, Date.now());
  return r.changes > 0; // true if this is the first time
}
