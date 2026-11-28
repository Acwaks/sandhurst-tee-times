# Sandhurst Tee Times: notes for Claude

Personal tee time assistant for one member of Sandhurst Club (MiClub site: https://sandhurst.miclub.com.au).
See README.md for what it does and how it's set up. It runs locally on the user's Windows PC.

## Ground rules
- Never ask the user to paste their MiClub password into chat. They type it into `.env` themselves.
- Behave like one careful member: one browser session, normal page loads, no request flooding, no
  multiple sessions or accounts, and no tricks to disguise automation (fingerprint spoofing, fake mouse movement, IP rotation).
- While testing, never press Confirm Booking unless the user explicitly asks. Use practice mode,
  which opens Book Group, fills everything in and then presses Cancel. Opening Book Group holds a spot for ~150s.

## What we know about the site (from the user's screenshots)
- Login: `/security/login.msp`. After login: event list at `/views/members/booking/eventList.xhtml`.
  - Rows show a date ("Sat 5 Dec"), a status (OPEN / LOCKED / CLOSED), "N Available", a title "COURSE - EVENT NAME"
    (courses: CHAMPIONS, NORTH), a description line, and "All All Day" / "Ladies All Day".
- Tee sheet: `/members/bookings/open/event.msp?booking_event_id=…&booking_resource_id=3000000`.
  - Each row has a time ("11:48 am"), "1st Tee", "9/18", four player cells. An empty cell shows a **BOOK ME** button.
    Rows with a free spot show **BOOK GROUP**.
  - BOOK ME opens a "Hole Selection" dialog (18/9 Holes, Book/Cancel).
- BOOK GROUP goes to `/views/members/booking/makeBooking.xhtml?booking_event_id=…&booking_row_id=…`.
  - The user is auto-added. The spot is held with a countdown ("Seconds remaining until reservation terminates 154").
  - Partners are added by typing a name or number into the empty Player box and picking from an autocomplete
    showing "Surname, First [member no]".
  - Then "18 Holes" / "9 Holes" toggle, an EQUIPMENT section with an "18H Cart" quantity drop-down, and **Confirm Booking**.
  - Carts are free to add (paid at the club).
- Sheets open at 8pm, 5 days before the play date. A queue/waiting lobby forms around 8pm only.
  It's unknown whether getting through the queue before 8pm lets you book at 8:00 (A) or forces a re-queue (B).
  Each opening-night run records this (see the run page in the app).

## Status
- All logic is written and unit-tested (`npm test`). The site-reading code in `src/miclub/page-functions.js`
  finds things by visible text and on-screen position. **It has not been run against the real site yet.**
- Next steps:
  1. Install Node.js LTS if missing, then run `npm install` and `npx playwright install chromium`.
  2. The user creates `.env` from `.env.example`.
  3. Run `npm run check -- --show`. Compare its output and the `data/debug` snapshots with the real pages,
     then fix `page-functions.js` / `client.js` where they don't match.
  4. Practice booking: in the app, create a booking with "Run the practice now" for an open date, or a
     watcher in practice mode. Check every step up to Cancel.
  5. Test the watcher in "Just text me" mode.
- The queue-lobby page is unknown until a real 8pm opening. Check the `queue-lobby` snapshot after the first one.
