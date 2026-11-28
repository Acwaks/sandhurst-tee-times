// The settings page: open http://localhost:3000 in your browser.
import express from 'express';
import { config, missingLoginSettings } from '../config.js';
import * as db from '../db.js';
import { MiClub, withBrowser } from '../miclub/client.js';
import { smsMe, smsConfigured } from '../sms.js';
import { suggestJoinSeconds, COURSES } from '../planner.js';
import { releaseFor, watchStatus, isRunning, tick } from '../scheduler.js';
import { fmtEpoch, fmtDate, zonedEpoch, zonedParts, addDays } from '../time.js';
import { layout, esc } from './views.js';

export function createServer() {
  const app = express();
  app.use(express.urlencoded({ extended: false }));

  if (config.uiPassword) {
    app.use((req, res, next) => {
      const [, b64] = (req.headers.authorization || '').split(' ');
      const [, pass] = Buffer.from(b64 || '', 'base64').toString().split(':');
      if (pass === config.uiPassword) return next();
      res.set('WWW-Authenticate', 'Basic realm="Tee Times"').status(401).send('Password required');
    });
  }

  const courseLabel = (c) => c.charAt(0) + c.slice(1).toLowerCase();
  const prefsText = (prefs) => prefs.map((p) => `${courseLabel(p.course)} ${p.from}–${p.to}`).join(', then ');
  const friendNames = (ids) => db.getFriends(ids).map((f) => esc(f.name)).join(', ') || 'just you';

  // ---------- dashboard
  app.get('/', (req, res) => {
    const settings = db.getSettings();
    const jobs = db.listJobs();
    const planned = jobs.filter((j) => j.kind === 'planned');
    const watches = jobs.filter((j) => j.kind === 'watch');
    const runs = db.listRuns(15);
    const missing = missingLoginSettings();

    const plannedRows = planned.map((j) => {
      const release = releaseFor(j, settings);
      return `<div class="card">
        <div class="row"><strong>${fmtDate(j.play_date)}</strong> ${j.practice ? '<span class="tag">practice</span>' : ''}
          <span class="status s-${j.status}">${isRunning(j.id) ? 'running now' : esc(j.status)}</span></div>
        <div>${esc(prefsText(j.prefs))}</div>
        <div class="muted">With ${friendNames(j.friend_ids)} · ${j.carts} cart(s) · ${j.prefer_comp ? 'comps preferred' : 'any event'}</div>
        <div class="muted">Sheet opens ${fmtEpoch(release)}</div>
        ${j.result ? `<div class="result">${esc(j.result)}</div>` : ''}
        <form method="post" action="/jobs/${j.id}/delete" class="inline" onsubmit="return confirm('Remove this booking request?')"><button class="link">Remove</button></form>
      </div>`;
    }).join('') || '<p class="muted">None yet.</p>';

    const watchRows = watches.map((j) => `<div class="card">
        <div class="row"><strong>${fmtDate(j.play_date)}</strong>
          <span class="status s-${j.status}">${esc(j.status)}</span></div>
        <div>${esc(prefsText(j.prefs))}</div>
        <div class="muted">With ${friendNames(j.friend_ids)} · ${j.carts} cart(s) · every ${j.interval_min} min${j.active_until ? ` · until ${fmtEpoch(j.active_until)}` : ''}</div>
        ${watchStatus.get(j.id) ? `<div class="muted">Last check ${esc(watchStatus.get(j.id))}</div>` : ''}
        ${j.result ? `<div class="result">${esc(j.result)}</div>` : ''}
        <div class="row">
          ${j.status === 'watching' ? `<form method="post" action="/jobs/${j.id}/mode" class="inline">
            <input type="hidden" name="mode" value="${j.mode === 'auto' ? 'notify' : 'auto'}">
            <button class="toggle ${j.mode}">${j.mode === 'auto' ? 'Auto-book: ON' : 'Notify only'}</button>
            <span class="muted small">tap to switch</span></form>
          <form method="post" action="/jobs/${j.id}/stop" class="inline"><button class="link">Stop</button></form>` : ''}
          <form method="post" action="/jobs/${j.id}/delete" class="inline"><button class="link">Remove</button></form>
        </div>
      </div>`).join('') || '<p class="muted">None yet.</p>';

    const runRows = runs.map((r) => `<tr><td><a href="/runs/${r.id}">${fmtEpoch(r.started_at)}</a></td><td>${esc(r.kind)}</td><td>${esc(r.outcome || (r.ended_at ? '' : 'in progress'))}</td></tr>`).join('');

    res.send(layout('Tee Times', `
      ${missing.length ? `<div class="warn">Add ${missing.join(' and ')} to your <code>.env</code> file, then restart the app.</div>` : ''}
      ${!smsConfigured() ? '<div class="note">Text messages are off until Twilio is set up in <code>.env</code>. Messages are shown in the run logs instead.</div>' : ''}
      <div class="actions">
        <a class="btn" href="/new?kind=planned">Book at sheet opening</a>
        <a class="btn alt" href="/new?kind=watch">Watch for cancellations</a>
      </div>
      <h2>Opening-night bookings</h2>${plannedRows}
      <h2>Cancellation watchers</h2>${watchRows}
      <h2>Recent activity</h2>
      ${runRows ? `<table>${runRows}</table>` : '<p class="muted">Nothing yet.</p>'}
    `));
  });

  // ---------- new job form
  app.get('/new', (req, res) => {
    const kind = req.query.kind === 'watch' ? 'watch' : 'planned';
    const today = zonedParts().date;
    const defDate = kind === 'watch' ? addDays(today, 1) : addDays(today, 5);
    const friends = db.listFriends();
    const courseOpts = (sel) => COURSES.map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${courseLabel(c)}</option>`).join('');
    res.send(layout(kind === 'watch' ? 'Watch for cancellations' : 'Book at sheet opening', `
      <form method="post" action="/jobs" class="form">
        <input type="hidden" name="kind" value="${kind}">
        <label>Date to play <input type="date" name="play_date" value="${defDate}" required></label>
        ${kind === 'planned' ? '<p class="muted small">The sheet for this date opens at 8pm, 5 days before. Leave the app running then.</p>' : ''}
        <fieldset><legend>Course and times</legend>
          <label>First choice course <select name="course1">${courseOpts('CHAMPIONS')}</select></label>
          <div class="two"><label>From <input type="time" name="from1" value="07:00" required></label>
          <label>To <input type="time" name="to1" value="09:00" required></label></div>
          <label class="check"><input type="checkbox" name="fallback" checked> If nothing fits, try the other course at the same times</label>
        </fieldset>
        <fieldset><legend>Playing partners</legend>
          ${friends.length ? friends.map((f) => `<label class="check"><input type="checkbox" name="friend" value="${f.id}"> ${esc(f.name)} <span class="muted">#${esc(f.member_no)}</span></label>`).join('')
            : '<p class="muted">No friends saved yet. <a href="/friends">Add them here</a>.</p>'}
          <p class="muted small">Up to 3. It only books a time with room for everyone.</p>
        </fieldset>
        <label>Carts <select name="carts"><option>0</option><option>1</option><option selected>2</option></select></label>
        <label class="check"><input type="checkbox" name="prefer_comp" checked> Prefer competition events when available</label>
        <label class="check"><input type="checkbox" name="avoid_ladies" checked> Avoid ladies' tee times where possible</label>
        ${kind === 'watch' ? `
          <label>When a spot opens up <select name="mode"><option value="auto">Book it automatically</option><option value="notify">Just text me</option></select></label>
          <label>Check every <select name="interval_min"><option>2</option><option selected>3</option><option>5</option><option>10</option></select> minutes</label>
          <label>Stop watching at <input type="datetime-local" name="active_until"></label>
          <p class="muted small">Leave blank to stop 30 minutes before your latest acceptable time.</p>` : ''}
        <label class="check"><input type="checkbox" name="practice"> Practice mode: do everything except press Confirm</label>
        ${kind === 'planned' ? '<label class="check"><input type="checkbox" name="practice_now"> Run the practice now (for a date that is already open), pretending the sheet opens in 3 minutes</label>' : ''}
        <button class="btn">Save</button>
      </form>`));
  });

  app.post('/jobs', (req, res) => {
    const b = req.body;
    const friendIds = [].concat(b.friend || []).slice(0, 3);
    const prefs = [{ course: b.course1, from: b.from1, to: b.to1 }];
    if (b.fallback) prefs.push({ course: COURSES.find((c) => c !== b.course1), from: b.from1, to: b.to1 });
    const job = {
      kind: b.kind === 'watch' ? 'watch' : 'planned', play_date: b.play_date, prefs, friend_ids: friendIds,
      carts: Number(b.carts || 0), prefer_comp: !!b.prefer_comp, avoid_ladies: !!b.avoid_ladies,
      practice: !!b.practice || !!b.practice_now, mode: b.mode === 'notify' ? 'notify' : 'auto',
      interval_min: Math.max(2, Number(b.interval_min || 3)),
    };
    if (job.kind === 'watch') {
      job.active_until = b.active_until
        ? zonedEpoch(b.active_until.slice(0, 10), b.active_until.slice(11, 16))
        : zonedEpoch(b.play_date, b.to1) - 30 * 60_000;
    }
    if (b.practice_now) job.release_override = Date.now() + 3 * 60_000;
    if (job.kind === 'planned' && !job.release_override && releaseFor(job) < Date.now()) {
      return res.send(layout('Already open', `<p>The sheet for ${fmtDate(b.play_date)} opened at ${fmtEpoch(releaseFor(job))}. Use a <a href="/new?kind=watch">cancellation watcher</a> instead, or tick "Run the practice now".</p>`));
    }
    db.createJob(job);
    tick();
    res.redirect('/');
  });

  app.post('/jobs/:id/mode', (req, res) => { db.setJobMode(req.params.id, req.body.mode === 'notify' ? 'notify' : 'auto'); res.redirect('/'); });
  app.post('/jobs/:id/stop', (req, res) => { db.setJobStatus(req.params.id, 'finished', 'Stopped by you'); res.redirect('/'); });
  app.post('/jobs/:id/delete', (req, res) => {
    if (isRunning(req.params.id)) return res.send(layout('Busy', '<p>That one is running right now. Try again in a few minutes.</p><a href="/">Back</a>'));
    db.deleteJob(req.params.id); res.redirect('/');
  });

  // ---------- friends
  app.get('/friends', (req, res) => {
    const rows = db.listFriends().map((f) => `<div class="card"><form method="post" action="/friends/${f.id}" class="form compact">
        <div class="two"><label>Name <input name="name" value="${esc(f.name)}" required></label>
        <label>Member no. <input name="member_no" value="${esc(f.member_no)}" required></label></div>
        <div class="two"><label>Mobile <input name="mobile" value="${esc(f.mobile || '')}" placeholder="04xx xxx xxx"></label>
        <label class="check"><input type="checkbox" name="sms" ${f.sms ? 'checked' : ''}> Text them when booked</label></div>
        <div class="row"><button class="btn small">Save</button>
        <button class="link" formaction="/friends/${f.id}/delete" onclick="return confirm('Remove ${esc(f.name)}?')">Remove</button></div>
      </form></div>`).join('');
    res.send(layout('Playing partners', `${rows}
      <h2>Add a partner</h2>
      <form method="post" action="/friends" class="form card">
        <div class="two"><label>Name (as on the tee sheet, e.g. "Smith, John") <input name="name" required></label>
        <label>Member no. <input name="member_no" required inputmode="numeric"></label></div>
        <div class="two"><label>Mobile <input name="mobile" placeholder="04xx xxx xxx"></label>
        <label class="check"><input type="checkbox" name="sms" checked> Text them when booked</label></div>
        <button class="btn">Add</button>
      </form>`));
  });
  app.post('/friends', (req, res) => { db.addFriend({ ...req.body, sms: !!req.body.sms }); res.redirect('/friends'); });
  app.post('/friends/:id', (req, res) => { db.updateFriend(req.params.id, { ...req.body, sms: !!req.body.sms }); res.redirect('/friends'); });
  app.post('/friends/:id/delete', (req, res) => { db.deleteFriend(req.params.id); res.redirect('/friends'); });

  // ---------- run log
  app.get('/runs/:id', (req, res) => {
    const r = db.getRun(req.params.id);
    if (!r) return res.status(404).send(layout('Not found', '<p>No such run.</p>'));
    const t = (x) => (x ? fmtEpoch(x, { seconds: true, ms: true }) : '–');
    res.send(layout(`Run ${r.id}`, `
      <p><strong>${esc(r.outcome || 'in progress')}</strong></p>
      ${r.release_at ? `<table>
        <tr><td>Sheet opening</td><td>${t(r.release_at)}</td></tr>
        <tr><td>Joined</td><td>${t(r.queue_join_at)}</td></tr>
        <tr><td>Queue seen</td><td>${t(r.queue_seen_at)}</td></tr>
        <tr><td>Through queue</td><td>${t(r.queue_exit_at)}</td></tr>
        <tr><td>In before opening?</td><td>${r.inside_before_release == null ? '–' : r.inside_before_release ? 'yes' : 'no'}</td></tr>
        <tr><td>Re-queued after opening?</td><td>${r.requeued_after_release == null ? '–' : r.requeued_after_release ? 'yes (behaviour B)' : 'no (behaviour A)'}</td></tr>
        <tr><td>Booked at</td><td>${t(r.booked_at)}</td></tr></table>` : ''}
      <h2>Log</h2><pre>${esc(r.log || '')}</pre>
      ${!r.ended_at ? '<script>setTimeout(()=>location.reload(),3000)</script>' : ''}`));
  });

  // ---------- settings and tools
  app.get('/settings', (req, res) => {
    const s = db.getSettings();
    const sug = suggestJoinSeconds(db.openingRuns(), Number(s.queue_join_seconds));
    res.send(layout('Settings', `
      <form method="post" action="/settings" class="form card">
        <div class="two"><label>Sheet opens (days before) <input type="number" name="release_days_before" value="${esc(s.release_days_before)}" min="1" max="30"></label>
        <label>at <input type="time" name="release_time" value="${esc(s.release_time)}"></label></div>
        <label>Join the queue this many seconds before opening <input type="number" name="queue_join_seconds" value="${esc(s.queue_join_seconds)}" min="0" max="900"></label>
        <p class="muted small">Suggestion from past nights: <strong>${sug.seconds}s</strong>. ${esc(sug.reason)}</p>
        <label>Log in this many minutes before opening <input type="number" name="prep_minutes" value="${esc(s.prep_minutes)}" min="3" max="30"></label>
        <button class="btn">Save</button>
      </form>
      <h2>Checks</h2>
      <div class="card">
        <form method="post" action="/tools/check" class="inline"><button class="btn alt">Test login and read the event list</button></form>
        <form method="post" action="/tools/sms" class="inline"><button class="btn alt">Send me a test text</button></form>
      </div>`));
  });
  app.post('/settings', (req, res) => {
    for (const k of Object.keys(db.DEFAULT_SETTINGS)) if (req.body[k] != null && req.body[k] !== '') db.saveSetting(k, req.body[k]);
    res.redirect('/settings');
  });

  app.post('/tools/sms', async (req, res) => {
    const lines = [];
    const r = await smsMe('Test from your tee time app. Texts are working.', (m) => lines.push(m));
    res.send(layout('Test text', `<p>${r.ok ? 'Sent.' : `Not sent: ${esc(r.error)}`}</p><pre>${esc(lines.join('\n'))}</pre><a href="/settings">Back</a>`));
  });

  app.post('/tools/check', async (req, res) => {
    const lines = [];
    const log = (m) => lines.push(m);
    let events = [];
    let rows = [];
    try {
      await withBrowser(async () => {
        const mc = new MiClub({ log });
        await mc.open();
        try {
          await mc.ensureLoggedIn();
          log('Logged in and reached the event list');
          events = await mc.readEventList();
          log(`Read ${events.length} events`);
          const firstOpen = events.find((e) => e.status === 'OPEN' && e.href && !/closed|entry form/i.test(e.title));
          if (firstOpen) {
            await mc.openEvent(firstOpen);
            rows = (await mc.readTeeSheet()).map((r) => ({ ...r, event: firstOpen.title, date: firstOpen.date }));
            log(`Read ${rows.length} tee times from ${firstOpen.title} (${firstOpen.date})`);
          }
          await mc.dump('check');
        } finally { await mc.close(); }
      });
    } catch (err) { log(`Problem: ${err.message}`); }
    const evTable = events.map((e) => `<tr><td>${esc(e.date || e.dateLabel || '?')}</td><td>${esc(e.status)}</td><td>${e.available ?? ''}</td><td>${esc(e.title)}<div class="muted small">${esc(e.description)}${e.eligibility ? ` · ${esc(e.eligibility)}` : ''}${e.href ? '' : ' · no link'}</div></td></tr>`).join('');
    const rowTable = rows.slice(0, 40).map((r) => `<tr><td>${esc(r.time)}</td><td>${esc(r.tee)}</td><td>${r.free} free</td><td>${r.canBookGroup ? 'Book Group' : ''}</td></tr>`).join('');
    res.send(layout('Site check', `<pre>${esc(lines.join('\n'))}</pre>
      <h2>Events found</h2><table>${evTable || '<tr><td>None</td></tr>'}</table>
      ${rows.length ? `<h2>Tee times read (${esc(rows[0].event)})</h2><table>${rowTable}</table>` : ''}
      <p><a href="/settings">Back</a></p>`));
  });

  return app;
}
