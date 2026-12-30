// 파이썬 평가 쪽 축소(src/data/photo_cache.py의 shrink)와 같은 방법: Pillow의 BICUBIC(a=-0.5, 축소할 때 창을 넓힘).
// 가로를 먼저, 세로를 나중에 하고 단계마다 8비트로 반올림한다.
const cubic = (x) => { x = Math.abs(x); return x < 1 ? (1.5 * x - 2.5) * x * x + 1 : x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0; };

function windows(from, to) {
  const scale = from / to, fs = Math.max(1, scale), support = 2 * fs, out = [];
  for (let i = 0; i < to; i++) {
    const c = (i + 0.5) * scale, lo = Math.max(0, Math.trunc(c - support + 0.5)), hi = Math.min(from, Math.trunc(c + support + 0.5));
    const k = new Float64Array(hi - lo); let sum = 0;
    for (let j = 0; j < k.length; j++) sum += k[j] = cubic((j + lo + 0.5 - c) / fs);
    for (let j = 0; j < k.length; j++) k[j] /= sum;
    out.push([lo, k]);
  }
  return out;
}

const clip = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.floor(v + 0.5));

/** RGBA 픽셀(w×h)을 size×size RGB로 줄인다. */
export function resizeBicubic(rgba, w, h, size) {
  const wx = windows(w, size), wy = windows(h, size), mid = new Uint8Array(size * h * 3), out = new Uint8Array(size * size * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < size; x++) {
    const [lo, k] = wx[x]; let r = 0, g = 0, b = 0, p = (y * w + lo) * 4;
    for (let j = 0; j < k.length; j++, p += 4) { const c = k[j]; r += rgba[p] * c; g += rgba[p + 1] * c; b += rgba[p + 2] * c; }
    const q = (y * size + x) * 3; mid[q] = clip(r); mid[q + 1] = clip(g); mid[q + 2] = clip(b);
  }
  for (let y = 0; y < size; y++) {
    const [lo, k] = wy[y];
    for (let x = 0; x < size * 3; x++) {
      let v = 0, p = lo * size * 3 + x;
      for (let j = 0; j < k.length; j++, p += size * 3) v += mid[p] * k[j];
      out[y * size * 3 + x] = clip(v);
    }
  }
  return out;
}

/** Pillow의 draft와 같은 배율: 두 변이 모두 2×size 이상으로 남는 가장 큰 1/8, 1/4, 1/2. */
export const draftScale = (w, h, size) => [8, 4, 2].find((s) => Math.min(Math.floor(w / (2 * size)), Math.floor(h / (2 * size))) >= s) ?? 1;

/** 채널 우선, 정규화한 모델 입력 */
export function toTensor(rgb, mean, std) {
  const n = rgb.length / 3, x = new Float32Array(rgb.length);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) x[k * n + i] = (rgb[i * 3 + k] / 255 - mean[k]) / std[k];
  return x;
}
