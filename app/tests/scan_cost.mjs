// 만들기에서 사진의 표식을 훑는 시간(jpegSize)을 workerd에서 잰다. 5장, 약 1MB. 기준: 평균 0.5ms 이하. 결과를 화면에만 낸다(기록은 results/raw/phase5_photo_scan.json).
// workerd 안의 시계는 계산하는 동안 멈춰 있어 밖에서 재고, 아무것도 훑지 않는 요청의 시간을 뺀다. 요청이 뜸한 서버처럼 막 켠 뒤의 첫 번째와, 이어서 부른 것을 따로 본다.
import { readFileSync } from 'node:fs';
import { startWorker } from '../server/local.mjs';
import { bareJpeg } from '../www/js/rules.js';

const files = process.argv.slice(2), photos = (files.length ? files : [1, 2, 3, 4, 5].map((i) => `app/www/samples/oyen-${i}.jpg`)).map((f) => bareJpeg(new Uint8Array(readFileSync(f)))), size = photos.reduce((a, p) => a + p.length, 0);
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1], mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, round = (v) => +v.toFixed(2), cold = [], next = [], warm = [];
for (let k = 0; k < 10; k++) {
  const w = await startWorker({ entry: 'tests/measure-worker.js', limits: {} }), hit = async (n) => { const t = performance.now(); await (await w.mf.dispatchFetch(`http://x/api/__scan?n=${n}`)).text(); return performance.now() - t; };
  try {
    await (await w.mf.dispatchFetch(`http://x/api/__scan?sizes=${encodeURIComponent(JSON.stringify(photos.map((p) => p.length)))}`, { method: 'POST', body: Buffer.concat(photos) })).text();
    const idle = []; for (let i = 0; i < 15; i++) idle.push(await hit(0)); const empty = mid(idle.slice(5));
    cold.push(await hit(1) - empty); for (let i = 0; i < 10; i++) next.push(await hit(1) - empty); await hit(200); warm.push((await hit(200) - empty) / 200);
  } finally { await w.stop(); }
}
console.log(JSON.stringify({ photos: photos.length, bytes: size, first_ms: { mean: round(mean(cold)), max: round(Math.max(...cold)), all: cold.map(round) }, next_ten_ms: { mean: round(mean(next)), median: round(mid(next)) }, warmed_up_ms: round(mean(warm)) }));
