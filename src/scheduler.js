// Checks every 20 seconds what needs doing: starting an 8pm opening run
// (it starts ~10 minutes early to log in) or running a cancellation check.
import * as db from './db.js';
import { runPlanned, watchCheck } from './booking.js';
import { releaseEpoch, fmtEpoch } from './time.js';

const running = new Set();       // job ids with something in progress
const nextWatch = new Map();     // job id -> epoch ms of next check
export const watchStatus = new Map(); // job id -> last status line (shown on the page)

export function releaseFor(job, settings = db.getSettings()) {
  return job.release_override || releaseEpoch(job.play_date, {
    daysBefore: Number(settings.release_days_before), time: settings.release_time,
  });
}

function openingSoon(jobs, settings, now) {
  // Keep the browser free from 15 minutes before any opening until 10 minutes after.
  return jobs.some((j) => j.kind === 'planned' && ['scheduled', 'running'].includes(j.status) && (() => {
    const r = releaseFor(j, settings);
    return now > r - 15 * 60_000 && now < r + 10 * 60_000;
  })());
}

export function tick() {
  const settings = db.getSettings();
  const now = Date.now();
  const jobs = db.listJobs();

  for (const job of jobs.filter((j) => j.kind === 'planned' && j.status === 'scheduled')) {
    const release = releaseFor(job, settings);
    const prepAt = release - Number(settings.prep_minutes) * 60_000;
    if (now >= release + 10 * 60_000) {
      db.setJobStatus(job.id, 'missed', `The app wasn't running at ${fmtEpoch(release)}`);
    } else if (now >= prepAt && !running.has(job.id)) {
      running.add(job.id);
      runPlanned(job).finally(() => running.delete(job.id));
    }
  }

  const busy = openingSoon(jobs, settings, now);
  for (const job of jobs.filter((j) => j.kind === 'watch' && j.status === 'watching')) {
    if (job.active_until && now > job.active_until) {
      db.setJobStatus(job.id, 'finished', 'Stopped watching (time window ended)');
      continue;
    }
    if (busy || running.has(job.id) || now < (nextWatch.get(job.id) || 0)) continue;
    running.add(job.id);
    nextWatch.set(job.id, now + job.interval_min * 60_000);
    watchCheck(job)
      .then((r) => {
        watchStatus.set(job.id, `${fmtEpoch(Date.now())}: ${r.line}`);
        if (r.done) db.setJobStatus(job.id, 'done', r.line);
      })
      .catch((err) => watchStatus.set(job.id, `${fmtEpoch(Date.now())}: error: ${err.message}`))
      .finally(() => running.delete(job.id));
  }
}

export function startScheduler() {
  // Anything left "running" from a previous session didn't finish.
  for (const j of db.listJobs().filter((x) => x.status === 'running')) {
    db.setJobStatus(j.id, 'failed', 'The app was closed during the run');
  }
  tick();
  return setInterval(tick, 20_000);
}

export const isRunning = (id) => running.has(Number(id));
