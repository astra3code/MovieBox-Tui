// A read-only end-to-end check of the published Android release.
import { readFileSync as read } from 'node:fs';
import { verify, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const origin = 'https://playbox-android.onrender.com';
const cloud = 'https://playbox-admin-console.lovable.app';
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
    assert([origin, cloud].includes(cfg.origin), 'Unexpected update service');
    const msg = Buffer.from(['playbox-admin-v1', cfg.issued, cfg.origin].join('\n'));
    assert(verify('SHA256', msg, read('android-public.pem'), Buffer.from(cfg.signature, 'base64')));
    console.log('Verified the public location signature for', cfg.origin);
    if (cfg.origin === cloud) {
      const result = await request(cloud + '/v1/app');
      const body = await result.text();
      assert(Buffer.byteLength(body) < 64000);
      const {features, messages, release} = JSON.parse(body);
      assert(Array.isArray(messages) && messages.length <= 10);
      for (const key of ['external', 'trailers', 'downloads']) {
        assert.equal(typeof features[key], 'boolean');
      }
      assert(Number.isSafeInteger(release.code) && release.code >= 13);
      assert.match(release.version, /^\d+\.\d+\.\d+$/);
      const url = cloud + '/v1/apk/' + release.code;
      const res = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(18000)});
      assert([301, 302, 303, 307, 308].includes(res.status));
      const apk = origin + '/Playbox-' + release.version + '.apk';
      assert.equal(res.headers.get('location'), apk);
      const data = Buffer.from(await (await request(apk)).arrayBuffer());
      assert.equal(data.length, release.bytes);
      assert.equal(createHash('sha256').update(data).digest('hex'), release.sha256);
      console.log('Cloud update and APK match', release.code, release.version);
    }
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
