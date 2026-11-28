// Functions that run INSIDE the club's web page (via page.evaluate) to read it.
// They find things by their visible words and on-screen position rather than
// hidden page structure, so small layout changes on the site don't break them.
// Each must be self-contained: no references to anything outside the function.

export function classifyPage() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const text = document.body ? document.body.innerText : '';
  if (/confirm booking/i.test(text) && /player\s*\d/i.test(text)) return 'booking';
  if ([...document.querySelectorAll('input[type=password]')].some(vis)) return 'login';
  if (/\bbook (me|group)\b/i.test(text) || /\d{1,2}:\d{2}\s*(am|pm)\s*\n?\s*\d+(st|nd|rd|th) Tee/i.test(text)) return 'teesheet';
  if (/\b(OPEN|LOCKED|CLOSED)\b\s*\n?\s*\d+\s+Available/.test(text)) return 'eventlist';
  if (/\b(queue|queued|waiting room|lobby|your position|place in line|you are now in line)\b/i.test(text)) return 'queue';
  return 'unknown';
}

export function extractEvents() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const all = [...document.body.querySelectorAll('*')].filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName));
  const deepest = (re) => all.filter((el) => re.test(norm(el.textContent)) && ![...el.children].some((c) => re.test(norm(c.textContent))));
  const statusEls = deepest(/^(OPEN|LOCKED|CLOSED)$/);
  const dateEls = deepest(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+[A-Za-z]{3}$/);
  const count = (el) => statusEls.filter((s) => el.contains(s)).length;

  return statusEls.map((s, i) => {
    // Grow outwards from the status word until the next step would swallow a neighbouring event.
    let row = s;
    while (row.parentElement && row.parentElement !== document.body && count(row.parentElement) === 1) row = row.parentElement;
    row.setAttribute('data-tt-event', String(i));
    const lines = row.innerText.split('\n').map(norm).filter(Boolean);

    let dateLabel = null;
    const inside = dateEls.find((d) => row.contains(d));
    if (inside) dateLabel = norm(inside.textContent);
    else for (const d of dateEls) if (d.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) dateLabel = norm(d.textContent);

    const title = lines.find((l) => / - /.test(l) && l === l.toUpperCase()) || lines.find((l) => / - /.test(l)) || '';
    const next = lines[lines.indexOf(title) + 1] || '';
    const description = title && !/All Day|Available|^(OPEN|LOCKED|CLOSED)$/.test(next) ? next : '';
    const availM = row.innerText.match(/(\d+)\s+Available/i);
    const eligM = row.innerText.match(/\b(All|Ladies|Men|Women)\s+All Day\b/i);

    let href = row.querySelector('a[href*="booking_event_id"]')?.href || null;
    if (!href) {
      const oc = [...row.querySelectorAll('[onclick]')].map((e) => e.getAttribute('onclick')).find((t) => /booking_event_id/.test(t));
      const m = oc && oc.match(/[^'"\s]*booking_event_id=\d+[^'"\s]*/);
      if (m) href = new URL(m[0], location.href).href;
    }
    const idM = href && href.match(/booking_event_id=(\d+)/);
    return {
      index: i, dateLabel, status: norm(s.textContent), available: availM ? Number(availM[1]) : null,
      title, description, eligibility: eligM ? eligM[1] : '', href, eventId: idM ? idM[1] : null,
    };
  });
}

export function extractTeeRows() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const all = [...document.body.querySelectorAll('*')].filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName));
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const deepest = (re) => all.filter((el) => re.test(norm(el.textContent)) && ![...el.children].some((c) => re.test(norm(c.textContent)))).filter(visible);
  const top = (el) => el.getBoundingClientRect().top + window.scrollY;
  const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + window.scrollY + r.height / 2; };

  // Each tee time label starts a horizontal band; everything in that band belongs to that time.
  const times = deepest(/^\d{1,2}:\d{2}\s*(am|pm)$/i).map((el) => ({ el, top: top(el) })).sort((a, b) => a.top - b.top);
  const bandOf = (y) => { let idx = -1; for (let i = 0; i < times.length; i++) { if (y >= times[i].top - 12) idx = i; else break; } return idx; };

  const bookMe = deepest(/^book me$/i);
  const bookGroup = deepest(/^book group$/i);
  const texts = all.filter((el) => visible(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));

  const rows = times.map((t, i) => ({ index: i, time: norm(t.el.textContent), tee: '', free: 0, canBookGroup: false, ladies: false, text: [] }));
  for (const el of bookMe) { const b = bandOf(mid(el)); if (b >= 0) rows[b].free++; }
  for (const el of bookGroup) {
    const b = bandOf(mid(el));
    if (b >= 0 && !rows[b].canBookGroup) {
      rows[b].canBookGroup = true;
      el.setAttribute('data-tt-bg', String(b));
    }
  }
  for (const el of texts) {
    const b = bandOf(mid(el));
    if (b >= 0) rows[b].text.push([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim());
  }
  return rows.map((r) => {
    const text = norm(r.text.join(' | '));
    const teeM = text.match(/(\d+(st|nd|rd|th)\s+Tee)/i);
    return { ...r, text, tee: teeM ? teeM[1] : '', ladies: /\b(ladies|women)/i.test(text) };
  });
}

export function findMessage() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const sel = '[role=alert], [role=alertdialog], .ui-messages, .ui-message, .ui-growl, .ui-dialog, .modal, .alert, .error, .errors, .message, .messages, .warning, .notification, .toast';
  const msgs = [...document.querySelectorAll(sel)].filter(visible).map((el) => norm(el.innerText)).filter((t) => t && t.length < 500);
  return msgs.find((t) => /not|unable|cannot|can't|closed|locked|open(s)? at|already|no longer|error|fail|sorry|invalid|full|taken|expired/i.test(t)) || null;
}

/** Marks empty player search boxes (data-tt-player=0,1,..) and reads the hold countdown. */
export function markPlayerInputs() {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-tt-player]').forEach((el) => el.removeAttribute('data-tt-player'));
  const inputs = [...document.querySelectorAll('input[type=text], input:not([type]), input[type=search]')].filter(visible).filter((inp) => {
    let a = inp;
    for (let i = 0; i < 5 && a; i++, a = a.parentElement) if (/player\s*\d/i.test(a.innerText || '')) return true;
    return false;
  });
  const empty = inputs.filter((i) => !i.value.trim());
  empty.forEach((el, i) => el.setAttribute('data-tt-player', String(i)));
  const cd = (document.body.innerText.match(/remaining[^\d]{0,40}(\d+)/i) || [])[1];
  return { empty: empty.length, countdown: cd ? Number(cd) : null };
}

/** Finds the cart quantity drop-down and marks it data-tt-cart. */
export function markCartSelect() {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  document.querySelectorAll('[data-tt-cart]').forEach((el) => el.removeAttribute('data-tt-cart'));
  const sel = [...document.querySelectorAll('select')].filter(visible).find((s) => {
    let a = s;
    for (let i = 0; i < 5 && a; i++, a = a.parentElement) if (/cart/i.test(a.innerText || '')) return true;
    return false;
  });
  if (sel) sel.setAttribute('data-tt-cart', '1');
  return Boolean(sel);
}
