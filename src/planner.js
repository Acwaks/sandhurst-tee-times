// Pure decision logic: which events and which tee times suit a booking request.
// No browser code here, so it is easy to test.
import { parseClock } from './time.js';

export const COURSES = ['CHAMPIONS', 'NORTH'];

const COMP_WORDS = /\b(STABLEFORD|MEDAL|STROKE|PAR|FOURSOMES|FOUR ?BALL|AMBROSE|CHAMPIONSHIPS?|COMPETITION|BOGEY|MEDLEY|PENNANT|TROPHY|CUP)\b/i;
const NEVER_BOOK = /\b(ENTRY FORM|COURSE CLOSED|CLOSED FOR)\b/i;
const LADIES_WORDS = /\b(LADIES|WOMEN'?S|WOMENS)\b/i;

/** Splits "CHAMPIONS - MEN'S NAVY TEE MEDAL STROKE" into course + event name and classifies it. */
export function classifyEvent(ev) {
  const title = (ev.title || '').trim();
  const dash = title.indexOf(' - ');
  const course = (dash > 0 ? title.slice(0, dash) : title).trim().toUpperCase();
  const name = dash > 0 ? title.slice(dash + 3).trim() : '';
  const desc = ev.description || '';
  const isComp = COMP_WORDS.test(name) || /\bcompetition\b/i.test(desc);
  const isLadies = /ladies/i.test(ev.eligibility || '') || LADIES_WORDS.test(name) || /designated women/i.test(desc);
  const excluded = NEVER_BOOK.test(title);
  return { ...ev, course, name, isComp, isLadies, excluded };
}

/**
 * Events on playDate for the preferred course, best first.
 * statusOk: which statuses are acceptable (before the sheet opens, LOCKED is expected).
 */
export function candidateEvents(events, { playDate, course, groupSize, preferComp = true, avoidLadies = true, statusOk = ['OPEN'] }) {
  return events
    .map(classifyEvent)
    .filter((e) => e.date === playDate && e.course === course && !e.excluded)
    .filter((e) => statusOk.includes((e.status || '').toUpperCase()))
    .filter((e) => e.available == null || (e.status || '').toUpperCase() !== 'OPEN' || e.available >= groupSize)
    .map((e, i) => ({ e, i }))
    .sort((a, b) =>
      (avoidLadies ? Number(a.e.isLadies) - Number(b.e.isLadies) : 0) ||
      (preferComp ? Number(b.e.isComp) - Number(a.e.isComp) : 0) ||
      a.i - b.i)
    .map(({ e }) => e);
}

/** Tee times in the window with room for the whole group: non-ladies first, then earliest. */
export function rankRows(rows, { from, to, groupSize, avoidLadies = true }) {
  const lo = parseClock(from), hi = parseClock(to);
  return rows
    .map((r) => ({ ...r, minutes: r.minutes ?? parseClock(r.time) }))
    .filter((r) => r.minutes != null && r.minutes >= lo && r.minutes <= hi)
    .filter((r) => r.free >= groupSize && r.canBookGroup)
    .sort((a, b) => (avoidLadies ? Number(!!a.ladies) - Number(!!b.ladies) : 0) || a.minutes - b.minutes);
}

/** Expands the user's choices into an ordered list of {course, from, to}. */
export function expandPrefs(prefs) {
  return prefs
    .filter((p) => p && COURSES.includes(String(p.course).toUpperCase()) && parseClock(p.from) != null && parseClock(p.to) != null)
    .map((p) => ({ course: String(p.course).toUpperCase(), from: p.from, to: p.to }));
}

/** Suggests how many seconds before release to join the queue, from past Monday nights. */
export function suggestJoinSeconds(runs, current) {
  const waits = runs
    .filter((r) => r.queue_join_at && r.queue_exit_at && r.queue_seen_at)
    .map((r) => (r.queue_exit_at - r.queue_join_at) / 1000)
    .filter((s) => s > 0 && s < 1800);
  const aWorked = runs.some((r) => r.inside_before_release && !r.requeued_after_release && r.outcome?.startsWith('booked'));
  if (!waits.length) return { seconds: current, reason: 'No queue timings recorded yet; keep the current setting.' };
  const sorted = [...waits].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (aWorked) {
    // Getting in early is fine, so join comfortably before the longest observed wait.
    const longest = sorted[sorted.length - 1];
    return { seconds: Math.ceil(longest + 30), reason: `Getting in before 8pm worked, so join early. Longest wait seen: ${Math.round(longest)}s.` };
  }
  // Aim to come out of the queue a few seconds after release.
  return { seconds: Math.max(5, Math.round(median - 5)), reason: `Median queue wait ${Math.round(median)}s over ${waits.length} night(s); aim to come out just after 8pm.` };
}
