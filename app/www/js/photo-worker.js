// 사진 한 장씩: 해독 → 모델 입력과 화면용 사본 → 임베딩과 두 판정. 화면을 멈추지 않도록 Worker에서 돈다.
import { aimAt } from './aim.js';
import { SIZE, engine, infer } from './model.js';
import { preparePhoto } from './photo-input.js';

/** 64비트 지각 해시(16진수). 기록에만 남기고 판정에는 쓰지 않는다. 파이썬의 phash와 축소 방법이 달라 값이 조금 다를 수 있다. */
function phash(rgb) {
  const N = 32, B = SIZE / N, a = new Float64Array(N * N), low = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) { const p = (y * SIZE + x) * 3; a[Math.floor(y / B) * N + Math.floor(x / B)] += 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2]; }
  const cos = (k, i) => Math.cos(Math.PI * k * (2 * i + 1) / (2 * N)) * (k ? 1 : Math.SQRT1_2);
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s += a[y * N + x] * cos(u, x) * cos(v, y); low.push(s); }
  const mid = low.slice(1).sort((p, q) => p - q)[31];
  let hex = ''; for (let i = 0; i < 64; i += 4) hex += low.slice(i, i + 4).reduce((h, v) => h * 2 + (v > mid ? 1 : 0), 0).toString(16);
  return hex;
}

const jobs = {
  warm: async () => { await engine(); },
  async photo(args) {
    if (!('OffscreenCanvas' in self) || !OffscreenCanvas.prototype.convertToBlob) throw Object.assign(new Error('canvas'), { code: 'canvas' });
    return jobs.check(await preparePhoto(args));
  },
  async check({ width, height, display, rgb, cut, wide, keepRaw, ms }) {
    const start = performance.now();
    let r = null, inner = null;
    try { r = await infer(rgb); if (cut) inner = await infer(cut.rgb); } catch (e) { if (keepRaw) throw e; } // 점검을 못 해도 사진은 쓸 수 있다
    const checked = performance.now(), focus = wide && r && !r.notPet ? await aimAt(wide, { width, height }) : null; // 개·고양이를 못 찾은 사진은 가운데를 쓴다
    return { width, height, display, hash: phash(rgb), checked: !!r, embedding: r?.embedding ?? null, trimmed: inner?.embedding ?? null, score: r?.score ?? null, notPet: r?.notPet ?? false, focus,
      ...(keepRaw ? { raw: r.raw, box: cut?.box ?? null } : {}), ms: { ...ms, infer: checked - start, aim: (wide?.ms ?? 0) + performance.now() - checked } };
  },
};

let queue = Promise.resolve(); // 한 번에 한 장만 메모리에 올린다
onmessage = ({ data: { id, job, args } }) => {
  queue = queue.then(async () => {
    try { postMessage({ id, ok: await jobs[job](args) }); } catch (e) { postMessage({ id, error: { message: String(e?.message ?? e), code: e?.code ?? 'engine' } }); }
  });
};
