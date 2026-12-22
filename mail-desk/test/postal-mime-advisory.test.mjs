import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWords } from 'postal-mime';

// GHSA-f2hq-32vh-53cc: joining many encoded words was quadratic before postal-mime 4.0.8.
// At this size 4.0.6 took about 11 s and 4.0.11 under 0.1 s on the development machine.
test('a long run of encoded words decodes in linear time', () => {
 const count = 120000;
 const started = performance.now();
 assert.equal(decodeWords('=?utf-8?B?QUJD?='.repeat(count)), 'ABC'.repeat(count));
 assert.ok(performance.now() - started < 3000);
});
