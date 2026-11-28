import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.TEE_DB_FILE = ':memory:';
const { zonedEpoch, releaseEpoch, parseClock, resolveDayLabel, addDays } = await import('../src/time.js');
const { classifyEvent, candidateEvents, rankRows, suggestJoinSeconds } = await import('../src/planner.js');

test('release is 8pm Melbourne, 5 days before (Saturday -> Monday)', () => {
  const r = releaseEpoch('2026-12-05');
  assert.equal(new Date(r).toISOString(), '2026-11-30T09:00:00.000Z'); // AEDT = UTC+11
});

test('handles winter time (AEST, UTC+10)', () => {
  assert.equal(new Date(zonedEpoch('2026-07-01', '20:00')).toISOString(), '2026-07-01T10:00:00.000Z');
});

test('clock parsing', () => {
  assert.equal(parseClock('11:48 am'), 11 * 60 + 48);
  assert.equal(parseClock('12:12 pm'), 12 * 60 + 12);
  assert.equal(parseClock('12:05 am'), 5);
  assert.equal(parseClock('07:30'), 450);
});

test('day labels resolve across the new year', () => {
  assert.equal(resolveDayLabel('Sat 2 Jan', '2026-12-29'), '2027-01-02');
  assert.equal(resolveDayLabel('Sat 5 Dec', '2026-11-28'), '2026-12-05');
  assert.equal(addDays('2026-12-30', 5), '2027-01-04');
});

test('event classification', () => {
  const c = classifyEvent({ title: "CHAMPIONS - MEN'S NAVY TEE MEDAL STROKE", description: 'Men\'s Navy Tee Medal Stroke | No Guests' });
  assert.equal(c.course, 'CHAMPIONS'); assert.ok(c.isComp); assert.ok(!c.excluded);
  assert.ok(!classifyEvent({ title: 'CHAMPIONS - MEMBER COURSE', description: 'Handicapping Only' }).isComp);
  assert.ok(classifyEvent({ title: 'NORTH - ENTRY FORM - MIXED FOURSOMES - 36 HOLES' }).excluded);
  assert.ok(classifyEvent({ title: 'NORTH - COURSE CLOSED - AUSTRALIAN OPEN QUALIFYING' }).excluded);
  assert.ok(classifyEvent({ title: 'NORTH - MEMBER COURSE AM', eligibility: 'Ladies' }).isLadies);
});

test('candidate events: comps first, ladies last, right course and date', () => {
  const events = [
    { date: '2026-12-05', status: 'OPEN', available: 80, title: 'CHAMPIONS - MEMBER COURSE', eligibility: 'All' },
    { date: '2026-12-05', status: 'OPEN', available: 80, title: 'CHAMPIONS - LADIES STABLEFORD', eligibility: 'Ladies' },
    { date: '2026-12-05', status: 'OPEN', available: 80, title: 'CHAMPIONS - STABLEFORD', eligibility: 'All' },
    { date: '2026-12-05', status: 'OPEN', available: 2, title: 'CHAMPIONS - PAR', eligibility: 'All' },
    { date: '2026-12-05', status: 'OPEN', available: 80, title: 'NORTH - STABLEFORD', eligibility: 'All' },
    { date: '2026-12-06', status: 'OPEN', available: 80, title: 'CHAMPIONS - MEDAL', eligibility: 'All' },
  ];
  const got = candidateEvents(events, { playDate: '2026-12-05', course: 'CHAMPIONS', groupSize: 4 }).map((e) => e.title);
  assert.deepEqual(got, ['CHAMPIONS - STABLEFORD', 'CHAMPIONS - MEMBER COURSE', 'CHAMPIONS - LADIES STABLEFORD']);
});

test('rows: whole group must fit, in window, earliest first, ladies last', () => {
  const rows = [
    { time: '7:04 am', free: 4, canBookGroup: true, ladies: true },
    { time: '7:12 am', free: 3, canBookGroup: true },
    { time: '7:20 am', free: 4, canBookGroup: true },
    { time: '6:50 am', free: 4, canBookGroup: true },
    { time: '9:30 am', free: 4, canBookGroup: true },
  ];
  const got = rankRows(rows, { from: '07:00', to: '09:00', groupSize: 4 }).map((r) => r.time);
  assert.deepEqual(got, ['7:20 am', '7:04 am']);
});

test('queue timing suggestion', () => {
  const runs = [
    { queue_join_at: 1000, queue_seen_at: 1001, queue_exit_at: 41_000, inside_before_release: 0, outcome: 'booked' },
    { queue_join_at: 1000, queue_seen_at: 1001, queue_exit_at: 61_000, inside_before_release: 0, outcome: 'booked' },
  ];
  assert.equal(suggestJoinSeconds(runs, 45).seconds, 55);
  assert.equal(suggestJoinSeconds([], 45).seconds, 45);
});
