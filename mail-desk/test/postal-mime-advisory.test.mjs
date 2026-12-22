import test from 'node:test';
import assert from 'node:assert/strict';
import PostalMime, { decodeWords } from 'postal-mime';

// GHSA-f2hq-32vh-53cc: joining many encoded words was quadratic before postal-mime 4.0.8.
const words = '=?utf-8?B?QUJD?='.repeat(60000);

test('a long run of encoded words decodes in linear time', { timeout: 20000 }, async () => {
 const started = performance.now();
 assert.equal(decodeWords(words), 'ABC'.repeat(60000));
 const mail = await PostalMime.parse(`Subject: ${words}\r\nContent-Type: text/plain\r\n\r\nhello`);
 assert.equal(mail.subject.length, 180000);
 assert.ok(performance.now() - started < 5000);
});
