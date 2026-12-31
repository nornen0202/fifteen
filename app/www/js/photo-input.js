import { windowPixels } from './aim.js';
import { SIZE, cropPixels, draw, modelPixels } from './model.js';
import { trimBox, trimPixels } from './trim.js';

const DISPLAY = 1600;

/** 여백을 자른 사본의 224×224 픽셀. 자를 것이 없으면 null */
function trimmedPixels(bmp, rgb) {
  const box = trimBox(rgb, SIZE);
  return box && { box, rgb: cropPixels(bmp, trimPixels(box, SIZE, bmp.width, bmp.height)) };
}

/** Worker와 문서에서 같은 방향, 축소, 여백 규칙으로 모델 입력과 화면용 사본을 만든다. aim이면 가로 사진의 창도 만든다(limit은 시험용). */
export async function preparePhoto({ blob, display = true, keepRaw = false, aim = false, limit }) {
  const t0 = performance.now();
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { throw Object.assign(new Error('decode'), { code: 'decode' }); }
  try {
    const { width, height } = bmp, rgb = modelPixels(bmp), cut = trimmedPixels(bmp, rgb), t1 = performance.now();
    let copy = null;
    if (display) {
      const s = Math.min(1, DISPLAY / Math.max(width, height)), [c] = draw(bmp, Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s)));
      copy = c.convertToBlob ? await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 }) : await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
      if (!copy) throw new Error('JPEG');
    }
    const ms = { decode: t1 - t0, copy: performance.now() - t1 };
    return { width, height, display: copy, rgb, cut, wide: aim ? await windowPixels(bmp, limit) : null, keepRaw, ms };
  } finally { bmp.close(); }
}
