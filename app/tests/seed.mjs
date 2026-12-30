// 예시 캠페인(Kopi) 사진의 임베딩을 앱과 같은 경로로 계산해 app/www/samples/kopi-embeddings.json에 적는다. 모델이나 예시 사진이 바뀔 때만 돌린다.
import { writeFile } from 'node:fs/promises';
import { launch } from './browser.mjs';
const { url, browser, close } = await launch();
try {
  const page = await browser.newPage();
  await page.goto(`${url}/model.lock.json`);
  const out = await page.evaluate(async () => {
    const { readPhoto } = await import('/js/photos.js'), { seed, samplePhoto, SAMPLE } = await import('/js/seed.js'), rows = [], b64 = (f) => btoa(String.fromCharCode(...new Uint8Array(f.buffer)));
    for (const p of (await seed.campaign()).photos) rows.push(b64((await readPhoto(p.blob, { display: false })).embedding));
    const scores = []; for (const f of SAMPLE) { const r = await readPhoto(await samplePhoto(f)); scores.push([f, r.score, r.notPet, r.ms]); }
    return { rows, scores };
  });
  await writeFile(new URL('../www/samples/kopi-embeddings.json', import.meta.url), `${JSON.stringify(out.rows)}\n`);
  console.log(out.rows.length, JSON.stringify(out.scores));
} finally { await close(); }
