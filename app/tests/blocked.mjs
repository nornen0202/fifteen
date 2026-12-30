// 막혔을 때의 화면: 하루 상한, 끄는 스위치, 무료 한도 초과(플랫폼의 429), 서버 오류에서도 영상 만들기와 예시(Kopi) 후원은 끝까지 된다. 열리지 않는 QR은 영상에 없다.
// 미리보기 잠금: 배포 묶음을 workerd로 돌려, 비밀번호를 넣으면 QR 주소의 화면으로 바로 가고 만들기까지 된다. 이때 Worker가 받는 요청 수도 센다.
// 사용: node app/tests/blocked.mjs [--save] [이름 일부]
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, SHOTS, blackParts, contrast, h1, layout, open, press, probe, readQr, samples, story, text } from './kit.mjs';

const save = process.argv.includes('--save'), only = process.argv.slice(2).find((a) => !a.startsWith('--')), PASS = 'open sesame 12';
const one = await launch(), [two, three] = await Promise.all([launch({ chrome: one.browser }), launch({ chrome: one.browser, dist: true, lock: PASS })]);
const has = async (p, re) => assert.match(await text(p), re), go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash), today = new Date().toISOString().slice(0, 10), bad = [];
const shot = async (p, name) => { for (const width of [390, 1280]) { await p.setViewport({ width, height: 844 }); await new Promise((ok) => setTimeout(ok, 250)); for (const b of [...await layout(p), ...await contrast(p)]) bad.push(`${width}px ${name}: ${b}`); if (save) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(SHOTS, `${width}-m6b-${name}.png`), fullPage: true }); } } await p.setViewport({ width: 390, height: 844 }); };
const shut = (s, v) => s.worker.db.prepare("UPDATE meta SET v = ? WHERE k = 'closed'").bind(v).run(), full = (s, n) => s.worker.db.prepare('INSERT OR REPLACE INTO days (day, n, bytes) VALUES (?, ?, 0)').bind(today, n).run();
/** 이 쪽에서만 /api/의 답을 바꾼다. 플랫폼이 막을 때처럼 JSON이 아닌 오류 화면이 온다 */
const platform = (p, status) => p.evaluate((s) => { const real = self.realFetch ??= self.fetch.bind(self); self.fetch = async (u, o) => (s && String(u).startsWith('/api/') ? new Response('<!doctype html><title>Error 1027</title>This website has been temporarily rate limited', { status: s, headers: { 'Content-Type': 'text/html' } }) : real(u, o)); }, status);
/** 저장된 영상을 꺼내 온전한지, 끝 화면에 QR이 있는지 본다 */
async function reel(p, name) {
  const file = path.join(OUT, 'tmp', `blocked-${name}.mp4`), b = await p.evaluate(async () => { const { store } = await import('/js/store.js'), c = (await store.mine())[0], u = new Uint8Array(await c.video.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); });
  await writeFile(file, Buffer.from(b, 'base64')); const v = await probe(file); assert.deepEqual([v.width, v.height, v.frames], [720, 1280, 450]); assert.deepEqual(await blackParts(file), []); return Promise.all([12.2, 13.5, 14.8].map((t) => readQr(file, t, 720)));
}
const none = [null, null, null], make = async (p, name = 'Oyen') => { await samples(p); await story(p, { name }); await press(p, 'Make the reel'); await h1(p, 'reel is ready', 90000); };
/** 예시(Kopi)의 후원을 끝까지 */
const kopi = async (p) => { await h1(p, 'Help Kopi'); await p.click('form.give button[type=submit]'); await h1(p, 'Kopi’s ledger'); await has(p, /Your simulated gift|Simulated gift/); };

const cases = {
  '하루 상한이 찬 뒤: 영상은 QR 없이 끝까지 만들어지고, 이유와 언제 다시 되는지를 말하고, Kopi 후원으로 이어진다. 날이 바뀌면 QR을 넣어 올린다': [one, async (p) => {
    p.expected = /503/; await full(one, 100); await make(p); await has(p, /The giving page isn’t online yet\. This demo has taken all the new giving pages it can for today\. It takes more after midnight UTC\.[\s\S]*no QR code for now/); await has(p, /for a month of food|for [^.]+\.\s/); assert.doesNotMatch(await text(p), /with a QR code that opens/); assert.deepEqual(await reel(p, 'full'), none); assert.equal(await p.$('a.button.big'), null); await shot(p, '1-full');
    assert.equal(await one.worker.db.prepare('SELECT COUNT(*) n FROM campaigns').first('n'), 0); await p.click('::-p-text(Try giving on our example, Kopi)'); await kopi(p);
    await go(p, '#/'); await h1(p, 'Fifteen'); await p.click('.mine a'); await h1(p, 'Oyen’s page isn’t online yet'); await has(p, /the reel has no QR code yet/); await full(one, 99); await press(p, 'Put the giving page online'); await h1(p, 'Help Oyen', 90000); assert.deepEqual(await reel(p, 'full-later'), [p.url(), p.url(), p.url()]);
  }],
  '만들기 스위치: 영상은 QR 없이 만들어지고, 있던 페이지의 후원은 된다. 만드는 중에 닫혀도 QR을 뺀다': [one, async (p) => {
    p.expected = /503/; await full(one, 0); await shut(one, ''); await make(p, 'Early'); const link = await p.$eval('a.button.big', (a) => a.href); await shut(one, 'make');
    await p.click('::-p-text(Start another)'); await make(p); await has(p, /New giving pages are switched off for now\./); assert.deepEqual(await reel(p, 'make'), none);
    await go(p, new URL(link).hash); await h1(p, 'Help Early'); await press(p, 'Give RM25'); await h1(p, 'Early’s ledger');
    await shut(one, ''); await samples(p); await story(p, { name: 'Late' }); await p.evaluate(() => { const f = self.fetch; self.fetch = async (u, o) => { const r = await f(u, o); if (String(u) === '/api/nonce') self.asked = true; return r; }; }); await press(p, 'Make the reel'); await p.waitForFunction(() => self.asked, { timeout: 30000 }); await shut(one, 'make'); await h1(p, 'reel is ready', 90000); await has(p, /switched off for now/); assert.deepEqual(await reel(p, 'midway'), none); await shut(one, '');
  }],
  '후원까지 닫는 스위치: 있던 페이지는 장부와 Kopi로 이어지고, 닫히기 전에 연 화면도 이유를 말한다': [two, async (p) => {
    p.expected = /503/; await make(p); const link = await p.$eval('a.button.big', (a) => a.href); await press(p, 'Open the giving page'); await h1(p, 'Help Oyen'); await shut(two, 'all'); await press(p, 'Give RM25'); await p.waitForFunction(() => /Gifts are switched off for now/.test(document.querySelector('main').innerText)); assert.equal(await p.$('form.give'), null); await shot(p, '2-gifts-off');
    await p.click('::-p-text(See the public ledger)'); await h1(p, 'Oyen’s ledger'); assert.equal(await p.$('main a.button:not(.plain)'), null); await go(p, new URL(link).hash); await h1(p, 'Help Oyen'); await press(p, 'Try it with Kopi'); await kopi(p); await shut(two, '');
  }],
  '무료 한도 초과(429)와 서버 오류(500): 영상과 Kopi는 되고, 남의 링크는 이유와 Kopi를 보여 준다': [two, async (p) => {
    for (const [status, name] of [[429, 'Limit'], [500, 'Broken']]) {
      await go(p, '#/'); await h1(p, 'Fifteen'); await platform(p, status); await make(p, name); await has(p, /The giving page isn’t online yet\./); assert.deepEqual(await reel(p, name), none); if (status === 429) await shot(p, '3-platform');
      await go(p, '#/c/abcdefgh'); await h1(p, 'This page didn’t open'); await p.click('::-p-text(See our example, Kopi, instead)'); await kopi(p); await platform(p, 0); await go(p, '#/make/photos'); if (status === 429) { await p.reload(); await h1(p, 'Add photos'); }
    }
  }],
  '미리보기 잠금: QR 주소로 열어도 비밀번호 뒤에 그 화면으로 가고, 만들기와 후원이 된다': [three, async (p, count) => {
    await p.waitForSelector('input[type=password]'); await has2(p, /This demo isn’t open yet/); await p.type('input[type=password]', 'wrong'); await Promise.all([p.waitForNavigation(), p.click('button')]); await has2(p, /isn’t the password/); assert.equal(await p.evaluate(() => fetch('/js/main.js').then(() => 'open', () => 'blocked')), 'blocked', '잠긴 화면에서는 아무것도 부르지 못한다');
    await p.type('input[type=password]', PASS); await Promise.all([p.waitForNavigation(), p.click('button')]); await h1(p, 'Help Kopi'); assert.equal(new URL(p.url()).hash, '#/c/kopi'); const opened = count();
    await kopi(p); await make(p); const made = count(); const link = await p.$eval('a.button.big', (a) => a.href); assert.deepEqual(await reel(p, 'locked'), [link, link, link]); await press(p, 'Open the giving page'); await h1(p, 'Help Oyen'); await press(p, 'Give RM25'); await h1(p, 'Oyen’s ledger');
    const all = count(); await p.reload(); await h1(p, 'Oyen’s ledger'); console.log(`      잠근 동안 Worker가 받은 요청: 여는 데 ${opened}, 만들기까지 ${made}, 후원까지 ${all}, 다시 열기 ${count() - all}. 하루 100,000건 ÷ ${all} = ${Math.floor(1e5 / all)}번`);
  }],
};
const has2 = async (p, re) => assert.match(await p.$eval('body', (e) => e.innerText), re);

const t0 = Date.now(); let failed = 0;
await Promise.all([one, two, three].map(async (s) => {
  for (const [name, [at, run]] of Object.entries(cases)) {
    if (at !== s || (only && !name.includes(only))) continue;
    let n = 0; const p = s === three ? await (await s.browser.createBrowserContext()).newPage() : await open(s.browser, s.url); if (s === three) { p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); p.on('request', (r) => { if (r.url().startsWith(s.url)) n++; }); await p.setViewport({ width: 390, height: 844 }); await p.goto(`${s.url}/#/c/kopi`); }
    try { await run(p, () => n); assert.deepEqual(p.errors.filter((e) => !p.expected?.test(e)), []); console.log(`통과  ${name}`); } catch (e) { failed++; console.log(`실패  ${name}\n      ${String(e.stack ?? e).slice(0, 900)}\n      ${p.url()} | ${(await text(p).catch(() => '')).slice(0, 300)}`); }
    await p.browserContext().close();
  }
}));
if (bad.length) { failed++; console.log([...new Set(bad)].join('\n')); }
await two.close(); await three.close(); await one.close(); console.log(`실패 ${failed}건, ${((Date.now() - t0) / 1000).toFixed(0)}초`); process.exitCode = failed ? 1 : 0;
