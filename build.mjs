import { createHash } from 'node:crypto';
import { readFileSync as read, mkdirSync, writeFileSync as write } from 'node:fs';
import assert from 'node:assert/strict';

const {code, version, notes, sha256, bytes} = JSON.parse(read('release.json'));
assert(Number.isSafeInteger(code) && code > 0);
assert.match(version, /^\d+\.\d+\.\d+$/);
const name = 'Playbox-' + version;
const apk = read('public/' + name + '.apk');
assert.equal(apk.length, bytes);
assert.equal(createHash('sha256').update(apk).digest('hex'), sha256);
assert.equal(read('public/' + name + '.apk.sha256', 'utf8').trim(), sha256 + '  ' + name + '.apk');
console.log('Verified Android build', code, version, bytes, 'bytes, SHA-256', sha256);

const feed = JSON.stringify({
  features: {downloads:true, external:true, trailers:true},
  messages: [], tvRevision: '',
  release: {code, version, notes, sha256, bytes}
});
assert(Buffer.byteLength(feed) < 64000);
const dir = 'public/v1/apk/' + code;
mkdirSync(dir, {recursive:true});
write('public/v1/app', feed + '\n');
const html = read('page.html', 'utf8').replaceAll('{version}', version)
  .replaceAll('{size}', (bytes / 1048576).toFixed(1));
for (const [, path] of html.matchAll(/(?:href|src)="\/(.+?)"/g)) {
  assert(read('public/' + path).length > 0, path);
}
write('public/index.html', html);
write(dir + '/index.html', html);
console.log('Created the download page, /v1/app and /v1/apk/' + code + '/');

// The CDN still serves the previous deployment during a Render build. Log
// regressions without preventing a new deployment from repairing the site.
if (process.env.RENDER === 'true') {
  try { await import('./verify.mjs'); }
  catch (e) { console.warn(e.message); }
}
