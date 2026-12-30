// 브라우저 전처리가 사진 전체를 224×224로 쓰는지 본다(가짜 캔버스). 사용: node --test tests/preprocess.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preprocess } from '../spikes/infer/preprocess.js';

test('사진 전체를 224×224로 줄이고 채널 순서와 정규화가 맞다', async () => {
  const seen = {};
  globalThis.createImageBitmap = async (_, o) => { seen.size = [o.resizeWidth, o.resizeHeight]; return { close() {} }; };
  globalThis.OffscreenCanvas = class {
    getContext() { return { drawImage: (_, ...at) => { seen.at = at; }, getImageData: () => ({ data: Uint8Array.from({ length: 4 * 224 * 224 }, (_, i) => [255, 0, 51, 255][i % 4]) }) }; }
  };
  const x = await preprocess({}, [0, 0.5, 0.2], [1, 0.25, 1]), n = 224 * 224;
  assert.deepEqual(seen, { size: [224, 224], at: [0, 0] });
  assert.equal(x.length, 3 * n);
  assert.deepEqual([x[0], x[n - 1], x[n], x[2 * n - 1]], [1, 1, -2, -2]);
  assert.ok(Math.abs(x[2 * n]) < 1e-6);
});
