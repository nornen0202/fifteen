// 합격 기준 1의 브라우저 쪽. 앱이 쓰는 photos.js(Worker: 해독 → 축소 → 정규화 → WASM)를 그대로 부른다.
// 사용: python -m app.tests.parity pick → node app/tests/parity.mjs → python -m app.tests.parity compare
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ARTIFACTS } from '../serve.mjs';
import { launch } from './browser.mjs';

const dir = path.join(ARTIFACTS, 'app', 'parity'), ids = JSON.parse(await readFile(path.join(dir, 'ids.json'), 'utf8')), PAGES = 2;
const { url, browser, close } = await launch({ extra: [['/parity/', path.join(dir, 'photos')]] });
try {
  const t0 = Date.now(), parts = Array.from({ length: PAGES }, (_, k) => ids.filter((_, i) => i % PAGES === k));
  const got = await Promise.all(parts.map(async (part) => {
    const page = await browser.newPage(); // 쪽마다 Worker가 따로 있다
    await page.goto(`${url}/model.lock.json`);
    return page.evaluate(async (names) => {
      const { readPhoto } = await import('/js/photos.js'), out = [];
      for (const n of names) {
        const r = await readPhoto(await (await fetch(`/parity/${n}.jpg`)).blob(), { display: false, keepRaw: true });
        out.push([n, r.score, btoa(String.fromCharCode(...new Uint8Array(r.raw.buffer))), r.ms]);
      }
      return out;
    }, part);
  }));
  const by = new Map(got.flat().map(([n, ...r]) => [n, r])), rows = ids.map((n) => by.get(n));
  await writeFile(path.join(dir, 'browser.bin'), Buffer.concat(rows.map((r) => Buffer.from(r[1], 'base64'))));
  await writeFile(path.join(dir, 'browser_scores.json'), JSON.stringify(rows.map((r) => r[0])));
  const med = (k) => rows.map((r) => r[2][k]).sort((a, b) => a - b)[rows.length >> 1].toFixed(1);
  console.log(`${rows.length}장, ${((Date.now() - t0) / 1000).toFixed(1)}초, 중앙값 해독·축소 ${med('decode')}ms, 추론 ${med('infer')}ms`);
} finally { await close(); }
