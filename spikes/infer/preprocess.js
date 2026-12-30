// 사진 해독 → 사진 전체를 224×224로 눌러 줄임 → 정규화.
// 기준은 평가 쪽 전처리(src/data/photo_cache.py의 shrink)다. 잘라 내지 않는다.
export async function preprocess(blob, mean, std) {
  const bmp = await createImageBitmap(blob, { resizeWidth: 224, resizeHeight: 224, resizeQuality: 'medium' });
  const c = new OffscreenCanvas(224, 224), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close();
  const d = g.getImageData(0, 0, 224, 224).data, n = 224 * 224, x = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) x[k * n + i] = (d[i * 4 + k] / 255 - mean[k]) / std[k];
  return x;
}
