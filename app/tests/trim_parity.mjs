// 여백 자르기의 브라우저 쪽. 앱이 쓰는 photos.js를 그대로 부른다. 사용법은 trim_parity.py
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ARTIFACTS } from '../serve.mjs';
import { launch } from './browser.mjs';

const dir = path.join(ARTIFACTS, 'app', 'trim'), ids = JSON.parse(await readFile(path.join(dir, 'ids.json'), 'utf8')), PAGES = 4;
const { url, browser, close } = await launch({ extra: [['/trim/', path.join(dir, 'photos')]] });
try {
  const got = await Promise.all(Array.from({ length: PAGES }, async (_, k) => {
    const page = await browser.newPage(); await page.goto(`${url}/model.lock.json`);
    return page.evaluate(async (names) => {
      const { readPhoto } = await import('/js/photos.js'), out = [];
      for (const n of names) { const r = await readPhoto(await (await fetch(`/trim/${n}.jpg`)).blob(), { display: false, keepRaw: true }); out.push([n, { box: r.box, trimmed: r.trimmed && btoa(String.fromCharCode(...new Uint8Array(r.trimmed.buffer))) }]); }
      return out;
    }, ids.filter((_, i) => i % PAGES === k));
  }));
  await writeFile(path.join(dir, 'browser.json'), JSON.stringify(Object.fromEntries(got.flat())));
  console.log(`${got.flat().length}장`);
} finally { await close(); }
