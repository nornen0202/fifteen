// 반려인 한 명의 흐름이 쓰는 서버 자원과, 캠페인이 쌓일수록 늘어나는 읽기를 잰다. 결과: results/raw/phase4_pet_cost.json (쓰는 곳: src/phase4/economics.py)
// server_cost.mjs의 흐름에는 반려인이 없다. 여기도 에뮬레이터의 값이고 플랫폼 실측이 아니다.
import { writeFile } from 'node:fs/promises';
import { launch } from './browser.mjs';
import { h1, open, press, samples, story, type } from './kit.mjs';
import { CRON } from '../www/js/rules.js';

const app = await launch({ entry: 'tests/measure-worker.js' }), { worker: w, url } = app, get = (p, o) => w.mf.dispatchFetch(`http://x/api/${p}`, o);
const cost = async () => (await get('__cost')).json(), pick = ({ rows_read, rows_written, kv_get, kv_put, by_route }) => ({ worker_requests: Object.values(by_route).reduce((a, r) => a + r.requests, 0), rows_read, rows_written, kv_get, kv_put, by_route });
const step = async (f) => { await cost(); await f(); await new Promise((ok) => setTimeout(ok, 700)); return pick(await cost()); };
/** 진짜 캠페인 하나를 베껴 확인된 보호소의 캠페인을 n개로 만든다. 등록 기록도 하나씩 붙인다(임베딩은 비움: 읽는 행 수만 본다). files: 맨 뒤 몇 개에는 자기 사진을 준다(목록은 최근 6개를 보여 준다) */
async function fill(n, from, files = 0) {
  const row = await w.db.prepare('SELECT * FROM campaigns WHERE id = ?').bind(from).first(), have = await w.db.prepare("SELECT COUNT(*) n FROM campaigns WHERE shelter = 's1'").first('n'), keys = Object.keys(row);
  const photo = files && await w.kv.get(row.photos, 'arrayBuffer'); for (let k = n - files; k < n; k++) await w.kv.put(`own${k}-aaaaaaaaaaaaaaaa`, photo);
  for (let i = have; i < n; i += 50) await w.db.batch(Array.from({ length: Math.min(50, n - i) }, (_, k) => i + k).flatMap((k) => { const id = `copy${String(k).padStart(4, '0')}`, r = { ...row, id, shelter: 's1', expires: null, created: 1e12 + k, photos: k >= n - files ? `own${k}-aaaaaaaaaaaaaaaa` : row.photos }; return [w.db.prepare(`INSERT INTO campaigns (${keys}) VALUES (${keys.map(() => '?')})`).bind(...keys.map((c) => r[c])), w.db.prepare("INSERT INTO registers (created, campaign, shelter, device, stats, vectors) VALUES (?, ?, 's1', '', '{}', '')").bind(1e12 + k, id)]; }));
}
const FEW = 60, MANY = 720, linger = () => new Promise((ok) => setTimeout(ok, 5200)); // 화면은 캠페인을 5초 동안 기억한다. 사람은 그보다 오래 머무므로 다시 묻는 것까지 센다
try {
  const p = await open(app.browser, url); await samples(p); await story(p); await press(p, 'Make the reel'); await h1(p, 'is ready', 60000); const base = (await p.$eval('a.button.big', (e) => e.href)).match(/#\/c\/(\w+)/)[1]; await p.browserContext().close();
  await w.db.prepare("INSERT INTO shelters (id, name, status, created) VALUES ('s1', 'Checked shelter', 'verified', 0)").run(); await fill(FEW, base, 6);
  const q = await open(app.browser, url), out = {};
  out.reel = await step(async () => { await q.evaluate(() => { location.hash = '#/pet/photos'; }); await h1(q, 'Add photos'); await press(q, 'Try with sample photos'); await h1(q, 'Choose the cover', 60000); await press(q, 'Next: story and who to help'); await h1(q, 'choose who to help'); await type(q, 'name', 'Milo'); await q.click('input[name=help][value^=copy]'); await linger(); await press(q, 'Make the reel'); await h1(q, 'Milo’s reel is ready', 90000); });
  out.full_version = await step(async () => { await linger(); await press(q, 'Make the full version'); await q.waitForSelector('a[href*="?pet="]', { timeout: 60000 }); });
  out.gift = await step(async () => { await linger(); await q.click('a[href*="?pet="]'); await h1(q, 'Help'); await linger(); await press(q, 'Give RM25'); await h1(q, 'ledger'); await linger(); await q.click('main a.button.big'); await h1(q, 'Milo’s reel is ready'); });
  const grow = async (n) => { await fill(n, base); const list = await step(async () => { await (await get('campaigns')).text(); }), clean = await step(async () => { await (await w.mf.getWorker()).scheduled({ cron: CRON.daily }); }); return { campaigns: await w.db.prepare('SELECT COUNT(*) n FROM campaigns').first('n'), list_rows_read: list.rows_read, cleanup_rows_read: clean.rows_read }; };
  await grow(FEW); /* 첫 청소는 지울 것이 있어 다르다 */ const a = await grow(FEW), b = await grow(MANY), per = (k) => (b[k] - a[k]) / (b.campaigns - a.campaigns);
  await writeFile('results/raw/phase4_pet_cost.json', `${JSON.stringify({ measured: new Date().toISOString().slice(0, 10), note: '로컬 에뮬레이터(miniflare)로 반려인 한 명의 흐름을 잰 것. 확인된 보호소의 캠페인 60개가 있을 때. 실제 플랫폼에서 재지 않았다', steps: out, growth: { few: a, many: b, list_rows_per_campaign: per('list_rows_read'), cleanup_rows_per_campaign: per('cleanup_rows_read') } }, null, 1)}\n`);
  console.log(JSON.stringify({ out, a, b }, null, 1)); if (q.errors.length) throw new Error(q.errors.join());
} finally { await app.close(); }
