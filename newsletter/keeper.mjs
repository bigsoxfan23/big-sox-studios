// Private Worker: no web address. It is the only place that holds a Resend key.
// The public Worker can ask it for two things: email a link to an address, and use a link.
// It cannot name an address to add, read or list subscribers, or send anything else.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { confirmLink, requestLink } from './subscribers.mjs';
import { runWeekly } from './weekly.mjs';
export { SignupStore } from './subscribers.mjs';
export { SendLedger } from './weekly.mjs';

// Only fixed words are logged. Never an address, a link or an error message.
async function reported(work) {
  try { return await work(); } catch (error) {
    console.error('newsletter_keeper', error.reason ?? 'internal');
    return 'failed';
  }
}
export class Subscribers extends WorkerEntrypoint {
  request(email) { return reported(() => requestLink(this.env, email)); }
  confirm(token) { return reported(() => confirmLink(this.env, token)); }
}
export default {
  fetch: () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }),
  async scheduled(event, env) { console.log('newsletter_keeper', await reported(() => runWeekly(env))); }
};
