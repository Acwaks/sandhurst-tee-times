// Command-line checks, handy for setup and troubleshooting.
//   npm run check            log in, read the event list and one tee sheet, save snapshots
//   npm run check -- --show  same, but with the browser window visible
import { MiClub } from './miclub/client.js';

const show = process.argv.includes('--show');
const mc = new MiClub({ headless: !show });
try {
  await mc.open();
  await mc.ensureLoggedIn();
  console.log('Logged in.');
  const events = await mc.readEventList();
  console.log(`\nEvents (${events.length}):`);
  for (const e of events) console.log(`  ${e.date || e.dateLabel}  ${e.status.padEnd(6)} ${String(e.available ?? '').padStart(4)}  ${e.title}  ${e.eligibility ? `[${e.eligibility}]` : ''}${e.href ? '' : ' (no link)'}`);
  await mc.dump('event-list');
  const ev = events.find((e) => e.status === 'OPEN' && e.href && !/closed|entry form/i.test(e.title));
  if (ev) {
    await mc.openEvent(ev);
    const rows = await mc.readTeeSheet();
    console.log(`\nTee sheet: ${ev.title} (${ev.date}), ${rows.length} times:`);
    for (const r of rows) console.log(`  ${r.time.padEnd(9)} ${r.tee.padEnd(9)} free ${r.free}  ${r.canBookGroup ? 'BOOK GROUP' : ''}${r.ladies ? '  ladies' : ''}`);
    await mc.dump('tee-sheet');
  }
  console.log('\nSnapshots saved in data/debug.');
} catch (err) {
  console.error(`Problem: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mc.close();
}
