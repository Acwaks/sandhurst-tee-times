# Sandhurst Tee Times

A personal assistant for booking tee times on the club's MiClub site.

- **Book at sheet opening:** you set the date, course and time window, your playing partners and carts. At 8pm, five days before, it logs in, waits its turn in the queue and books the best time that fits the whole group.
- **Watch for cancellations:** it checks the tee sheet every few minutes. When a suitable time frees up, it either books it or texts you. You can switch between the two at any time.

It uses a real Chrome browser and clicks through the same pages you do. It keeps one session, loads pages at a normal rate and never hammers the site.

## What happens on opening night

1. About 10 minutes before 8pm it logs in, reads the events for your date and checks its clock against the club's server.
2. It joins the queue at the time set in **Settings** (45 seconds before 8pm by default).
3. If it gets through before 8pm, it waits on the page and tries right at 8:00:00. If the site sends it back to the queue instead, it notes that and waits its turn.
4. It goes through your choices in order: first course and times, then the other course. Within each course it prefers competitions, avoids ladies' times where possible, and picks the earliest time with room for everyone.
5. It presses BOOK GROUP, adds your partners by member number, chooses 18 holes and your carts, then presses Confirm Booking. Afterwards it checks the tee sheet to make sure the booking is there.
6. It texts you and your partners the details. If something goes wrong, you get a text explaining why.

Every run records exact timings: when it joined, when the queue let it through, and whether it was re-queued. **Settings** uses those timings to suggest a better join time for the next week.

## Setup (Windows)

1. Install **Node.js LTS** from https://nodejs.org (accept the defaults).
2. Open a terminal in this folder (right-click the folder, then "Open in Terminal") and run:
   ```
   npm install
   npx playwright install chromium
   ```
3. Copy `.env.example` to `.env` and fill in your MiClub username and password, your name as it appears on the tee sheet, and your mobile number.
4. Check it can log in and read the site:
   ```
   npm run check -- --show
   ```
   This opens a browser window, logs in and prints the events and tee times it finds. It also saves snapshots of each page in `data\debug`.
5. Start the app:
   ```
   npm start
   ```
   Then open http://localhost:3000 and add your playing partners.

**Keep the computer on, awake and connected** whenever a booking or watcher is due. In Windows Settings → System → Power, set "Sleep" to Never, at least on booking nights. The terminal window running `npm start` must stay open.

## Trying it safely

- **Practice mode** does everything (opens Book Group, adds partners, sets holes and carts) and then presses Cancel instead of Confirm. Opening Book Group briefly holds a spot for a couple of minutes, and pressing Cancel releases it.
- **"Run the practice now"** practises the whole opening-night sequence on a date that's already open, pretending the sheet opens in 3 minutes.
- **Watcher in "Just text me" mode** never books anything.

## Text messages (Twilio)

1. Sign up at twilio.com and buy a mobile number that can send SMS to Australia.
2. Copy the Account SID, Auth Token and that number into `.env`.
3. Restart the app. Then go to **Settings → Send me a test text**.

On a Twilio trial account, you must verify each mobile number you text (yours and each partner's) in the Twilio console.

## Files

- `src/miclub/`: the part that reads and clicks the club site. Fix it here if the site changes.
- `src/booking.js`: the opening-night sequence and the watcher.
- `src/planner.js`: which events and times suit your request.
- `data/`: your local database, browser login and debug snapshots. This folder is never uploaded.
