import { qrcode } from '/vendor/qrcode/qrcode.mjs';
/** 주소 → 검은 칸 표(true/false) */
export function qrMatrix(text) {
  const q = qrcode(0, 'M');
  q.addData(text); q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
}
