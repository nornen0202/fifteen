// 반려인용 흐름: 내 반려동물 영상 → 무료판 → 전체판을 먼저 만들기 → 보호 동물에게 모의 후원 → 전체판이 열림. 경우마다 브라우저 컨텍스트가 따로다.
// 사용: node app/tests/pet.mjs [--save] [이름 일부]   (--save면 산출물 폴더에 MP4와 390·1280 캡처를 남긴다)
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, SHOTS, blackParts, contrast, h1, layout, open, press, probe, readQr, text, type } from './kit.mjs';

const save = process.argv.includes('--save'), only = process.argv.slice(2).find((a) => a !== '--save'), { url, browser, close } = await launch();
const has = async (p, re) => assert.match(await text(p), re), wait = (p, s, timeout = 90000) => p.waitForFunction((t) => document.querySelector('main').innerText.includes(t), { timeout }, s);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
/** 저장된 영상 바이트. which: video(무료판) | full(전체판) */
const saved = async (p, which, file) => {
  const b = Buffer.from(await p.evaluate(async (w) => { const { store } = await import('/js/store.js'), x = (await store.pets())[0], v = w === 'full' ? x.full.video : x.video, u = new Uint8Array(await v.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }, which), 'base64');
  await writeFile(file, b); return file;
};
const story = async (p) => { await press(p, 'Next: story and who to help'); await h1(p, 'Tell the story, choose who to help'); await type(p, 'name', 'Milo'); await type(p, 'line-1', 'Steals socks, never pairs'); await p.click('input[name=help][value=kopi]'); };
const begin = async (p) => { await go(p, '#/pet/photos'); await h1(p, 'Add photos'); await press(p, 'Try with sample photos'); await h1(p, 'Choose the cover', 60000); await story(p); };
const free = async (p, want = 'Milo’s reel is ready') => { await press(p, 'Make the reel'); await h1(p, want, 90000); };
/** 영상 Worker 안에서 먼저 실행할 코드(인코더가 못 하는 척하게 만든다) */
const inWorker = (p, code) => p.evaluate((src) => { const W = Worker; self.Worker = class extends W { constructor(u, o) { super(String(u).includes('reel-worker') ? URL.createObjectURL(new Blob([`const early = []; self.onmessage = (e) => early.push(e); ${src}; await import(${JSON.stringify(String(u))}); early.forEach((e) => self.onmessage(e));`], { type: 'text/javascript' })) : u, o); } }; }, code);
const refuse = (min) => `const ask = VideoEncoder.isConfigSupported.bind(VideoEncoder); VideoEncoder.isConfigSupported = async (c) => (c.width >= ${min} ? { supported: false, config: c } : ask(c))`;
const downloads = (p) => p.$$eval('button', (e) => e.map((x) => x.textContent).filter((t) => t.startsWith('Download')));
const tmp = (n) => path.join(OUT, 'tmp', n), kopi = `${url}/#/c/kopi`;

const walk = (width, height) => async (p) => {
  await p.setViewport({ width, height });
  const bad = [], shot = async (name) => { await new Promise((ok) => setTimeout(ok, 250)); for (const b of [...await layout(p), ...await contrast(p)]) bad.push(`${name}: ${b}`); if (save) await p.screenshot({ path: path.join(SHOTS, `${width}-pet-${name}.png`), fullPage: true }); };
  await press(p, 'Make my pet’s reel'); await h1(p, 'Add photos'); await shot('1-photos');
  await press(p, 'Try with sample photos'); await h1(p, 'Choose the cover', 60000); await story(p); await shot('2-story');
  await free(p); await shot('3-free'); assert.deepEqual(await downloads(p), ['Download video']);
  await p.click('input[name=ending][value=help]'); await press(p, 'Make the full version'); await wait(p, 'The full version is ready'); await shot('4-before-gift');
  assert.deepEqual(await downloads(p), ['Download video'], '후원 전에는 전체판을 내려받을 수 없다'); await has(p, /Fifteen takes no share/);
  await press(p, 'Give to Kopi'); await h1(p, 'Help Kopi'); await has(p, /opens the full version of Milo’s reel\. It goes to Kopi’s shelter, less the payment fee/);
  const left = async () => p.evaluate(async () => { const { store } = await import('/js/store.js'), { ledger } = await import('/js/money.js'), c = await store.campaign('kopi'); return ledger(c.need.cents, await store.gifts('kopi'), c.match.limit); }), before = await left();
  await p.click('input[name=amount][value="1000"]'); await shot('5-give'); await press(p, 'Give RM10'); await h1(p, 'Kopi’s ledger'); await shot('6-ledger');
  const after = await left(); assert.equal(after.received - before.received, 985 + Math.min(1000, before.matchLeft, before.left - 985), '후원과 매칭이 그대로 장부에 남는다');
  await press(p, 'Open Milo’s full version'); await wait(p, 'The full version is yours'); await shot('7-open');
  assert.ok((await downloads(p)).includes('Download 1080 × 1920 video'));
  await p.reload(); await wait(p, 'The full version is yours'); assert.ok((await downloads(p)).includes('Download 1080 × 1920 video'), '새로 고침 뒤에도 열려 있다');
  assert.deepEqual(bad, []);
  return p;
};
const check = async (file, w, qr) => {
  const i = await probe(file), black = await blackParts(file), read = await Promise.all([[12.5, w], [14.9, w], [13.5, 360]].map(([t, x]) => readQr(file, t, x)));
  console.log(`      ${path.basename(file)} ${i.width}×${i.height} ${i.codec} ${i.fps} ${i.frames}프레임 ${i.seconds}초 ${(i.bytes / 1e6).toFixed(1)}MB QR ${JSON.stringify(read)}`);
  assert.deepEqual([i.width, i.height, i.codec, i.frames], [w, w * 16 / 9, 'h264', 450]); assert.ok(Math.abs(i.seconds - 15) <= 0.1); assert.deepEqual(black, []); assert.deepEqual(read, [qr, qr, qr]);
};

const cases = {
  '마우스 완주 390px: 무료판, 전체판(보호 동물 장면), QR, 끝 화면 바꾸기': async (p) => {
    await walk(390, 844)(p);
    await check(await saved(p, 'video', save ? path.join(OUT, 'pet-reel-free.mp4') : tmp('pet-free.mp4')), 720, kopi);
    await check(await saved(p, 'full', save ? path.join(OUT, 'pet-reel-full.mp4') : tmp('pet-full.mp4')), 1080, kopi);
    await p.evaluate(() => { document.querySelector('.full details').open = true; }); await p.click('input[name=ending][value=name]'); await press(p, 'Make it again'); await p.waitForSelector('progress'); await wait(p, 'The full version is yours');
    await check(await saved(p, 'full', save ? path.join(OUT, 'pet-reel-full-name.mp4') : tmp('pet-name.mp4')), 1080, null);
  },
  '마우스 완주 1280px': walk(1280, 900),
  '키보드 완주': async (p) => {
    const say = () => p.evaluate(() => { const e = document.activeElement; return `${e.tagName} ${(e.getAttribute('aria-label') || e.textContent || e.id || '').trim().slice(0, 40)} ${e.name ?? ''} ${e.value ?? ''}`; });
    const to = async (want) => { for (let i = 0; i < 90; i++) { await p.keyboard.press('Tab'); if (want.test(await say())) return; } throw new Error(`Tab으로 못 감: ${want}, 지금 ${await say()}`); }, enter = () => p.keyboard.press('Enter');
    await to(/Make my pet/); await enter(); await h1(p, 'Add photos'); await to(/Try with sample/); await enter(); await h1(p, 'Choose the cover', 60000);
    await to(/Next: story/); await enter(); await h1(p, 'Tell the story'); await to(/INPUT name/); await p.keyboard.type('Milo'); await to(/help kopi/); await p.keyboard.press('Space');
    await to(/Make the reel/); await enter(); await h1(p, 'reel is ready', 90000); await to(/Make the full version/); await enter(); await wait(p, 'The full version is ready');
    await to(/Give to Kopi/); await enter(); await h1(p, 'Help Kopi'); await to(/Give RM25/); await enter(); await h1(p, 'Kopi’s ledger'); await to(/Open Milo/); await enter(); await wait(p, 'The full version is yours'); await to(/Download 1080/);
  },
  '1080을 못 만드는 기기: 후원 전에 알리고 720 판을 줌': async (p) => {
    await begin(p); await inWorker(p, refuse(1080)); await free(p); p.expected = /1080/; await press(p, 'Make the full version'); await wait(p, 'The full version is ready');
    await has(p, /720 × 1280, ending with Milo’s name\. Give RM10/); assert.doesNotMatch(await text(p), /1080/); if (save) await p.screenshot({ path: path.join(SHOTS, '390-pet-8-no-1080.png'), fullPage: true });
    await press(p, 'Give to Kopi'); await h1(p, 'Help Kopi'); await press(p, 'Give RM25'); await h1(p, 'ledger'); await press(p, 'Open Milo’s full version'); await wait(p, 'The full version is yours');
    assert.ok((await downloads(p)).includes('Download 720 × 1280 video')); await check(await saved(p, 'full', tmp('pet-720.mp4')), 720, null);
  },
  '1080을 못 만드는데 보호 동물 장면을 고름: 만들기 전에 다시 물음': async (p) => {
    await begin(p); await inWorker(p, refuse(1080)); await free(p); await p.click('input[name=ending][value=help]'); await press(p, 'Make the full version'); await wait(p, 'can’t make a 1080 × 1920 video');
    await has(p, /will be 720 × 1280 and end with Milo’s name/); assert.equal(await p.$('a[href*="?pet="]'), null, '아직 후원을 권하지 않는다');
    await press(p, 'Make the full version'); await wait(p, 'The full version is ready');
  },
  '전체판을 아예 못 만듦: 후원을 요구하지 않음': async (p) => {
    await begin(p); await free(p); await inWorker(p, refuse(1)); await press(p, 'Make the full version'); await wait(p, 'No full version on this device');
    await has(p, /we won’t ask for a gift in return/); assert.equal(await p.$('a[href*="?pet="]'), null); if (save) await p.screenshot({ path: path.join(SHOTS, '390-pet-9-none.png'), fullPage: true });
  },
  'H.264가 아예 없음: 카드를 주고 전체판을 팔지 않음': async (p) => {
    await begin(p); await inWorker(p, 'delete self.VideoEncoder'); p.expected = /no H\.264/; await free(p, 'Milo’s card is ready'); assert.ok(await p.$('img.card')); await has(p, /No full version on this browser/); assert.equal(await p.$('a[href*="?pet="]'), null);
  },
  '전체판을 만드는 중 취소': async (p) => { await begin(p); await free(p); await p.emulateCPUThrottling(4); await press(p, 'Make the full version'); await press(p, 'Cancel'); await p.waitForSelector('::-p-aria([name="Make the full version"])'); assert.deepEqual(await downloads(p), ['Download video']); },
  '돕던 캠페인이 그사이 채워짐: 후원을 막고 다른 동물을 고르게 함': async (p) => {
    await begin(p); await free(p); const mine = p.url();
    await p.evaluate(async () => { const { store } = await import('/js/store.js'); await store.give('kopi', 7295, 'fpx'); });
    await p.reload(); await wait(p, 'Kopi’s need is paid for'); assert.equal(await p.$('a[href*="?pet="]'), null);
    await press(p, 'Choose another animal'); await h1(p, 'Tell the story'); assert.equal(await p.$('input[name=help][value=kopi]'), null); assert.equal(await p.$eval('#name', (e) => e.value), 'Milo', '적은 내용은 남는다'); assert.notEqual(p.url(), mine);
  },
  '도울 동물을 안 고름, 이름 없음': async (p) => {
    await go(p, '#/pet/photos'); await h1(p, 'Add photos'); await press(p, 'Try with sample photos'); await h1(p, 'Choose the cover', 60000); await press(p, 'Next: story and who to help'); await h1(p, 'Tell the story');
    await press(p, 'Make the reel'); await has(p, /Add your pet’s name\./); await type(p, 'name', 'Milo'); await press(p, 'Make the reel'); await has(p, /Choose who to help\./);
  },
  '두 입구의 초안이 섞이지 않음, 없는 영상 주소': async (p) => {
    await begin(p); await go(p, '#/make/photos'); await h1(p, 'Add photos'); assert.equal(await p.$$eval('.photos li', (e) => e.length), 0);
    await go(p, '#/p/zzzz9999'); await h1(p, 'Nothing here'); await has(p, /saved only in the browser that made it/);
  },
};

const todo = Object.entries(cases).filter(([n]) => !only || n.includes(only)), t0 = Date.now(); let failed = 0;
await Promise.all(Array.from({ length: 4 }, async () => { // 한꺼번에 네 개까지
  for (let c; (c = todo.shift());) {
    const [name, run] = c, page = await open(browser, url);
    page.setDefaultTimeout(12000); try { await run(page); assert.deepEqual(page.errors.filter((e) => !page.expected?.test(e)), []); console.log(`통과  ${name}`); } catch (e) { failed++; console.log(`실패  ${name}\n      ${String(e.message).slice(0, 500)}\n      ${page.url()}`); }
    await page.browserContext().close();
  }
}));
await close(); console.log(`실패 ${failed}건, ${((Date.now() - t0) / 1000).toFixed(0)}초`); process.exitCode = failed ? 1 : 0;
