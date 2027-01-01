// The company's own clock. One small Cloudflare object sets an alarm for itself every five minutes
// and runs the orchestrator when it rings. The account's free plan allows only five cron timers in
// total and other projects use them all, so this Worker does not use one (found 23 Dec 2026).
import { migrate } from './schema.mjs';
import { tick } from './engine.mjs';
import { sendAlerts } from './push.mjs';

export const EVERY_MS = 5 * 60000;
export const SOON_MS = 30000;

export class Clock {
  constructor(state, env) { this.storage = state.storage; this.env = env; }

  // Any call makes sure an alarm is set. Calling it twice never makes two clocks.
  async fetch() {
    if ((await this.storage.getAlarm()) === null) await this.storage.setAlarm(Date.now() + 1000);
    return new Response('ok');
  }

  async alarm() {
    // The next alarm is set before any work, so work that fails or is cut off cannot stop the clock.
    await this.storage.setAlarm(Date.now() + EVERY_MS);
    try {
      await migrate(this.env.DB);
      const out = await tick(this.env);
      console.log('tick', JSON.stringify(out));
      // Finished work usually unblocks the next step, so look again soon instead of in five minutes.
      if (out.ingested.length || out.ran.length) await this.storage.setAlarm(Date.now() + SOON_MS);
    } catch (e) { console.error('tick failed', e && e.stack || String(e)); }
    try { await sendAlerts(this.env); } catch (e) { console.error('alerts failed', e && e.stack || String(e)); }
  }
}

export const wakeClock = (env) => env.CLOCK.get(env.CLOCK.idFromName('company')).fetch('https://clock/');
