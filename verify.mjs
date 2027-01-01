// A read-only end-to-end check of the published Android release.
import { readFileSync as read } from 'node:fs';
import { verify, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const origin = 'https://playbox-android.onrender.com';
const location = 'https://raw.githubusercontent.com/astra3code/MovieBox-Tui/playbox-config/playbox.json';

async function request(url, redirect = 'error') {
  const res = await fetch(url, {redirect, signal:AbortSignal.timeout(18000)});
  console.log('GET', url, res.status, res.headers.get('content-type'));
  assert.equal(res.status, 200);
  return res;
}

const checks = {
  async signature() {
    const cfg = await (await request(location)).json();
    assert.equal(cfg.origin, origin);
    const msg = Buffer.from(['playbox-admin-v1', cfg.issued, cfg.origin].join('\n'));
    assert(verify('SHA256', msg, read('android-public.pem'), Buffer.from(cfg.signature, 'base64')));
    console.log('Verified the public location signature');
  },
  async download() {
    const res = await request(origin + '/v1/app');
    const data = await res.text();
    assert(Buffer.byteLength(data) < 64000);
    const feed = JSON.parse(data);
    assert(feed.features && Array.isArray(feed.messages));
    const {code, version, bytes, sha256} = feed.release;
    assert(Number.isSafeInteger(code) && code > 0);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const name = '/Playbox-' + version;
    const apk = name + '.apk';
    for (const path of ['/', '/v1/apk/' + code]) {
      const page = await request(origin + path, 'follow');
      assert.equal(new URL(page.url).origin, origin);
      assert((await page.text()).includes('href="' + apk + '" download'));
    }
    const pdf = await request(origin + name + '-channels.pdf');
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    const file = Buffer.from(await (await request(origin + apk)).arrayBuffer());
    assert.equal(file.length, bytes);
    assert.equal(createHash('sha256').update(file).digest('hex'), sha256);
    const local = JSON.parse(read('release.json'));
    if (local.code === code) assert.equal(local.sha256, sha256);
    console.log('Published APK verified', code, version, file.length, sha256);
  }
};
let ok = true;
for (const [name, check] of Object.entries(checks)) {
  try { await check(); }
  catch (e) { ok = false; console.error('Check failed', name, e.message, e.cause?.message || ''); }
}
if (!ok) throw new Error('Check the live Playbox update routes.');
