import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {productionBindingsReady} from './production-boundary.mjs';

// Guards the configuration drift that broke the live Member dashboard (missing JELLYFIN_ORIGIN).
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const vars=text=>Object.fromEntries([...text.split(/^\[vars\]$/m)[1].split(/^\[\[/m)[0]
 .matchAll(/^([A-Z0-9_]+) = (.+)$/gm)].map(m=>[m[1],JSON.parse(m[2])]));
const JELLYFIN='https://jellyfin.bigsoxstudios.com';
const files=['members-portal-production/wrangler.production.example.toml','members-portal-production/wrangler.production.live.toml',
 'owner-launchpad/wrangler.task12.production.example.toml','owner-launchpad/wrangler.task12.live.toml'];

for(const file of files) test(`${file} keeps the Jellyfin origin and dashboard-managed values`,()=>{
 const text=read(file);
 assert.equal(vars(text).JELLYFIN_ORIGIN,JELLYFIN);
 assert.match(text,/^keep_vars = true$/m);
 assert.match(text,/^workers_dev = false$/m);
 assert.match(text,/^preview_urls = false$/m);
});

test('live Members mirror satisfies the production boundary',()=>{
 const d1=()=>({prepare(){},batch(){}});
 assert.equal(productionBindingsReady({...vars(read(files[1])),DB:d1(),APPROVED_REQUESTS_DB:d1()}),true);
});

test('live Owner mirror opens no invitee scope and publishes no personal address',()=>{
 const text=read(files[3]),v=vars(text);
 assert.equal(v.PORTAL_WELCOME_SCOPE,undefined);
 assert.equal(v.PORTAL_WELCOME_PILOT_RECIPIENT,undefined);
 assert.equal(v.OWNER_EMAIL,undefined);
 assert.deepEqual(text.match(/[\w.+-]+@[\w-]+\.\w+/g),['support@bigsoxstudios.com']);
});
