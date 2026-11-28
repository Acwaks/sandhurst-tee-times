// Drives the MiClub members site in a real Chrome browser, the same way you
// would: log in, read the event list, open a tee sheet, Book Group, add
// players, choose carts, Confirm. One browser, one session, normal page loads.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { config, DATA_DIR } from '../config.js';
import { resolveDayLabel, parseClock, sleep } from '../time.js';
import * as pageFns from './page-functions.js';

export const PATHS = {
  login: '/security/login.msp',
  eventList: '/views/members/booking/eventList.xhtml',
};

const DEBUG_DIR = path.join(DATA_DIR, 'debug');

// Only one browser session at a time (they share a saved login profile).
let chain = Promise.resolve();
export function withBrowser(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

export class MiClub {
  constructor({ log = console.log, headless = config.headless } = {}) {
    this.log = log;
    this.headless = headless;
    this.lastDialog = null;
  }

  url(p) { return p.startsWith('http') ? p : config.baseUrl + p; }

  async open() {
    this.context = await chromium.launchPersistentContext(path.join(DATA_DIR, 'browser-profile'), {
      headless: this.headless,
      viewport: { width: 1400, height: 1000 },
      locale: 'en-AU',
      timezoneId: config.timeZone,
    });
    this.page = this.context.pages()[0] || (await this.context.newPage());
    this.page.setDefaultTimeout(15_000);
    this.page.on('dialog', async (d) => {
      this.lastDialog = d.message();
      this.log(`Site pop-up: "${d.message()}"`);
      await d.accept().catch(() => {});
    });
  }

  async close() {
    await this.context?.close().catch(() => {});
  }

  /** What sort of page we're on: login | queue | eventlist | teesheet | booking | unknown */
  async kind() {
    return this.page.evaluate(pageFns.classifyPage);
  }

  async bodyText(max = 4000) {
    return (await this.page.evaluate(() => document.body?.innerText || '').catch(() => '')).slice(0, max);
  }

  /** Saves a screenshot and the page HTML to data/debug for troubleshooting. */
  async dump(label) {
    try {
      fs.mkdirSync(DEBUG_DIR, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const base = path.join(DEBUG_DIR, `${stamp}-${label.replace(/[^a-z0-9-]+/gi, '_')}`);
      await this.page.screenshot({ path: `${base}.png`, fullPage: true }).catch(() => {});
      fs.writeFileSync(`${base}.html`, await this.page.content().catch(() => ''));
      this.log(`Saved page snapshot: data/debug/${path.basename(base)}.png`);
    } catch { /* never let debugging break a booking */ }
  }

  async submitLogin() {
    if (!config.username || !config.password) throw new Error('MICLUB_USERNAME / MICLUB_PASSWORD are not set in .env');
    const page = this.page;
    const pw = page.locator('input[type=password]:visible').first();
    const form = pw.locator('xpath=ancestor::form[1]');
    let user = form.locator('input[type=text]:visible, input[type=email]:visible, input:not([type]):visible').first();
    if (!(await user.count())) user = page.locator('input[type=text]:visible, input[type=email]:visible').first();
    this.log('Logging in');
    await user.fill(config.username);
    await pw.fill(config.password);
    const before = page.url();
    await pw.press('Enter');
    await page.waitForURL((u) => u.toString() !== before, { timeout: 20_000 }).catch(() => {});
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  /**
   * Waits until the page is one of readyKinds, logging in or sitting in the
   * queue as needed. Never refreshes the queue page unless it has been frozen
   * for 2 minutes, so we keep our place in line.
   */
  async settle(readyKinds, { timeoutMs = 15 * 60_000, onQueue, retryUrl } = {}) {
    const start = Date.now();
    let queueSeenAt = null, triedLogin = false, otherSince = null;
    let lastQueueText = '', lastQueueChange = Date.now();
    while (Date.now() - start < timeoutMs) {
      let k;
      try { k = await this.kind(); } catch { await sleep(300); continue; } // mid-navigation
      if (readyKinds.includes(k)) return { kind: k, queueSeenAt, readyAt: Date.now() };
      if (k === 'login') {
        if (triedLogin) {
          await this.dump('login-failed');
          throw new Error('Login failed. Check MICLUB_USERNAME and MICLUB_PASSWORD in .env');
        }
        triedLogin = true;
        await this.submitLogin();
        if (retryUrl && (await this.kind().catch(() => '')) !== 'queue') {
          await this.page.goto(retryUrl, { waitUntil: 'domcontentloaded' });
        }
        continue;
      }
      if (k === 'queue') {
        if (!queueSeenAt) {
          queueSeenAt = Date.now();
          this.log(`In the waiting lobby (${this.page.url()})`);
          onQueue?.(queueSeenAt);
          await this.dump('queue-lobby');
        }
        const text = await this.bodyText(600);
        if (text !== lastQueueText) {
          const line = text.split('\n').find((l) => /position|ahead|wait|minute|second|%/i.test(l));
          if (line) this.log(`Lobby: ${line.trim()}`);
          lastQueueText = text;
          lastQueueChange = Date.now();
        } else if (Date.now() - lastQueueChange > 120_000) {
          this.log('Lobby page has not changed for 2 minutes; refreshing it once');
          await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
          lastQueueChange = Date.now();
        }
        await sleep(1000);
        continue;
      }
      otherSince ??= Date.now();
      if (Date.now() - otherSince > 15_000) {
        await this.dump(`unexpected-${k}`);
        throw new Error(`Expected ${readyKinds.join('/')} but found a "${k}" page at ${this.page.url()}`);
      }
      await sleep(300);
    }
    throw new Error('Timed out waiting for the page');
  }

  async visit(p, readyKinds, opts = {}) {
    const url = this.url(p);
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    return this.settle(readyKinds, { ...opts, retryUrl: url });
  }

  /** Visits the event list (logging in if needed). */
  async ensureLoggedIn() {
    return this.visit(PATHS.eventList, ['eventlist']);
  }

  /** Reads every event on the event list page. */
  async readEventList() {
    const raw = await this.page.evaluate(pageFns.extractEvents);
    return raw.map((e) => ({ ...e, date: e.dateLabel ? resolveDayLabel(e.dateLabel) : null }));
  }

  /** Opens an event's tee sheet. */
  async openEvent(ev, opts = {}) {
    if (ev.href) return this.visit(ev.href, ['teesheet'], opts);
    // No direct link on the list (e.g. still LOCKED): click the event title instead.
    await this.visit(PATHS.eventList, ['eventlist'], opts);
    const events = await this.readEventList();
    const same = events.find((e) => e.title === ev.title && e.date === ev.date);
    if (!same) throw new Error(`Event "${ev.title}" not found on the event list`);
    const row = this.page.locator(`[data-tt-event="${same.index}"]`);
    await row.getByText(same.title, { exact: true }).first().click();
    return this.settle(['teesheet'], opts);
  }

  /** Reads every tee time on the open tee sheet. */
  async readTeeSheet() {
    const rows = await this.page.evaluate(pageFns.extractTeeRows);
    return rows.map((r) => ({ ...r, minutes: parseClock(r.time) }));
  }

  /** Returns any visible error / info message, or a pop-up seen since `since`. */
  async visibleMessage() {
    if (this.lastDialog) { const m = this.lastDialog; this.lastDialog = null; return m; }
    return this.page.evaluate(pageFns.findMessage).catch(() => null);
  }

  /**
   * Clicks BOOK GROUP on a row. Returns {ok:true} when the booking page opens
   * (which holds your spot for a couple of minutes), otherwise {ok:false, reason}.
   */
  async startGroupBooking(row, { onQueue } = {}) {
    this.lastDialog = null;
    const before = await this.bodyText(20000);
    await this.page.locator(`[data-tt-bg="${row.index}"]`).first().click();
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      let k;
      try { k = await this.kind(); } catch { await sleep(200); continue; }
      if (k === 'booking') return { ok: true };
      if (k === 'queue') {
        const r = await this.settle(['booking', 'teesheet', 'eventlist'], { onQueue });
        return r.kind === 'booking' ? { ok: true, queued: true } : { ok: false, requeued: true, reason: 'Sent back through the queue' };
      }
      const msg = await this.visibleMessage();
      if (msg && !before.includes(msg)) return { ok: false, reason: msg };
      await sleep(250);
    }
    await this.dump('book-group-no-result');
    return { ok: false, reason: 'The booking page did not open' };
  }

  /** On the booking page: how many empty player boxes, and the hold countdown. */
  async bookingInfo() {
    return this.page.evaluate(pageFns.markPlayerInputs);
  }

  async addPlayer(friend) {
    const page = this.page;
    const info = await this.bookingInfo();
    if (info.empty < 1) throw new Error('No empty player spot left on this booking');
    const input = page.locator('[data-tt-player="0"]');
    const option = page.locator(':is(li,tr,td,div,span,a):visible', { hasText: `[${friend.member_no}]` }).last();

    const search = async (text) => {
      await input.click();
      await input.fill('');
      await input.pressSequentially(text, { delay: 90 });
      return option.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false);
    };

    let found = await search(friend.member_no);
    if (!found) {
      // Fall back to searching by surname, still matching on member number.
      const surname = friend.name.includes(',') ? friend.name.split(',')[0] : friend.name.trim().split(/\s+/).pop();
      found = await search(surname);
    }
    if (!found) {
      await this.dump('player-search');
      throw new Error(`Couldn't find ${friend.name} [${friend.member_no}] in the member search`);
    }
    const label = (await option.innerText()).trim();
    await option.click();
    await sleep(700);
    const after = await this.bookingInfo();
    if (after.empty !== info.empty - 1) {
      await this.dump('player-not-added');
      throw new Error(`Picked "${label}" but the player box didn't fill`);
    }
    this.log(`Added ${label}`);
    return label;
  }

  async chooseHoles(holes = 18) {
    const btn = this.page.getByText(`${holes} Holes`, { exact: true }).locator('visible=true').first();
    if (await btn.count()) await btn.click();
  }

  async chooseCarts(n) {
    const page = this.page;
    let found = await page.evaluate(pageFns.markCartSelect);
    if (!found) {
      const equip = page.getByText(/^equipment$/i).locator('visible=true').first();
      if (await equip.count()) { await equip.click(); await sleep(800); }
      found = await page.evaluate(pageFns.markCartSelect);
    }
    if (!found) {
      if (n > 0) { await this.dump('cart-select'); throw new Error('Could not find the cart option'); }
      return 0;
    }
    const select = page.locator('[data-tt-cart]');
    const options = await select.evaluate((s) => [...s.options].map((o) => ({ v: o.value, t: o.text.trim() })));
    const numeric = options.map((o) => ({ ...o, n: Number(o.t) })).filter((o) => Number.isFinite(o.n));
    let pick = numeric.find((o) => o.n === n);
    if (!pick && numeric.length) {
      pick = numeric.reduce((a, b) => (Math.abs(b.n - n) < Math.abs(a.n - n) ? b : a));
      this.log(`Cart count ${n} not offered; using ${pick.n}`);
    }
    if (pick) await select.selectOption(pick.v);
    return pick ? pick.n : 0;
  }

  async confirmBooking() {
    const page = this.page;
    this.lastDialog = null;
    const btn = page.getByRole('button', { name: /confirm booking/i }).or(page.getByText('Confirm Booking', { exact: true })).first();
    await btn.click();
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      let k;
      try { k = await this.kind(); } catch { await sleep(250); continue; }
      if (k !== 'booking') return { ok: true, landed: k, message: await this.visibleMessage() };
      const msg = await this.visibleMessage();
      if (msg) return { ok: false, reason: msg };
      await sleep(300);
    }
    await this.dump('confirm-no-result');
    return { ok: false, reason: 'No response after pressing Confirm Booking' };
  }

  async cancelBooking() {
    const page = this.page;
    const btn = page.getByRole('button', { name: /^cancel$/i }).or(page.getByText('Cancel', { exact: true })).first();
    if (await btn.count()) {
      await btn.click().catch(() => {});
      await sleep(1500);
    }
  }

  /**
   * Estimates how far this computer's clock is from the club's server clock
   * using the server's Date header (a handful of light requests).
   * Returns milliseconds to ADD to Date.now() to get server time.
   */
  async serverClockOffset() {
    let lo = -Infinity, hi = Infinity;
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      const res = await this.context.request.head(this.url(PATHS.login)).catch(() => null);
      const t1 = Date.now();
      const d = res && Date.parse(res.headers().date || '');
      if (d) {
        lo = Math.max(lo, d - t1);          // server time is at least d by t1
        hi = Math.min(hi, d + 1000 - t0);   // and less than d+1s at t0
      }
      await sleep(230);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return 0;
    const offset = Math.round((lo + hi) / 2);
    return Math.abs(offset) > 300 && Math.abs(offset) < 5 * 60_000 ? offset : 0;
  }
}
