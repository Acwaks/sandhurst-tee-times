// Text messages via Twilio. If Twilio isn't set up yet, messages are printed
// to the console and run log instead, so everything else still works.
import { config } from './config.js';

/** Australian mobile "0412 345 678" -> "+61412345678". Leaves +E.164 numbers alone. */
export function normaliseMobile(raw) {
  if (!raw) return '';
  let n = String(raw).replace(/[\s()-]/g, '');
  if (n.startsWith('+')) return n;
  if (n.startsWith('61')) return `+${n}`;
  if (n.startsWith('0')) return `+61${n.slice(1)}`;
  return n;
}

export const smsConfigured = () => Boolean(config.twilio.sid && config.twilio.token && config.twilio.from);

export async function sendSms(to, body, log = console.log) {
  const number = normaliseMobile(to);
  if (!number) return { ok: false, error: 'no number' };
  if (!smsConfigured()) {
    log(`[SMS not set up] to ${number}: ${body}`);
    return { ok: false, error: 'Twilio not configured' };
  }
  const { sid, token, from } = config.twilio;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: number, From: from, Body: body }),
    });
    if (!res.ok) {
      const text = await res.text();
      log(`SMS to ${number} failed: ${res.status} ${text.slice(0, 200)}`);
      return { ok: false, error: `${res.status}` };
    }
    log(`SMS sent to ${number}`);
    return { ok: true };
  } catch (err) {
    log(`SMS to ${number} failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

export const smsMe = (body, log) => sendSms(config.myMobile, body, log);
