// 잠근 모델을 한 번 올려 두고, 사진(이나 그 일부)을 224×224로 줄여 넣는다. 사진 Worker와 측정 도구가 함께 쓴다.
import { draftScale, resizeBicubic, toTensor } from './shrink.js';

export const SIZE = 224;
let ready;

async function bytes(url, sha256) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await r.arrayBuffer();
  if (crypto.subtle) { // 보안 컨텍스트에서만 있다
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
    if (Array.from(d, (v) => v.toString(16).padStart(2, '0')).join('') !== sha256) throw new Error(`${url}: checksum mismatch`);
  }
  return b;
}

async function load() {
  const lock = await (await fetch('/model.lock.json')).json();
  const [ort, model, heads] = await Promise.all([import('/vendor/ort/ort.wasm.min.mjs'), bytes('/model/model.onnx', lock.files['model.onnx'].sha256), bytes('/model/heads.bin', lock.files['heads.bin'].sha256)]);
  ort.env.wasm.wasmPaths = '/vendor/ort/';
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const w = new Float32Array(heads);
  return { ort, session, lock, score: w.subarray(0, lock.dim), pet: w.subarray(lock.dim) };
}
export const engine = () => (ready ??= load().catch((e) => { ready = undefined; throw e; }));

// Worker가 그릴 수 없는 환경에서는 같은 크기로 문서의 캔버스에 그린다.
const canvas = (width, height) => typeof document === 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
export const draw = (bmp, w, h) => { const c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'medium'; g.drawImage(bmp, 0, 0, w, h); return [c, g]; };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** 224×224로 줄인 픽셀. 큰 사진은 파이썬의 draft처럼 먼저 1/2, 1/4, 1/8로 줄인다. */
export function modelPixels(bmp) {
  const s = draftScale(bmp.width, bmp.height, SIZE), w = Math.ceil(bmp.width / s), h = Math.ceil(bmp.height / s);
  const [, g] = draw(bmp, w, h);
  return resizeBicubic(g.getImageData(0, 0, w, h).data, w, h, SIZE);
}

/** 사진의 일부(원본 픽셀, 왼쪽과 위는 8의 배수)를 224×224로 */
export function cropPixels(bmp, [x0, y0, x1, y1]) {
  const s = draftScale(x1 - x0, y1 - y0, SIZE), w = Math.ceil(x1 / s) - x0 / s, h = Math.ceil(y1 / s) - y0 / s;
  const c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'medium'; g.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, 0, 0, w, h);
  return resizeBicubic(g.getImageData(0, 0, w, h).data, w, h, SIZE);
}
export async function infer(rgb) {
  const { ort, session, lock, score, pet } = await engine();
  const out = await session.run({ input: new ort.Tensor('float32', toTensor(rgb, lock.mean, lock.std), [1, 3, SIZE, SIZE]) });
  const raw = Float32Array.from(out.feature.data), len = Math.sqrt(dot(raw, raw)) || 1;
  const embedding = raw.map((v) => v / len);
  const z = dot(embedding, pet) + lock.not_pet.bias;
  return { raw, embedding, score: dot(raw, score) + lock.score.bias, z, notPet: z >= lock.not_pet.threshold };
}
