// 둘레의 단색 여백과 캡처 테두리를 찾는다. 파이썬의 src/phase3/trim.py와 같은 규칙이고 값도 같아야 한다.
// 줄의 픽셀 95% 이상이 그 줄의 중앙값과 채널마다 6 이하로 다르면 단색 줄. 12줄보다 짧게 이어진 단색 아닌 구간(글자, 단추 줄)은 여백으로 본다.
export const RULE = { tol: 6, share: 0.95, island: 12, minSide: 0.15, maxArea: 0.9 };

/** n×n RGB에서 [a0, a1) 줄마다, 그 줄의 [b0, b1) 칸이 단색인지. rows가 거짓이면 세로줄을 본다. */
function flat(rgb, n, a0, a1, b0, b1, rows) {
  const m = b1 - b0, need = Math.ceil(RULE.share * m), out = [], bins = new Uint16Array(256), mid = [0, 0, 0], at = (a, b) => (rows ? a * n + b : b * n + a) * 3;
  for (let a = a0; a < a1; a++) {
    for (let k = 0; k < 3; k++) { bins.fill(0); for (let b = b0; b < b1; b++) bins[rgb[at(a, b) + k]]++; let v = -1, s = 0; while (s <= m >> 1) s += bins[++v]; mid[k] = v; }
    let near = 0;
    for (let b = b0; b < b1; b++) { const p = at(a, b); if (Math.abs(rgb[p] - mid[0]) <= RULE.tol && Math.abs(rgb[p + 1] - mid[1]) <= RULE.tol && Math.abs(rgb[p + 2] - mid[2]) <= RULE.tol) near++; }
    out.push(near >= need);
  }
  return out;
}

/** 단색이 아닌 줄이 island개 이상 이어진 첫 구간의 시작과 마지막 구간의 끝 */
function peel(f) {
  let first = -1, end = 0;
  for (let i = 0; i < f.length;) { if (f[i]) { i++; continue; } let j = i; while (j < f.length && !f[j]) j++; if (j - i >= RULE.island) { if (first < 0) first = i; end = j; } i = j; }
  return first < 0 ? null : [first, end];
}

/** 남길 자리 [왼쪽, 위, 오른쪽, 아래](n 기준). 자를 것이 거의 없거나 남는 것이 너무 작으면 null */
export function trimBox(rgb, n) {
  const y = peel(flat(rgb, n, 0, n, 0, n, true)); if (!y) return null;
  const x = peel(flat(rgb, n, 0, n, y[0], y[1], false)); if (!x) return null;
  const z = peel(flat(rgb, n, y[0], y[1], x[0], x[1], true)); if (!z) return null;
  const y0 = y[0] + z[0], y1 = y[0] + z[1], w = x[1] - x[0], h = y1 - y0;
  return Math.min(w, h) < RULE.minSide * n || w * h > RULE.maxArea * n * n ? null : [x[0], y0, x[1], y1];
}

/** n 기준 자리를 원본 픽셀로. 8의 배수로 맞추고 끝은 사진 끝을 넘지 않는다. */
export function trimPixels([x0, y0, x1, y1], n, w, h) {
  const lo = (v, m) => Math.floor(Math.floor(v * m / n + 7) / 8) * 8, hi = (v, m) => (v === n ? m : Math.floor(Math.floor(v * m / n) / 8) * 8);
  return [lo(x0, w), lo(y0, h), hi(x1, w), hi(y1, h)];
}
