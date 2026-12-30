// 배포한 주소에서 한 바퀴 돈다: 만들기 → 영상 속 QR → 다른 브라우저에서 후원 → 만든 쪽의 장부 → 신고와 정리 → 고정 → 지우기. 약 1분.
// 하루 100건 가운데 1건을 쓰고, 만든 것은 스스로 지운다. 다른 사람의 페이지는 건드리지 않는다. wrangler에 로그인한 PC에서만 된다.
// 사용: node app/tests/live.mjs <주소> [--switch]    --switch면 만들기를 10초쯤 닫아 본다(그동안 방문자도 QR 없는 영상을 받는다)
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { CHROME } from '../paths.mjs';
import { clear, pin, place, setSwitch, status, takedown } from '../server/ops.mjs';
import { PIN_UNTIL } from '../www/js/rules.js';
import { OUT, h1, open, press, readQr, samples, story, text, videoOf } from './kit.mjs';

const url = process.argv[2]?.replace(/\/$/, ''); if (!/^https:/.test(url ?? '')) { console.error('사용: live.mjs https://<주소> [--switch]'); process.exit(2); }
const p = place(null), t0 = Date.now(), id = (l) => l.match(/#\/c\/(\w+)/)[1], bad = [], launch = () => puppeteer.launch({ ...CHROME, headless: true, args: ['--no-first-run'] });
const ok = (name, yes, got = '') => { if (!yes) bad.push(name); console.log(`${((Date.now() - t0) / 1000).toFixed(0)}초 ${yes ? '통과' : '실패'}  ${name}${got !== '' ? ` (${typeof got === 'string' ? got : JSON.stringify(got)})` : ''}`); };
const make = async (page, name) => { await samples(page); await story(page, { name, lines: ['A test page, deleted soon'], delay: 20 }); await press(page, 'Make the reel'); await h1(page, 'is ready', 90_000); return page.$eval('a.button.big', (e) => e.href).catch(() => null); };
let link, one, two;
try {
  const before = status(p); [one, two] = await Promise.all([launch(), launch()]); const a = await open(one, url); link = await make(a, 'Test page'); ok('만들기', !!link, link ?? (await text(a)).slice(0, 300)); if (!link) throw new Error('페이지가 만들어지지 않았다');
  const file = path.join(OUT, 'tmp', 'live.mp4'); await writeFile(file, await videoOf(a)); const qr = await readQr(file, 13.5, 360); ok('영상 속 QR이 그 페이지의 주소', qr === link);
  const b = await open(two, url, { hash: new URL(qr).hash }); await h1(b, 'Help Test page'); await press(b, 'Give RM25'); await h1(b, 'ledger'); ok('다른 브라우저에서 후원', /RM49\.62 received of RM120/.test(await text(b)));
  await a.goto(`${qr}/ledger`); await a.reload(); await h1(a, 'ledger'); ok('만든 쪽의 장부에 보임', /RM49\.62 received of RM120/.test(await text(a)));
  await b.goto(qr); await b.reload(); await h1(b, 'Help Test page'); await b.click('.report summary'); await b.click('.report input[value=untrue]'); await press(b, 'Send report'); await b.waitForFunction(() => document.querySelector('main').innerText.includes('Your report is saved'));
  const seen = status(p); ok('신고가 status에 보임', seen.attention && seen.reports.some((r) => r.campaign === id(link))); clear(p, id(link)); ok('정리하면 사라짐', !status(p).reports.some((r) => r.campaign === id(link)));
  const pinned = pin(p, id(link)); ok('고정: D1의 기한과 KV 사진의 기한', pinned.done && Date.parse(pinned.until) === Date.parse(PIN_UNTIL), pinned.until); await b.reload(); await h1(b, 'Help Test page'); ok('고정한 페이지의 안내', /from our demo video\. Gifts reset every hour/.test(await text(b)));
  if (process.argv.includes('--switch')) { let c; try { setSwitch(p, 'make'); c = await open(one, url); const none = await make(c, 'Closed'); ok('닫힌 동안: 영상은 되고 주소는 없음', !none && /switched off for now/.test(await text(c))); } finally { setSwitch(p, before.switch === 'open' ? '' : before.switch === 'make-closed' ? 'make' : 'all'); } }
  await a.evaluate((h) => { location.hash = h; }, new URL(qr).hash); await press(a, 'Delete this page'); await press(a, 'Delete for good'); await h1(a, 'Fifteen'); const gone = await fetch(`${url}/api/campaigns/${id(link)}`); ok('지우면 404', gone.status === 404); await gone.arrayBuffer();
  const after = status(p); ok('남은 것이 없음', !after.pinned.some((x) => x.campaign === id(link)) && after.storage.campaigns <= before.storage.campaigns + 5, { campaigns: after.storage.campaigns, made_today: after.today_utc.made, switch: after.switch }); if (gone.status === 404) link = null;
  ok('화면 오류 없음', !a.errors.length && !b.errors.length, [...a.errors, ...b.errors].join() || '');
} catch (e) { bad.push('중단'); console.log(String(e.stack ?? e).slice(0, 900)); } finally { if (link) console.log('남은 페이지를 내림', takedown(p, id(link)).done); await Promise.all([one?.close(), two?.close()]); }
console.log(bad.length ? `실패 ${bad.length}건: ${bad.join(', ')}` : `모두 통과, ${((Date.now() - t0) / 1000).toFixed(0)}초`); process.exitCode = bad.length ? 1 : 0;
