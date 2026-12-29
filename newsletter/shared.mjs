// Values and helpers shared by the public sign-up Worker and the private keeper.
export const FROM = 'The Sock Drawer from Big Sox Studios <newsletter@news.bigsoxstudios.com>';
export const REPLY_TO = 'support@bigsoxstudios.com';
export { SITE } from '../src/lib/newsletter-email.mjs';
export const DAY = 86400000;
export const FULL_KEY = 'RESEND_FULL_KEY';
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const reject = (status, reason) => Object.assign(new Error('request rejected'), { status, reason });

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL.test(value) &&
    value.split('@')[0].length <= 64 && !value.startsWith('.') && !value.includes('..') && !value.includes('.@');
}

// One call to Resend. Errors carry a status and Resend's own error name only: never an
// address, a key or any other part of the response. Callers check what a success contains.
// After `sendBy` the request is not made at all. The clock is read with nothing in between.
export async function resend(env, keyName, method, path, body, headers = {}, sendBy = Infinity) {
  const key = env[keyName];
  if (typeof key !== 'string' || !/^[\x21-\x7e]{12,1024}$/.test(key)) throw reject(503, 'configuration');
  let response;
  if (Date.now() > sendBy) throw Object.assign(reject(503, 'too_late'), { unsent: true });
  try {
    // "manual" keeps the key from following a redirect to another host.
    response = await fetch(`https://api.resend.com${path}`, {
      method, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  } catch { throw reject(503, 'resend_unreachable'); }
  if (response.status < 200 || response.status > 299) {
    const name = await response.json().then((error) => error?.name, () => null);
    throw Object.assign(reject(503, 'resend_refused'), { upstream: response.status, missing: response.status === 404 && name === 'not_found' });
  }
  try { return await response.json(); } catch { throw reject(503, 'resend_unreadable'); }
}
