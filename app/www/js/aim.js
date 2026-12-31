// 가로 사진에서 동물이 있는 쪽 고르기. 시험(H6)에서는 기준에 못 미쳤고, 만든 사람이 비교 그림을 보고 골라 넣었다. 규칙과 결과는 results/phase5-framing.md에 있다.
// 화면과 같은 폭의 창을 왼쪽 끝에서 오른쪽 끝까지 두고, 창마다 잠근 모델에 넣은 값으로 가로 초점을 정한다.
import { cropPixels, infer } from './model.js';
import { CENTER, panRect } from './reel.js';

/** 개발 사진 100장에서 고른 값. 바꾸지 않는다. limit은 사진 한 장에 더 쓸 수 있는 시간(ms)이다. */
export const AIM = { n: 3, by: 'mean', T: 2, limit: 3000 };

/** 창 폭의 절반(사진 폭에 대한 비율, 확대하지 않았을 때) */
const halfOf = (p) => { const [, , w, h] = panRect(p); return w / 2 / (p.width * Math.max(w / p.width, h / p.height)); };
/** 창 n개의 가운데(0~1) */
export const centers = (p, n) => { const half = halfOf(p); return Array.from({ length: n }, (_, i) => half + (1 - 2 * half) * (n > 1 ? i / (n - 1) : 0.5)); };
/** 창 n개의 원본 픽셀 [x0, x1]. 축소 배율(8 이하)에 맞게 왼쪽을 8의 배수로 둔다 */
export const spans = (p, n) => { const half = halfOf(p); return centers(p, n).map((c) => [Math.max(0, Math.floor((c - half) * p.width / 8) * 8), Math.min(p.width, Math.round((c + half) * p.width))]); };

/** 창마다의 값 { z: 2a 회귀 값(낮을수록 개·고양이), score } → 가로 초점 */
export function pickX(rows, at, { by, T }) {
  if (by !== 'mean') { const v = rows.map((r) => (by === 'pet' ? -r.z : r.score)); return at[v.indexOf(Math.max(...v))]; }
  const low = Math.min(...rows.map((r) => r.z)), w = rows.map((r) => Math.exp((low - r.z) / T)), all = w.reduce((a, b) => a + b, 0);
  return w.reduce((a, k, i) => a + k * at[i], 0) / all;
}
export const focusOf = (rows, p, rule) => ({ x: pickX(rows, centers(p, rows.length), rule), y: CENTER.y });

/** 가로 사진의 창마다 모델에 넣을 픽셀. 가로가 아니거나, 못 만들거나, 시간이 다 되면 null */
export async function windowPixels(bmp, limit = AIM.limit) {
  if (bmp.width <= bmp.height) return null;
  const t0 = performance.now(), rgb = [];
  try {
    for (const [x0, x1] of spans(bmp, AIM.n)) {
      if (performance.now() - t0 >= limit) return null;
      rgb.push(cropPixels(bmp, [x0, 0, x1, bmp.height]));
      if (typeof document !== 'undefined') await new Promise((ok) => setTimeout(ok)); // 문서에서 그릴 때는 화면이 멈추지 않게 한 창마다 쉰다
    }
  } catch { return null; }
  const ms = performance.now() - t0; return { rgb, ms, left: limit - ms };
}

/** 창마다 추론해 고른 초점. auto는 사람이 아니라 모델이 골랐다는 표시다. 실패하거나 시간이 다 되면 null이고, 그러면 앱은 가운데를 쓴다. */
export async function aimAt({ rgb, left }, size) {
  const t0 = performance.now(), rows = [];
  try { for (const w of rgb) { if (performance.now() - t0 >= left) return null; rows.push(await infer(w)); } } catch { return null; }
  const f = focusOf(rows, size, AIM); return Number.isFinite(f.x) ? { ...f, auto: true } : null;
}
