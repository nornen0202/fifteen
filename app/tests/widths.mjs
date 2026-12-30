// 360, 390, 768, 1280px에서 모든 화면의 넘침, 가로 스크롤, 누르는 곳 크기, 글자 대비를 본다. 일부러 긴 글자를 넣는다.
import { launch } from './browser.mjs';
import { contrast, h1, layout, open, press, samples, story, type } from './kit.mjs';
const { url, browser, close } = await launch(), found = [];
try {
  const page = await open(browser, url);
  const look = async (name, p = page) => { for (const w of [360, 390, 768, 1280]) { await p.setViewport({ width: w, height: 800 }); await new Promise((ok) => setTimeout(ok, 120)); for (const b of [...await layout(p), ...await contrast(p)]) found.push(`${w}px ${name}: ${b}`); } await p.setViewport({ width: 390, height: 844 }); };
  await look('start'); await samples(page); await look('cover');
  await page.evaluate(() => { location.hash = '#/make/photos'; }); await h1(page, 'Add photos'); await look('photos'); await page.evaluate(() => { location.hash = '#/make/cover'; }); await h1(page, 'Choose');
  await story(page, { name: 'Wolfeschlegelsteinhausenb', need: 'own' }); await press(page, 'Make the reel'); await look('story-errors');
  await type(page, 'need-label', 'Hydrotherapy and physiothera'); await type(page, 'need-amount', '9876.50');
  await press(page, 'Make the reel'); await h1(page, 'is ready', 60000); await look('reel');
  const other = await open(browser, url, { hash: new URL(await page.$eval('a.button.big', (a) => a.href)).hash }); await h1(other, 'Help'); await other.click('.report summary'); await press(other, 'Send report'); await look('visitor-report', other); found.push(...other.errors);
  await press(page, 'Open the giving page'); await h1(page, 'Help'); await page.click('input[name=amount][value=other]'); await type(page, 'other-amount', '1'); await press(page, 'Give'); await page.click('summary'); await look('give');
  await type(page, 'other-amount', '9999.99'); await press(page, 'Give RM9,999.99'); await h1(page, 'ledger'); await look('ledger');
  await page.evaluate(() => { location.hash = `${location.hash.replace('/ledger', '')}`; }); await h1(page, 'Help'); await look('paid');
  await page.evaluate(() => { location.hash = '#/how'; }); await h1(page, 'How'); await look('how');
  // 반려인용 화면: 이야기, 영상(후원 전), 후원, 열린 뒤
  await page.evaluate(() => { location.hash = '#/pet/photos'; }); await h1(page, 'Add photos'); await press(page, 'Try with sample photos'); await h1(page, 'Choose the cover', 60000);
  await press(page, 'Next: story and who to help'); await h1(page, 'Tell the story'); await type(page, 'name', 'Wolfeschlegelsteinhausenb'); await press(page, 'Make the reel'); await look('pet-story');
  await page.click('input[name=help][value=kopi]'); await press(page, 'Make the reel'); await h1(page, 'is ready', 60000); await look('pet-free');
  await press(page, 'Make the full version'); await page.waitForSelector('a[href*="?pet="]', { timeout: 60000 }); await look('pet-ready');
  await press(page, 'Give to Kopi'); await h1(page, 'Help Kopi'); await look('pet-give'); await press(page, 'Give RM25'); await h1(page, 'ledger'); await page.$eval('.slips details', (e) => { e.open = true; }); await look('pet-ledger');
  await page.click('main a.button.big'); await page.waitForSelector('.full button.big'); await page.click('.full summary'); await look('pet-open');
  found.push(...page.errors);
} catch (e) { found.push(String(e.message)); } finally { await close(); }
console.log(found.length ? found.join('\n') : '16개 화면 × 4개 폭 통과'); process.exitCode = found.length ? 1 : 0;
