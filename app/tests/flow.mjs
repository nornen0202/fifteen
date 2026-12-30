// 합격 기준 2: 예시 사진 → 표지 → 문구 → MP4 → 후원 → 장부. 키보드만으로도 한 번 더 간다.
// 사용: node app/tests/flow.mjs [--save]   (--save면 산출물 폴더에 MP4, 카드, 화면 캡처를 남긴다)
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, SHOTS, blackParts, cardQr, h1, layout, open, press, probe, readQr, samples, story, text, videoOf } from './kit.mjs';

const save = process.argv.includes('--save'), { url, browser, close } = await launch();
const layoutProblems = [];

async function walk(width, height) {
  const page = await open(browser, url, { width, height });
  const shot = async (name) => {
    await new Promise((ok) => setTimeout(ok, 250));
    for (const b of await layout(page)) layoutProblems.push(`${width}px ${name}: ${b}`);
    if (save) await page.screenshot({ path: path.join(SHOTS, `${width}-${name}.png`), fullPage: true });
  };
  await shot('1-start');
  await press(page, 'Make a reel'); await h1(page, 'Add photos'); await shot('2-photos');
  await samples(page); await shot('3-cover');
  assert.equal(await page.$$eval('.tag', (e) => e.length), 1, '추천 표지는 하나');
  assert.ok(!/\d+(\.\d+)? ?(points|%)|score/i.test(await text(page)), '점수를 보여 주지 않는다');
  await story(page, { delay: 125 }); await shot('4-story');
  const t0 = Date.now();
  await page.evaluate(() => { navigator.canShare = () => true; navigator.share = async (d) => { self.shared = d.text; }; }); // 휴대폰의 공유 창 대신 글만 받는다
  await press(page, 'Make the reel'); await h1(page, 'reel is ready', 90000);
  await press(page, 'Share'); const shared = await page.evaluate(() => self.shared);
  assert.match(shared, /needs RM\d+ for .+\. Contest demo: payments are simulated and no money moves\. https?:\/\/\S+$/, '공유한 글만 보아도 모의 결제임을 알 수 있어야 한다');
  const seconds = (Date.now() - t0) / 1000; await shot('5-reel');
  await press(page, 'Open the giving page'); await h1(page, 'Help Oyen'); await shot('6-give');
  assert.match(await text(page), /Simulated payment\. No money moves\./);
  assert.match(await text(page), /RM25\.00[\s\S]*−RM0\.38[\s\S]*\+RM25\.00[\s\S]*RM49\.62/); assert.match(await text(page), /RM60 of RM60 left/);
  assert.doesNotMatch(await text(page), /automatic check/, '사람 속도로 적으면 자동 확인의 안내가 없다');
  const link = page.url(), mp4 = await videoOf(page);
  await press(page, 'Give RM25'); await h1(page, 'Oyen’s ledger'); await shot('7-ledger');
  const book = await text(page);
  assert.match(book, /Entries are recorded automatically when a simulated gift is made\./);
  assert.match(book, /RM49\.62 received of RM120/); assert.match(book, /RM70\.38/); assert.match(book, width < 600 ? /Match from Demo sponsor/ : /Simulated match/); assert.match(book, /can still match RM35\./);
  await page.evaluate(() => { location.hash = '#/how'; }); await h1(page, 'How it works'); await shot('8-how');
  assert.deepEqual(page.errors, []);
  return { page, link, mp4, seconds };
}

async function keyboard() {
  const page = await open(browser, url), say = async () => page.evaluate(() => { const e = document.activeElement; return `${e.tagName} ${(e.getAttribute('aria-label') || e.textContent || e.id || '').trim().slice(0, 40)} ${e.name ?? ''} ${e.value ?? ''}`; });
  const to = async (want) => { for (let i = 0; i < 90; i++) { await page.keyboard.press('Tab'); if (want.test(await say())) return; } throw new Error(`Tab으로 못 감: ${want}, 지금 ${await say()}`); };
  await to(/Make a reel/); await page.keyboard.press('Enter'); await h1(page, 'Add photos');
  await to(/Try with sample/); await page.keyboard.press('Enter'); await h1(page, 'Choose the cover', 60000);
  await to(/Framing/); await page.keyboard.press('ArrowLeft');
  await to(/Move photo 1 later/); await page.keyboard.press('Enter');
  await to(/Next: story/); await page.keyboard.press('Enter'); await h1(page, 'Tell the story');
  await to(/INPUT name/); await page.keyboard.type('Oyen');
  await to(/need vaccination/); await page.keyboard.press('Space');
  await to(/Make the reel/); await page.keyboard.press('Enter'); await h1(page, 'reel is ready', 90000);
  await to(/Open the giving page/); await page.keyboard.press('Enter'); await h1(page, 'Help Oyen');
  await to(/Give RM25/); await page.keyboard.press('Enter'); await h1(page, 'Oyen’s ledger');
  assert.deepEqual(page.errors, []);
}

try {
  const t0 = Date.now(), [phone] = await Promise.all([walk(390, 844), walk(1280, 900), keyboard()]);
  const file = path.join(OUT, save ? 'oyen-reel.mp4' : 'tmp/flow.mp4'); await writeFile(file, phone.mp4);
  const info = await probe(file), qr = await Promise.all([[12.5, 720], [13.5, 360], [14.9, 720]].map(([t, w]) => readQr(file, t, w))), black = await blackParts(file);
  console.log(JSON.stringify({ ...info, black, qr, link: phone.link, makeSeconds: phone.seconds, layoutProblems, total: (Date.now() - t0) / 1000 }, null, 1));
  assert.deepEqual([info.width, info.height, info.codec], [720, 1280, 'h264']); assert.ok(Math.abs(info.seconds - 15) <= 0.1);
  assert.deepEqual(black, []); assert.deepEqual(qr, [phone.link, phone.link, phone.link]);
  const card = await phone.page.evaluate(async () => { const { store } = await import('/js/store.js'), { reelOf } = await import('/js/view.js'), { makeCard } = await import('/js/render.js'); const b = new Uint8Array(await (await makeCard(await reelOf((await store.campaigns())[0]))).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); });
  const png = path.join(OUT, save ? 'oyen-card.png' : 'tmp/flow-card.png'); await writeFile(png, Buffer.from(card, 'base64'));
  const q = await cardQr(png); assert.equal(q.text, phone.link, '카드의 QR'); assert.equal(q.gray, 0, 'QR 칸 사이에 회색이 없다');
  assert.deepEqual(layoutProblems, []);
  console.log('통과');
} catch (e) { console.error(String(e.stack ?? e).slice(0, 1500)); process.exitCode = 1; } finally { await close(); }
