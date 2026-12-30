// node app/tests/browsers.mjs [chromium|webkit|firefox]. 한 번에 브라우저 하나만 연다.
// FIFTEEN_STATIC=1이면 API가 없는 정적 서버와 그림을 쓴다. 파일 검사는 실행기가 맡는다.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../serve.mjs';
// 정적 시험에는 이 파일만 복사된다. 기존 시험도 같은 함수를 쓰도록 kit에서 다시 내보낸다.
/** 글자와 바탕의 대비가 4.5:1보다 낮은 곳 */
export const contrast = (page) => page.evaluate(() => {
  const rgb = (c) => c.match(/[\d.]+/g).map(Number), lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const back = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] === 1) return c.slice(0, 3); } return [255, 255, 255]; };
  const bad = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('.sr, :disabled, noscript, script') || !e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const a = lum(rgb(getComputedStyle(e).color).slice(0, 3)), b = lum(back(e)), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (r < 4.5) bad.push(`대비 ${r.toFixed(2)} ${e.tagName}.${e.className} "${e.textContent.slice(0, 24)}"`);
  }
  return [...new Set(bad)];
});
/** 가로 스크롤, 넘친 글자, 44px보다 작은 누르는 곳 */
export const layout = (page) => page.evaluate(() => {
  const bad = [], vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw) bad.push(`가로 스크롤 ${document.documentElement.scrollWidth} > ${vw}`);
  const clipped = (e) => { for (; e; e = e.parentElement) if (getComputedStyle(e).clipPath !== 'none') return true; return false; };
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden'; };
  for (const e of document.querySelectorAll('main *, header *')) {
    if (!seen(e) || e.closest('.sr') || clipped(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.right > vw + 1 || r.left < -1) bad.push(`밖으로 나감 ${e.tagName}.${e.className}`);
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !['CANVAS', 'VIDEO', 'INPUT'].includes(e.tagName)) bad.push(`글자 넘침 ${e.tagName}.${e.className} "${e.textContent.slice(0, 30)}"`);
  }
  for (const e of document.querySelectorAll('button, input:not(.sr), summary, .file, a')) {
    if (!seen(e) || e.closest('.sr')) continue;
    const r = e.getBoundingClientRect(), inText = e.tagName === 'A' && getComputedStyle(e).display === 'inline';
    if (!inText && (r.height < 43.5 || r.width < 43.5)) bad.push(`작은 단추 ${e.tagName} "${(e.textContent || e.value).slice(0, 24)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return [...new Set(bad)];
});


const offline = process.env.FIFTEEN_STATIC === '1';
const out = process.env.FIFTEEN_OUT ?? path.join('artifacts', 'app', 'tmp', 'browsers'), media = [];
const sizes = [[554, 723], [673, 841], [720, 748], [841, 673]];
const name = 'Wolfeschlegelsteinhausen', caption = 'Found behind a kopitiam';
const press = (page, button) => page.getByText(button, { exact: true }).first().click();
const title = (page, text) => page.locator('h1').filter({ hasText: text }).waitFor();
const text = (page) => page.locator('main').innerText();

async function look(page, screen) {
  const original = page.viewportSize(), problems = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120); // widths.mjs와 같은 배치 대기와 판정
    for (const b of [...await layout(page), ...await contrast(page)]) problems.push(`${width}×${height} ${screen}: ${b}`);
  }
  await page.setViewportSize(original);
  assert.deepEqual(problems, []);
  console.log('네 폭 통과', screen);
}

async function open(browser, url, errors) {
  const context = await browser.newContext({ viewport: { width: 554, height: 723 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const where = m.location().url, message = m.text();
    // 정적 서버가 만들기 허가와 반려인 화면의 공개 목록 요청에 각각 503을 보낸다.
    if (offline && [`${url}/api/nonce`, `${url}/api/campaigns`].includes(where) &&
        /^Failed to load resource: the server responded with a status of 503\b/.test(message)) {
      console.log('정적 서버 503', where);
      return;
    }
    errors.push(`${where} ${message}`);
  });
  await page.goto(url);
  await page.locator('h1').waitFor();
  return page;
}

// 앱과 같이 Worker 안에서 묻는다. 창과 Worker의 지원 여부가 다를 수 있다.
const supports = page => page.evaluate(async () => {
  const code = async () => {
    if ('VideoEncoder' in self) for (const codec of ['avc1.640020', 'avc1.4d0020', 'avc1.42001f']) {
      const config = { codec, width: 720, height: 1280, framerate: 30, bitrate: 4000000, latencyMode: 'quality', avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(config)).supported) return postMessage(true); } catch { /* 다음 후보 */ }
    }
    postMessage(false);
  };
  const url = URL.createObjectURL(new Blob([`(${code})()`], { type: 'text/javascript' })), w = new Worker(url);
  try { return await new Promise((ok, no) => { w.onmessage = e => ok(e.data); w.onerror = e => no(new Error(e.message)); }); }
  finally { w.terminate(); URL.revokeObjectURL(url); }
});

async function cover(page) {
  await press(page, 'Make a reel'); await title(page, 'Add photos');
  if (offline) await look(page, 'photos');
  await press(page, 'Try with sample photos'); await title(page, 'Choose the cover');
  const tags = page.locator('.tag');
  assert.equal(await page.locator('.photos li').count(), 5);
  // 그린 그림 다섯 장에서 동물을 하나도 찾지 못하면 추천하지 않는 것이 앱의 규칙이다.
  if (offline && await page.getByText('We couldn’t spot a cat or dog in this photo.', { exact: true }).count() === 5) {
    assert.equal(await tags.count(), 0);
    console.log('그림 5장 모두 동물 미검출, 직접 표지 선택');
  } else {
    assert.deepEqual(await tags.allInnerTexts(), ['Suggested cover']);
    assert.ok(await tags.isVisible());
    console.log('추천 표지 1개');
  }
}

async function editPhotos(page) {
  // 보조 컴퓨터에 있는 두 예시 그림으로 fixtures.py와 같은 EXIF 방향 6과 PNG를 만든다.
  const images = await page.evaluate(async () => {
    async function convert(n, type, width, height) {
      const img = new Image(); img.src = '/samples/oyen-' + n + '.jpg'; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width, height });
      c.getContext('2d').drawImage(img, 0, 0, width, height);
      return c.toDataURL(type).split(',')[1];
    }
    return [await convert(2, 'image/jpeg', 640, 480), await convert(4, 'image/png', 800, 550)];
  });
  const jpg = Buffer.from(images[0], 'base64'), exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const picker = page.waitForEvent('filechooser');
  await press(page, 'Add more photos');
  await (await picker).setFiles([
    { name: 'rotated.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]) },
    { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(images[1], 'base64') },
  ]);
  await page.locator('[data-k=pick-6]').waitFor();
  assert.equal(await page.locator('.photos li').count(), 7);
  const thumb = i => page.locator(`[data-k=pick-${i}] canvas`).evaluate(e => e.toDataURL());
  const last = await thumb(6);
  await page.getByRole('button', { name: 'Move photo 7 earlier' }).click();
  assert.equal(await thumb(5), last, 'PNG를 한 칸 앞으로');
  const crop = page.locator('canvas.drag');
  await crop.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await crop.boundingBox(), picture = () => crop.evaluate(e => e.toDataURL()), old = await picture();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down(); await page.mouse.move(x + width * 0.7, y + height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(await picture() !== old, '끌어서 초점 변경');
  await look(page, 'cover');
}

async function story(page) {
  await press(page, 'Next: story and need'); await title(page, 'Tell the story');
  await page.fill('#name', name); await page.fill('#line-1', caption); await page.check('input[name=need][value=own]');
  if (offline) { await press(page, 'Make the reel'); await look(page, 'story-errors'); }
  await page.fill('#need-label', 'Hydrotherapy and physiothera'); await page.fill('#need-amount', '9876.50');
  if (offline) await look(page, 'story');
  assert.equal(await page.inputValue('#name'), name);
  assert.equal(await page.inputValue('#line-1'), caption);
  const t = Date.now();
  await press(page, 'Make the reel');
  if (offline) await page.setViewportSize({ width: 841, height: 673 });
  await page.locator('.ready').waitFor({ timeout: 60000 });
  console.log('만들기', Date.now() - t, 'ms', await page.locator('h1').innerText());
  await title(page, name);
}

async function download(page, button, file) {
  const event = page.waitForEvent('download');
  await press(page, button);
  const download = await event;
  assert.ok(download.suggestedFilename().endsWith(path.extname(file)));
  await download.saveAs(path.join(out, file));
}

async function files(page, key, h264) {
  const video = `${key}-reel.mp4`, card = `${key}-card.png`, made = await page.getByText('Download video', { exact: true }).isVisible();
  if (made) await download(page, 'Download video', video);
  await download(page, 'Download card', card);
  if (offline) {
    if (made) media.push({ scenario: 'video', browser: key, file: video }, { scenario: 'card', browser: key, file: card });
    else media.push({ scenario: 'fallback', browser: key, file: card, video, h264 });
    await writeFile(path.join(out, 'media.json'), JSON.stringify(media, null, 2));
  }
  const words = await text(page);
  assert.equal(made, h264, 'H.264 지원 응답과 실제 영상 다운로드가 일치해야 한다');
  if (!made) {
    assert.match(words, /card is ready/); assert.match(words, /can’t make MP4 videos/);
    assert.ok(await page.locator('img.card').isVisible());
    assert.doesNotMatch(words, /last three seconds|Download your reel|The reel has no QR|out of storage/i);
  }
  if (offline) {
    assert.match(words, /The giving page isn’t online yet/);
    assert.match(words, made ? /The reel has no QR code/ : /The card has no QR code/);
    assert.equal(await page.locator('a.button.big').count(), 0);
    console.log('QR 없음(판독 대상 아님)', media);
    return;
  }
  const { cardQr, probe, readQr } = await import('./kit.mjs');
  const link = await page.locator('a.button.big').evaluate(a => a.href);
  assert.equal(new URL(link).origin, new URL(page.url()).origin);
  if (made) {
    const file = path.join(out, video), info = await probe(file);
    assert.deepEqual([info.codec, info.width, info.height, info.frames, info.fps, info.seconds], ['h264', 720, 1280, 450, '30/1', 15]);
    const qr = await readQr(file, 13.5, 720);
    console.log('영상 판독', key, video, '13.5초 720px', qr, info);
    assert.equal(qr, link);
  }
  const q = await cardQr(path.join(out, card));
  console.log('정지 그림 판독', key, card, '시각 해당 없음', q.width, q.text);
  assert.deepEqual([q.text, q.width, q.height], [link, 1080, 1920]);
  return link;
}

// 저장된 원본을 새 문서에서 다시 연다. 탭 메모리만 보고 통과시키지 않는다.
async function reload(page, link, h264) {
  const read = () => page.evaluate(async () => {
    const c = (await (await import('/js/store.js')).store.mine())[0];
    if (!c) return null;
    const photos = [];
    for (const p of c.photos) {
      const b = await createImageBitmap(p.blob);
      photos.push([b.width, b.height, p.focus]); b.close();
    }
    const video = c.video && Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await c.video.arrayBuffer())));
    return { id: c.id, photos, video, name: c.name, captions: c.captions, need: c.need, sent: c.sent };
  });
  const before = await read();
  assert.ok(before); assert.equal(before.name, name); assert.deepEqual(before.captions, [caption]);
  assert.deepEqual(before.need, { label: 'Hydrotherapy and physiothera', cents: 987650 });
  assert.equal(!!before.video, h264); assert.equal(before.sent, !offline);
  if (offline) {
    assert.equal(before.photos.length, 7);
    assert.deepEqual(before.photos[5].slice(0, 2), [800, 550]);
    assert.ok(before.photos[5][2].x < 0.5, '이동한 PNG의 새 초점');
    assert.deepEqual(before.photos[6].slice(0, 2), [480, 640], 'EXIF 회전');
    await page.goto(new URL('/#/c/' + before.id, page.url()).href);
    await title(page, 'isn’t online yet');
  } else {
    await press(page, 'Open the giving page'); await title(page, 'Help ' + name);
    assert.equal(page.url(), link);
  }
  await page.reload(); await page.locator('h1').waitFor();
  assert.deepEqual(await read(), before, '새로고침 후 사본과 파일 유지');
  await title(page, offline ? 'isn’t online yet' : 'Help ' + name);
  if (!offline) assert.match(await text(page), /You made this page/);
  else await look(page, 'unsent');
  console.log('새로고침 후 사본 유지', before.id, before.video ? 'MP4 일치' : '사진과 글');
}

async function give(browser, url, link, errors) {
  const visitor = await open(browser, url, errors);
  await visitor.goto(link); await title(visitor, 'Help ' + name);
  assert.doesNotMatch(await text(visitor), /You made this page/);
  await visitor.click('.report summary'); await press(visitor, 'Send report'); await look(visitor, 'visitor-report');
  await visitor.check('input[name=amount][value=other]'); await visitor.fill('#other-amount', '1');
  await visitor.click('form.give button[type=submit]'); await look(visitor, 'give');
  await visitor.fill('#other-amount', '9999.99'); await press(visitor, 'Give RM9,999.99');
  await title(visitor, name + '’s ledger');
  assert.match(await text(visitor), /RM9,876\.50 received of RM9,876\.50/);
  await look(visitor, 'ledger');
  await visitor.goto(link); await title(visitor, 'Help ' + name);
  assert.match(await text(visitor), /This need is paid for/);
  await look(visitor, 'paid'); await visitor.context().close();
}

// API 없이도 Kopi 예시에서 반려인 전체판과 장부까지 폭을 바꿔 볼 수 있다.
async function pet(page, h264) {
  await page.evaluate(() => { location.hash = '#/pet/photos'; });
  await title(page, 'Add photos'); await look(page, 'pet-photos');
  await press(page, 'Try with sample photos'); await title(page, 'Choose the cover');
  await press(page, 'Next: story and who to help'); await title(page, 'Tell the story');
  await page.fill('#name', name); await press(page, 'Make the reel'); await look(page, 'pet-story');
  await page.check('input[name=help][value=kopi]'); await press(page, 'Make the reel');
  await page.locator('.ready').waitFor({ timeout: 60000 }); await look(page, 'pet-free');
  if (!h264) {
    assert.match(await text(page), /No full version on this browser/);
    assert.equal(await page.locator('a[href*="?pet="]').count(), 0);
    return;
  }
  await press(page, 'Make the full version');
  await page.locator('a[href*="?pet="]').waitFor({ timeout: 60000 }); await look(page, 'pet-ready');
  await press(page, 'Give to Kopi'); await title(page, 'Help Kopi'); await look(page, 'pet-give');
  await press(page, 'Give RM25'); await title(page, 'ledger');
  await page.locator('.slips details').first().evaluate(e => { e.open = true; }); await look(page, 'pet-ledger');
  await page.click('main a.button.big'); await page.locator('.full button.big').waitFor();
  await page.click('.full summary'); await look(page, 'pet-open');
}

async function run(key, url, engines) {
  assert.ok(Object.hasOwn(engines, key), 'chromium, webkit, firefox 중 하나를 지정한다');
  const start = Date.now(), errors = [];
  // 보조 컴퓨터와 이 PC의 Chromium은 설치된 Google Chrome을 쓴다.
  const browser = await engines[key].launch({ headless: true, ...(key === 'chromium' ? { channel: 'chrome' } : {}) });
  try {
    console.log(key, browser.version(), offline ? '정적 서버' : '로컬 API');
    const page = await open(browser, url, errors), h264 = await supports(page);
    console.log('H.264', h264);
    if (offline) await look(page, 'start');
    await cover(page);
    if (offline) await editPhotos(page);
    await story(page);
    if (offline) await look(page, 'ready');
    const link = await files(page, key, h264);
    await reload(page, link, h264);
    if (offline) {
      await page.evaluate(() => { location.hash = '#/how'; }); await title(page, 'How it works');
      await look(page, 'how'); await pet(page, h264);
    } else await give(browser, url, link, errors);
    await page.context().close();
    assert.deepEqual(errors, []);
  } finally {
    console.log(key, '예상 밖 오류', errors);
    await browser.close();
  }
  const ms = Date.now() - start;
  assert.ok(ms < 120000, `${key} ${ms}ms`);
  console.log(key, '통과', ms, 'ms');
}

async function main() {
  const { chromium, webkit, firefox } = await import('playwright-core'), engines = { chromium, webkit, firefox };
  await mkdir(out, { recursive: true });
  const worker = offline ? null : await (await import('../server/local.mjs')).startWorker();
  let server;
  try {
    server = await startServer({ port: 0, worker });
    for (const key of process.argv[2] ? [process.argv[2]] : Object.keys(engines)) await run(key, 'http://localhost:' + server.address().port, engines);
  } finally {
    server?.closeAllConnections(); server?.close();
    await worker?.stop();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exitCode = 1; });
