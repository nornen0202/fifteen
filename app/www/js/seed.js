// 완성된 예시. 이름, 이야기, 후원은 모두 지어낸 것이고 사진 출처는 samples/credits.json에 있다.
import { SPONSOR, matchLimit } from './money.js';

const json = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });
export const credits = () => (credits.once ??= json('/samples/credits.json'));

/** 예시 사진마다 미리 정한 초점. 보여 주는 방법은 사진 모양에 맞는 기본값을 쓴다. */
export const FRAMING = {
  'oyen-1.jpg': { focus: { x: 0.5, y: 0.45 } }, 'oyen-2.jpg': { focus: { x: 0.27, y: 0.45 } }, 'oyen-3.jpg': { focus: { x: 0.36, y: 0.5 } }, 'oyen-4.jpg': { focus: { x: 0.4, y: 0.5 } }, 'oyen-5.jpg': { focus: { x: 0.44, y: 0.45 } },
  'kopi-1.jpg': { focus: { x: 0.36, y: 0.4 } }, 'kopi-2.jpg': { focus: { x: 0.74, y: 0.4 } }, 'kopi-3.jpg': { focus: { x: 0.65, y: 0.45 } }, 'kopi-4.jpg': { focus: { x: 0.56, y: 0.5 } },
};
export const samplePhoto = async (file) => (await fetch(`/samples/${file}`)).blob();
export const SAMPLE = ['oyen-5.jpg', 'oyen-3.jpg', 'oyen-1.jpg', 'oyen-2.jpg', 'oyen-4.jpg'];

const at = (d) => Date.parse(`2026-12-${d}T10:00:00+08:00`);
const gift = (n, d, cents, method, fee) => ({ id: `seed-${n}`, campaign: 'kopi', at: at(d), cents, method, fee, net: cents - fee, match: cents, simulated: true });
export const seed = {
  id: 'kopi',
  gifts: [gift(1, 21, 2000, 'ewallet', 30), gift(2, 22, 1000, 'qr', 15), gift(3, 24, 2500, 'fpx', 125)],
  campaign: () => (seed.once ??= (async () => {
    const embeddings = await json('/samples/kopi-embeddings.json').catch(() => []);
    const photos = await Promise.all(['kopi-1.jpg', 'kopi-3.jpg', 'kopi-2.jpg', 'kopi-4.jpg'].map(async (f, i) => ({ blob: await samplePhoto(f), ...FRAMING[f], embedding: embeddings[i] ? new Float32Array(Uint8Array.from(atob(embeddings[i]), (c) => c.charCodeAt(0)).buffer) : null })));
    return { id: 'kopi', at: at(20), shelter: { id: 'demo', name: 'Demo shelter' }, name: 'Kopi', captions: ['Waited by the same gate', 'Learned to sit in two days', 'Leans on you when you stop'], need: { label: 'Dog spay/neuter', cents: 18000 }, match: { sponsor: SPONSOR, limit: matchLimit(18000) }, photos, review: [], video: null, example: true };
  })().catch((e) => { seed.once = null; throw e; })),
};
