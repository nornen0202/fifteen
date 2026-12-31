// 가로 사진의 초점: 모델이 고른 것, 가운데로 돌아가는 때(못 찾음, 추론 실패, 시간 초과), 사람이 정한 것이 먼저인지, 올린 뒤에도 그대로인지, 화면이 멈추지 않는지.
// 사용: node app/tests/aim.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, h1, open, press, story } from './kit.mjs';

const { url, browser, close } = await launch(), sample = (f) => path.resolve('app/www/samples', f), BOWL = path.join(OUT, 'tmp', 'fixtures', 'bowl.jpg');
const add = async (page, ...files) => { await page.evaluate(() => { location.hash = '#/make/photos'; }); await h1(page, 'Add photos'); await (await page.$('input[type=file]')).uploadFile(...files); };
const mine = (page) => page.evaluate(async () => (await (await import('/js/store.js')).store.mine())[0].photos.map((p) => p.focus));

/** 사진을 읽는 창구를 바로 불러 본다 */
async function reading() {
  const page = await open(browser, url), read = (u, o) => page.evaluate(async (u, o) => { const { readPhoto } = await import('/js/photos.js'), r = await readPhoto(await (await fetch(u)).blob(), o); return { focus: r.focus, checked: r.checked, notPet: r.notPet, score: r.score }; }, u, o);
  const flip = await page.evaluate(async () => { const b = await createImageBitmap(await (await fetch('/samples/oyen-2.jpg')).blob()), c = Object.assign(document.createElement('canvas'), { width: b.width, height: b.height }), g = c.getContext('2d'); g.scale(-1, 1); g.drawImage(b, -b.width, 0); return c.toDataURL('image/jpeg', 0.95); });
  const left = await read('/samples/oyen-2.jpg', { aim: true }), right = await read(flip, { aim: true });
  assert.ok(left.focus.auto && left.focus.x < 0.45, `왼쪽에 있는 고양이 ${JSON.stringify(left)}`); assert.ok(right.focus.auto && right.focus.x > 0.55, `좌우를 뒤집으면 오른쪽 ${JSON.stringify(right)}`); assert.equal(left.focus.y, 0.42);
  assert.equal((await read('/samples/kopi-2.jpg', { aim: true })).focus, null, '세로 사진'); assert.equal((await read('/samples/kopi-1.jpg', { aim: true })).focus, null, '정사각형'); assert.equal((await read('/samples/oyen-2.jpg', {})).focus, null, '시키지 않았을 때');
  for (const limit of [0, 0.01]) { const r = await read('/samples/oyen-2.jpg', { aim: true, limit }); assert.deepEqual([r.focus, r.checked, r.score], [null, true, left.score], `시간 초과 ${limit}ms: 점검은 그대로`); }
  // 창의 추론만 실패: 모양이 틀린 픽셀을 창 자리에 넣는다. 만들 때 시간이 거의 다 된 것도 본다
  const odd = await page.evaluate(async () => {
    const { preparePhoto } = await import('/js/photo-input.js'), blob = await (await fetch('/samples/oyen-2.jpg')).blob(), w = new Worker('/js/photo-worker.js', { type: 'module' }), out = [];
    for (const change of [(x) => x, (x) => { x.wide.rgb[1] = new Uint8Array(30); return x; }, (x) => { x.wide.left = 0; return x; }]) out.push(await new Promise(async (ok) => { w.onmessage = ({ data }) => ok(data.error ?? { focus: data.ok.focus, checked: data.ok.checked }); w.postMessage({ id: 1, job: 'check', args: change(await preparePhoto({ blob, aim: true })) }); }));
    w.terminate(); return out;
  });
  assert.ok(Math.abs(odd[0].focus.x - left.focus.x) < 0.02, '문서에서 그려도 거의 같다'); assert.deepEqual(odd.slice(1), [{ focus: null, checked: true }, { focus: null, checked: true }], '창의 추론 실패와 시간 초과');
  assert.deepEqual(page.errors, []); return { left: left.focus.x, right: right.focus.x };
}

/** 모델을 받지 못하면 가운데로 만들 수 있다 */
async function noModel() {
  const page = await open(browser, url);
  // Worker의 요청은 문서에서 가로채지 못하므로, 모델 요청만 실패하는 Worker로 감싼다
  const r = await page.evaluate(async () => {
    const real = Worker; self.Worker = class extends real { constructor(u, o) { super(URL.createObjectURL(new Blob([`const f = self.fetch; self.fetch = (u, o) => String(u).includes('/model/') ? Promise.reject(new Error('blocked')) : f(new URL(u, '${location.origin}'), o); const q = []; self.onmessage = (e) => q.push(e); import('${new URL(u, location.href).href}').then(() => q.forEach((e) => self.onmessage(e)));`], { type: 'text/javascript' })), o); } };
    const { readPhoto } = await import('/js/photos.js'), x = await readPhoto(await (await fetch('/samples/oyen-2.jpg')).blob(), { aim: true }); return { focus: x.focus, checked: x.checked, size: x.display.size > 1000 };
  });
  assert.deepEqual(r, { focus: null, checked: false, size: true });
}

/** 만들기 화면에서 끝까지: 모델의 초점, 사람이 옮긴 초점, 못 찾은 사진 */
async function making() {
  const page = await open(browser, url); await add(page, sample('oyen-2.jpg'), sample('kopi-3.jpg'), sample('oyen-1.jpg'), sample('kopi-2.jpg'), BOWL); await h1(page, 'Choose the cover', 60000);
  const frame = () => page.$eval('canvas.drag', (c) => c.toDataURL()), pick = (i) => page.click(`[data-k="pick-${i}"]`), n = (await page.$$('ol.photos > li')).length; assert.equal(n, 5);
  assert.equal((await page.$$eval('ol.photos .note', (e) => e.filter((x) => x.textContent.includes('spot a cat or dog')).length)), 1, '그릇 그림');
  await pick(1); const before = await frame(); await page.focus('canvas.drag'); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft'); const moved = await frame(); assert.notEqual(moved, before);
  await pick(2); await pick(1); assert.equal(await frame(), moved, '다른 사진을 보고 와도 사람이 정한 자리');
  await story(page, { name: 'Oyen' }); await press(page, 'Make the reel'); await h1(page, 'reel is ready', 90000);
  const mineNow = await mine(page), auto = mineNow.filter((f) => f?.auto), hand = mineNow.filter((f) => f && !f.auto);
  assert.deepEqual([auto.length, hand.length, mineNow.filter((f) => !f).length], [2, 1, 2], JSON.stringify(mineNow)); assert.equal(mineNow.indexOf(hand[0]), 1); assert.ok(auto.every((f) => f.y === 0.42));
  // 다른 사람이 서버에서 받아도 같다
  const link = await page.$eval('a.button.big', (a) => a.href), other = await open(browser, url, { hash: new URL(link).hash }); await h1(other, 'Help Oyen');
  const theirs = await other.evaluate(async (id) => (await (await import('/js/store.js')).store.campaign(id)).photos.map((p) => p.focus), new URL(link).hash.split('/')[2]);
  assert.deepEqual(theirs, mineNow); assert.deepEqual([...page.errors, ...other.errors], []);
}

/** 가로 사진 8장을 넣는 동안 문서가 멈추지 않는다 */
async function smooth() {
  const page = await open(browser, url), files = ['oyen-1.jpg', 'oyen-2.jpg', 'oyen-3.jpg', 'oyen-5.jpg', 'kopi-3.jpg', 'kopi-4.jpg'].map(sample); await add(page, ...files, BOWL, path.join(OUT, 'tmp', 'fixtures', 'food.jpg'));
  const stall = await page.evaluate(async () => { let last = performance.now(), most = 0; while (!document.querySelector('ol.photos')) { await new Promise((ok) => setTimeout(ok, 10)); const t = performance.now(); most = Math.max(most, t - last); last = t; } return Math.round(most); });
  assert.equal((await page.$$('ol.photos > li')).length, 8); assert.ok(stall < 500, `문서가 ${stall}ms 멈췄다`); return stall;
}

try { const got = await reading(); await noModel(); await making(); console.log(JSON.stringify({ ...got, stall_ms: await smooth() })); console.log('통과'); } catch (e) { console.error(String(e.stack ?? e).slice(0, 1500)); process.exitCode = 1; } finally { await close(); }
