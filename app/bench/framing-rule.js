// 가로 사진에서 동물이 있는 쪽 고르기(H6). 시험에서 기준에 못 미쳐 앱에는 넣지 않았다. 규칙과 결과는 results/phase5-framing.md에 있다.
// 화면과 같은 폭의 창을 왼쪽 끝에서 오른쪽 끝까지 두고, 창마다 잠근 모델에 넣은 값으로 가로 초점을 정한다.
import { CENTER, W, panRect } from '../www/js/reel.js';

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
