import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sha256} from '../pin.mjs';
import {sha256 as mailDesk} from '../../mail-desk/src/pin.mjs';
import {ownerPinned} from '../providers.mjs';

test('address digest matches node:crypto for short, long and non-ASCII input',()=>{
 for(const value of ['','a','owner@example.invalid','x'.repeat(55),'y'.repeat(56),'z'.repeat(64),'w'.repeat(254),'ü@example.invalid']) {
  const expected=createHash('sha256').update(value).digest('hex');
  assert.equal(sha256(value),expected); assert.equal(mailDesk(value),expected);
 }
});
test('production recipient pin rejects every other address',t=>{
 const saved=globalThis.BSS_TEST_OWNER_PIN; delete globalThis.BSS_TEST_OWNER_PIN;
 t.after(()=>{globalThis.BSS_TEST_OWNER_PIN=saved;});
 for(const value of [undefined,'','owner@example.invalid',['owner@example.invalid']]) assert.equal(ownerPinned(value),false);
});
