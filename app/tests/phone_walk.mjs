// USB로 이은 안드로이드 휴대폰에서 앱을 써 본다: 실제 키보드가 뜬 채로 글 칸과 금액 칸이 보이는지, 만들기 → 후원 → 장부, 모든 화면의 넘침과 대비, 콘솔 오류.
// 사용: node app/tests/phone_walk.mjs   (화면을 켜고 잠금을 푼 채로. 약 40초. 우리가 만든 탭만 다루고 끝나면 닫는다)
import { launch } from './browser.mjs';
import { contrast, h1, layout } from './kit.mjs';
import { phone } from './phone-page.mjs';

const PORT = 8782, app = await launch({ port: PORT }), bad = [], sleep = (s) => new Promise((ok) => setTimeout(ok, s * 1000)); let ph, p;
const see = async (name) => { for (const x of [...await layout(p), ...await contrast(p)]) bad.push(`${name}: ${x}`); };
const go = async (hash, title) => { await p.evaluate((x) => { location.hash = x; }, hash); await h1(p, title); };
const press = async (s) => { await p.evaluate(`(s) => (${(await import('./phone-page.mjs')).find})(s).scrollIntoView({ block: 'center' })`, s); const b = await p.still(s); await p.tapAt(b.x, b.y); };
/** 칸을 눌러 키보드를 띄우고, 칸이 키보드 위의 보이는 자리에 있는지 본 뒤 글자를 넣는다 */
const type = async (id, value) => {
  await press(`#${id}`); await p.waitForFunction((i) => document.activeElement?.id === i, { timeout: 5000 }, id); await sleep(0.5); const b = await p.still(`#${id}`), top = b.y - b.height / 2, end = b.y + b.height / 2;
  if (b.view > full - 100) bad.push(`${id}: 키보드가 뜨지 않음(보이는 높이 ${Math.round(b.view)})`); if (top < 0 || end > b.view) bad.push(`${id}: 칸이 키보드에 가림 ${Math.round(top)}~${Math.round(end)} / ${Math.round(b.view)}`); keyboard = Math.round(b.view);
  await p.evaluate((i) => { document.getElementById(i).value = ''; }, id); for (const c of value) await p.cdp('Input.insertText', { text: c }); await p.waitForFunction((i, v) => document.getElementById(i).value === v, { timeout: 3000 }, id, value);
};
const has = (re) => p.waitForFunction(`(s) => new RegExp(s).test(document.querySelector('main').innerText)`, { timeout: 8000 }, re.source).catch(() => bad.push(`글이 없음: ${re}`)), shut = async () => { await p.evaluate(() => document.activeElement?.blur()); await sleep(0.6); };
let full, keyboard;
try {
  ph = await phone({ port: PORT }); p = await ph.open(`${app.url}/#/`); full = await p.evaluate(() => visualViewport.height);
  for (const [hash, title] of [['#/', ''], ['#/how', 'How it works'], ['#/pet/photos', 'Add photos'], ['#/c/kopi', 'Help Kopi'], ['#/c/kopi/ledger', ''], ['#/c/zzzz9999', ''], ['#/make/photos', 'Add photos']]) { await go(hash, title); await sleep(0.4); await see(hash); }
  await press('Try with sample photos'); await h1(p, 'Choose the cover', 60000); await see('표지'); await press('Next: story and need'); await h1(p, 'Tell the story');
  await type('name', 'Oyen'); await type('line-1', 'Found behind a kopitiam'); await type('line-3', 'Ready for a quiet home'); await shut(); await press('Make the reel'); await has(/Choose what the money is for\./); await see('빠진 칸');
  await press('input[name=need][value=own]'); await type('need-label', 'Eye drops'); await type('need-amount', '43'); await shut(); await see('이야기'); await press('Make the reel'); await h1(p, 'reel is ready', 60000); await see('영상');
  const v = () => p.evaluate(() => { const e = document.querySelector('.reel video'); return e.error ? -1 : e.currentTime; }), t = await v(); await sleep(0.8); if (!(await v() !== t && t >= 0)) bad.push('영상이 재생되지 않음');
  await press('Open the giving page'); await h1(p, 'Help Oyen'); await p.waitForFunction(() => document.querySelector('form.give')); await see('후원');
  await press('input[name=amount][value=other]'); await type('other-amount', '10000'); await has(/The most you can give now is RM43\.65\./); await see('한도'); await type('other-amount', '43.65'); await shut(); await press('Give RM43.65'); await h1(p, 'ledger'); await has(/RM43 received of RM43[\s\S]*This need is paid for\./); await see('장부');
  bad.push(...p.errors.filter((e) => !/404/.test(e))); const w = await p.evaluate(() => document.documentElement.clientWidth); console.log(`CSS 폭 ${w}, 높이 ${Math.round(full)}, 키보드가 뜨면 ${keyboard}`);
} catch (e) { bad.push(e.message); if (p) bad.push(`멈춘 화면: ${(await p.text().catch(() => '')).slice(0, 200)}`); } finally {
  if (p) { await p.cdp('Page.navigate', { url: 'about:blank' }).catch(() => {}); await p.cdp('Storage.clearDataForOrigin', { origin: app.url, storageTypes: 'all' }).catch(() => {}); }
  await ph?.close(); await app.close();
}
console.log(bad.length ? [...new Set(bad)].join('\n') : '통과'); process.exitCode = bad.length ? 1 : 0;
