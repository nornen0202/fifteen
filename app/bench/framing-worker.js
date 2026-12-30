// H6 측정용 Worker: 창마다 잠근 모델에 넣은 값. 앱의 model.js를 그대로 쓴다.
import { cropPixels, engine, infer, modelPixels } from '/js/model.js';
import { spans } from './framing-rule.js';

onmessage = async ({ data: { blob, counts } }) => {
  await engine(); const bmp = await createImageBitmap(blob), { width, height } = bmp, whole = await infer(modelPixels(bmp)), by = {}, t0 = performance.now();
  for (const n of counts) { by[n] = []; for (const [x0, x1] of spans(bmp, n)) { const r = await infer(cropPixels(bmp, [x0, 0, x1, height])); by[n].push({ z: r.z, score: r.score }); } }
  const ms = performance.now() - t0; bmp.close(); postMessage({ width, height, z: whole.z, notPet: whole.notPet, by, ms });
};
