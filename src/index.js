import { config, missingLoginSettings } from './config.js';
import { createServer } from './web/server.js';
import { startScheduler } from './scheduler.js';

const missing = missingLoginSettings();
if (missing.length) console.warn(`Note: ${missing.join(', ')} not set in .env yet. The app will start, but can't log in to MiClub.`);

startScheduler();
createServer().listen(config.port, '127.0.0.1', () => {
  console.log(`Tee Times is running. Open http://localhost:${config.port} in your browser.`);
  console.log('Keep this window open (and the computer awake) for bookings and watchers to run.');
});
