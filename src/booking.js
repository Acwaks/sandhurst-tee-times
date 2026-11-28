// The booking flows: the 8pm opening run, a single cancellation-watch check,
// and the shared "try to book this tee time" step.
import { config } from './config.js';
import * as db from './db.js';
import { MiClub, PATHS, withBrowser } from './miclub/client.js';
import { candidateEvents, rankRows, expandPrefs } from './planner.js';
import { releaseEpoch, sleepUntil, sleep, fmtEpoch, fmtDate, fmtMinutes, zonedParts, parseClock } from './time.js';
import { sendSms, smsMe } from './sms.js';

function makeLogger(runId) {
  const lines = [];
  const log = (msg) => {
    const line = `${fmtEpoch(Date.now(), { seconds: true, ms: true })}  ${msg}`;
    lines.push(line);
    console.log(runId ? `[run ${runId}] ${line}` : line);
    if (runId) db.updateRun(runId, { log: lines.join('\n') });
  };
  log.lines = lines;
  return log;
}

const surnameOf = (name) => (name.includes(',') ? name.split(',')[0] : name.trim().split(/\s+/).pop()).trim().toLowerCase();
const firstNameOf = (name) => (name.includes(',') ? name.split(',')[1] || name : name.split(/\s+/)[0]).trim();
const courseName = (c) => c.charAt(0) + c.slice(1).toLowerCase();

/** True if a tee-sheet row already has you in it. */
function rowHasMe(row) {
  if (!config.myName) return false;
  const t = row.text.toLowerCase();
  const [sur, first] = config.myName.split(',').map((s) => s.trim().toLowerCase());
  return t.includes(sur) && (!first || t.includes(first));
}

/**
 * Tries the events/tee times that suit the job, best first, until one books.
 * Returns {status: 'booked'|'practice'|'none'|'failed', ...}.
 */
export async function bookBest(mc, { job, friends, prefs, events, log, deadline, onQueue, currentEvent }) {
  const groupSize = friends.length + 1;
  const tried = new Set();
  let fallback = null;
  let lastReason = 'No tee time in your window had room for the whole group';
  const minMinutes = minBookableMinutes(job.play_date);

  const attemptEvent = async (ev, pref, onlyRow) => {
    for (;;) {
      if (Date.now() > deadline) return { status: 'failed', reason: 'Ran out of time' };
      if (currentEvent?.title !== ev.title || !onlyRow) {
        await mc.openEvent(ev, { onQueue });
        currentEvent = ev;
      }
      const rows = (await mc.readTeeSheet()).filter((r) => r.minutes >= minMinutes);
      const ranked = rankRows(rows, { ...pref, groupSize, avoidLadies: !!job.avoid_ladies })
        .filter((r) => !tried.has(`${ev.title}|${r.time}`))
        .filter((r) => !onlyRow || r.time === onlyRow.time);
      const row = ranked.find((r) => !(job.avoid_ladies && r.ladies)) || (onlyRow ? ranked[0] : null);
      if (!row) {
        const ladiesRow = ranked.find((r) => r.ladies);
        if (ladiesRow && !fallback) fallback = { ev, pref, row: ladiesRow };
        return { status: 'none' };
      }
      log(`Trying ${ev.title} at ${row.time} (${row.tee || 'tee'}, ${row.free} free)`);
      const res = await attemptRow(mc, { ev, row, job, friends, log });
      if (res.status === 'booked' || res.status === 'practice') return res;
      if (res.notOpenYet) {
        lastReason = res.reason;
        log('Bookings not open yet; reloading in 1 second');
        await sleep(1000);
        currentEvent = null;
        continue; // same event, re-read the sheet
      }
      tried.add(`${ev.title}|${row.time}`);
      lastReason = res.reason;
      currentEvent = null; // page has moved on; reload the sheet
      if (onlyRow) return res;
    }
  };

  for (const pref of prefs) {
    const evs = candidateEvents(events, {
      playDate: job.play_date, course: pref.course, groupSize,
      preferComp: !!job.prefer_comp, avoidLadies: !!job.avoid_ladies, statusOk: ['OPEN'],
    });
    if (!evs.length) log(`No open ${courseName(pref.course)} event on ${fmtDate(job.play_date)}`);
    for (const ev of evs) {
      const res = await attemptEvent(ev, pref);
      if (res.status === 'booked' || res.status === 'practice') return res;
      if (res.status === 'failed' && res.reason === 'Ran out of time') return res;
    }
  }
  if (fallback) {
    log(`Only ladies' tee times fit; trying ${fallback.ev.title} at ${fallback.row.time}`);
    const res = await attemptEvent(fallback.ev, fallback.pref, fallback.row);
    if (res.status === 'booked' || res.status === 'practice') return res;
  }
  return { status: 'none', reason: lastReason };
}

/** Earliest tee time worth booking: if it's for today, at least 30 minutes away. */
function minBookableMinutes(playDate) {
  const now = zonedParts();
  if (now.date !== playDate) return 0;
  return parseClock(now.time.slice(0, 5)) + 30;
}

/** Book Group on one row, add friends, 18 holes, carts, then Confirm (or Cancel in practice mode). */
export async function attemptRow(mc, { ev, row, job, friends, log }) {
  const start = await mc.startGroupBooking(row);
  if (!start.ok) {
    const notOpenYet = /not (yet )?open|opens? at|locked|not available until|unable to book.*until/i.test(start.reason || '');
    log(`Couldn't open booking: ${start.reason}`);
    return { status: 'failed', reason: start.reason, notOpenYet, requeued: start.requeued };
  }
  const info = await mc.bookingInfo();
  log(`Booking page open, spot held${info.countdown ? ` (${info.countdown}s left)` : ''}; ${info.empty} empty player box(es)`);
  try {
    if (info.empty < friends.length) throw new Error(`Only ${info.empty} spot(s) left; need ${friends.length} for your partners`);
    const added = [];
    for (const f of friends) added.push(await mc.addPlayer(f));
    await mc.chooseHoles(18);
    const carts = await mc.chooseCarts(Number(job.carts || 0));
    const summary = { ev, row, added, carts };
    if (job.practice) {
      log('Practice mode: everything filled in; cancelling instead of confirming');
      await mc.dump('practice-ready-to-confirm');
      await mc.cancelBooking();
      return { status: 'practice', ...summary };
    }
    const conf = await mc.confirmBooking();
    if (!conf.ok) {
      await mc.dump('confirm-failed');
      return { status: 'failed', reason: conf.reason };
    }
    log(`Confirmed${conf.message ? `: ${conf.message}` : ''}`);
    const verified = await verifyBooking(mc, { ev, row, friends, log });
    return { status: 'booked', verified, ...summary };
  } catch (err) {
    log(`Problem while filling in the booking: ${err.message}. Releasing the spot.`);
    await mc.cancelBooking();
    return { status: 'failed', reason: err.message };
  }
}

async function verifyBooking(mc, { ev, row, friends, log }) {
  try {
    await mc.openEvent(ev);
    const rows = await mc.readTeeSheet();
    const r = rows.find((x) => x.time === row.time && x.tee === row.tee) || rows.find((x) => x.time === row.time);
    const text = (r?.text || '').toLowerCase();
    const ok = friends.every((f) => text.includes(surnameOf(f.name))) && (!config.myName || rowHasMe(r));
    log(ok ? 'Checked the tee sheet: booking is there' : 'Could not see all names on the tee sheet; please check');
    return ok;
  } catch (err) {
    log(`Could not re-check the tee sheet: ${err.message}`);
    return false;
  }
}

/** Sends the result texts. */
async function announce(result, { job, friends, log }) {
  const when = `${fmtDate(job.play_date)} ${fmtMinutes(result.row.minutes)}`;
  const course = courseName(result.ev.course || result.ev.title.split(' - ')[0]);
  const names = ['you', ...friends.map((f) => firstNameOf(f.name))].join(', ');
  const cartText = result.carts ? `, ${result.carts} cart${result.carts > 1 ? 's' : ''}` : '';
  if (result.status === 'practice') {
    await smsMe(`[Practice] Would have booked ${when}, ${course} (${result.ev.title}), ${result.row.tee}. Players: ${names}${cartText}. Nothing was booked.`, log);
    return;
  }
  const check = result.verified ? '' : ' Please double-check the tee sheet.';
  await smsMe(`Booked: ${when}, ${course} - ${result.ev.title.split(' - ').slice(1).join(' - ')}, ${result.row.tee}. Players: ${names}${cartText}.${check}`, log);
  const me = config.myName ? firstNameOf(config.myName) : 'your mate';
  for (const f of friends) {
    if (f.sms && f.mobile) {
      await sendSms(f.mobile, `Hi ${firstNameOf(f.name)}, golf is booked: ${when} on the ${course} course (${result.row.tee}), 18 holes. Booked by ${me}.`, log);
    }
  }
}

/** The 8pm opening run for a planned booking. */
export async function runPlanned(job) {
  const settings = db.getSettings();
  const runId = db.startRun(job.id, 'planned');
  const log = makeLogger(runId);
  const friends = db.getFriends(job.friend_ids);
  const prefs = expandPrefs(job.prefs);
  const release = job.release_override || releaseEpoch(job.play_date, {
    daysBefore: Number(settings.release_days_before), time: settings.release_time,
  });
  db.updateRun(runId, { release_at: release });
  db.setJobStatus(job.id, 'running');
  log(`${job.practice ? 'PRACTICE run' : 'Booking run'} for ${fmtDate(job.play_date)}; sheet opens ${fmtEpoch(release, { seconds: true })}`);
  log(`Group: you + ${friends.map((f) => f.name).join(', ') || 'nobody'}; carts: ${job.carts}`);

  let outcome = 'failed', result = null;
  try {
    result = await withBrowser(async () => {
      const mc = new MiClub({ log });
      await mc.open();
      try {
        return await openingSequence(mc, { job, friends, prefs, release, settings, runId, log });
      } finally {
        await mc.close();
      }
    });
    outcome = result.status === 'booked' ? `booked ${result.ev.title} ${result.row.time}` : result.status === 'practice' ? `practice ok ${result.row.time}` : `not booked: ${result.reason}`;
    if (result.status === 'booked' || result.status === 'practice') {
      db.setJobStatus(job.id, 'done', `${result.status === 'practice' ? 'Practice: would book' : 'Booked'} ${result.ev.title} at ${result.row.time}`);
      await announce(result, { job, friends, log });
    } else {
      db.setJobStatus(job.id, 'failed', result.reason);
      await smsMe(`Couldn't book ${fmtDate(job.play_date)}: ${result.reason}. Details are in the app.`, log);
    }
  } catch (err) {
    log(`Error: ${err.message}`);
    outcome = `error: ${err.message}`;
    db.setJobStatus(job.id, 'failed', err.message);
    await smsMe(`Tee time booking for ${fmtDate(job.play_date)} hit a problem: ${err.message}`, log);
  }
  db.updateRun(runId, { ended_at: Date.now(), outcome });
  return result;
}

async function openingSequence(mc, { job, friends, prefs, release, settings, runId, log }) {
  // 1. Log in early and check the clock and the events.
  await mc.ensureLoggedIn();
  log('Logged in');
  const offset = await mc.serverClockOffset();
  const now = () => Date.now() + offset;
  log(offset ? `Club server clock is ${offset > 0 ? 'ahead' : 'behind'} this computer by ${Math.abs(offset)}ms; using the club's time` : 'Computer clock matches the club server');

  let events = await mc.readEventList();
  const dayEvents = events.filter((e) => e.date === job.play_date);
  log(`Events on ${fmtDate(job.play_date)}: ${dayEvents.map((e) => `${e.title} [${e.status}]`).join('; ') || 'none found'}`);
  const firstChoice = prefs.flatMap((p) => candidateEvents(events, {
    playDate: job.play_date, course: p.course, groupSize: friends.length + 1,
    preferComp: !!job.prefer_comp, avoidLadies: !!job.avoid_ladies, statusOk: ['OPEN', 'LOCKED'],
  }))[0];

  // 2. Join the queue at the chosen moment.
  const joinAt = release - Number(settings.queue_join_seconds) * 1000;
  if (now() < joinAt) {
    log(`Waiting to join at ${fmtEpoch(joinAt - offset, { seconds: true })} (${settings.queue_join_seconds}s before opening)`);
    // Keep the session warm with one quiet page view a few minutes before.
    const warmAt = joinAt - 3 * 60_000;
    if (now() < warmAt) { await sleepUntil(warmAt, now); await mc.ensureLoggedIn().catch(() => {}); }
    await sleepUntil(joinAt, now);
  }
  db.updateRun(runId, { queue_join_at: Date.now() });
  const target = firstChoice?.href || PATHS.eventList;
  log(`Joining: opening ${firstChoice?.href ? `the ${firstChoice.title} tee sheet` : 'the event list'}`);
  const onQueue = (t) => db.updateRun(runId, { queue_seen_at: t });
  await mc.visit(target, ['eventlist', 'teesheet'], { onQueue, timeoutMs: 20 * 60_000 });
  db.updateRun(runId, { queue_exit_at: Date.now() });
  const early = now() < release;
  db.updateRun(runId, { inside_before_release: early });
  log(early ? `Through to the booking pages ${Math.round((release - now()) / 1000)}s before opening` : 'Through to the booking pages after opening time');

  // 3. If we're in early, wait for opening, then reload and see whether we're kept in (A) or re-queued (B).
  if (early) {
    await sleepUntil(release + 250, now);
    let requeued = false;
    await mc.visit(PATHS.eventList, ['eventlist'], { onQueue: () => { requeued = true; onQueue(Date.now()); } });
    db.updateRun(runId, { requeued_after_release: requeued });
    log(requeued ? 'Sent back to the queue after 8pm (behaviour B)' : 'Still in after 8pm without re-queueing (behaviour A)');
  } else {
    await mc.visit(PATHS.eventList, ['eventlist'], { onQueue });
  }

  // 4. Wait for the day to show OPEN (allowing a few seconds of clock difference).
  const openDeadline = Date.now() + 45_000;
  for (;;) {
    events = await mc.readEventList();
    const anyOpen = events.some((e) => e.date === job.play_date && e.status === 'OPEN');
    if (anyOpen) break;
    if (Date.now() > openDeadline) return { status: 'none', reason: `Events for ${fmtDate(job.play_date)} never showed as OPEN` };
    await sleep(1500);
    await mc.visit(PATHS.eventList, ['eventlist'], { onQueue });
  }

  // 5. Book.
  const res = await bookBest(mc, { job, friends, prefs, events, log, deadline: Date.now() + 5 * 60_000, onQueue });
  if (res.status === 'booked') db.updateRun(runId, { booked_at: Date.now() });
  return res;
}

/** One cancellation-watch check. Returns a short status line. */
export async function watchCheck(job) {
  const friends = db.getFriends(job.friend_ids);
  const prefs = expandPrefs(job.prefs);
  const quiet = [];
  const log = (m) => { quiet.push(m); console.log(`[watch ${job.id}] ${m}`); };

  return withBrowser(async () => {
    const mc = new MiClub({ log });
    await mc.open();
    try {
      await mc.ensureLoggedIn();
      const events = await mc.readEventList();
      const groupSize = friends.length + 1;
      const minMinutes = minBookableMinutes(job.play_date);
      let best = null;
      outer: for (const pref of prefs) {
        for (const ev of candidateEvents(events, { playDate: job.play_date, course: pref.course, groupSize, preferComp: !!job.prefer_comp, avoidLadies: !!job.avoid_ladies })) {
          await mc.openEvent(ev);
          const rows = await mc.readTeeSheet();
          const mine = rows.find(rowHasMe);
          if (mine) return { done: true, line: `You're already booked: ${ev.title} at ${mine.time}` };
          const ranked = rankRows(rows.filter((r) => r.minutes >= minMinutes), { ...pref, groupSize, avoidLadies: !!job.avoid_ladies });
          const pick = ranked.find((r) => !(job.avoid_ladies && r.ladies));
          if (pick) { best = { ev, row: pick, pref }; break outer; }
          if (!best && ranked[0]) best = { ev, row: ranked[0], pref, ladies: true };
        }
      }
      if (!best) return { line: 'Nothing suitable yet' };

      const desc = `${fmtDate(job.play_date)} ${best.row.time}, ${courseName(best.ev.course || best.ev.title.split(' - ')[0])} (${best.row.free} spots${best.ladies ? ", ladies' time" : ''})`;
      if (job.mode === 'notify') {
        if (db.markNotified(job.id, `${best.ev.title}|${best.row.time}`)) {
          await smsMe(`Tee time free: ${desc}. Book it here: ${best.ev.href || config.baseUrl + PATHS.eventList}`, log);
          return { line: `Texted you about ${desc}` };
        }
        return { line: `Still free (already texted): ${desc}` };
      }

      // Auto-book: write a full run record for this attempt.
      const runId = db.startRun(job.id, 'watch');
      const runLog = makeLogger(runId);
      quiet.forEach((l) => runLog(l));
      mc.log = runLog;
      const res = await bookBest(mc, { job, friends, prefs: [best.pref], events, log: runLog, deadline: Date.now() + 3 * 60_000 });
      db.updateRun(runId, { ended_at: Date.now(), outcome: res.status === 'booked' ? `booked ${res.ev.title} ${res.row.time}` : `${res.status}: ${res.reason || ''}`, booked_at: res.status === 'booked' ? Date.now() : null });
      if (res.status === 'booked' || res.status === 'practice') {
        await announce(res, { job, friends, log: runLog });
        return { done: true, line: `${res.status === 'practice' ? 'Practice: would book' : 'Booked'} ${res.ev.title} at ${res.row.time}` };
      }
      return { line: `Tried ${desc} but it didn't work: ${res.reason}` };
    } finally {
      await mc.close();
    }
  });
}
