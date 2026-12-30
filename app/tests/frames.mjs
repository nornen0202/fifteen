// 이야기 구간의 모든 프레임에서 사진이 차지하는 면적과 단색 바탕을 잰다. 사진 자리에 자홍색 판을 넣어 같은 그리기 코드로 센다.
// 사용: node app/tests/frames.mjs [--save]   (--save면 눈으로 볼 프레임 모음을 산출물 폴더에 남긴다)
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, open } from './kit.mjs';

const save = process.argv.includes('--save'), { url, browser, close } = await launch();
try {
  const page = await open(browser, url), rows = await page.evaluate(async (save) => {
    const { drawFrame, plan, STORY, W, H } = await import('/js/reel.js'), { reelOf } = await import('/js/view.js'), { fontsReady } = await import('/js/render.js'), { seed, SAMPLE, FRAMING, samplePhoto } = await import('/js/seed.js');
    await fontsReady();
    const kopi = await seed.campaign(), oyen = { ...kopi, id: 'oyen', name: 'Oyen', need: { label: 'Cat spay/neuter', cents: 12000 }, captions: ['Found behind a kopitiam', 'Naps anywhere, purrs loudly', 'Ready for a quiet home'], photos: await Promise.all(['oyen-1.jpg', ...SAMPLE.filter((f) => f !== 'oyen-1.jpg')].map(async (f) => ({ blob: await samplePhoto(f), ...FRAMING[f] }))) }, out = [];
    for (const c of [oyen, kopi]) {
      const reel = await reelOf(c), timeline = plan(reel), k = 0.25, small = Object.assign(document.createElement('canvas'), { width: W * k, height: H * k }), g = small.getContext('2d', { alpha: false, willReadFrequently: true });
      const flat = { ...reel, photos: reel.photos.map((p) => { const i = Object.assign(document.createElement('canvas'), { width: p.width, height: p.height }), q = i.getContext('2d'); q.fillStyle = '#FF00FF'; q.fillRect(0, 0, p.width, p.height); return { ...p, image: i }; }) };
      let sum = 0, low = 1, blue = 0;
      for (let n = 0; n < STORY; n++) {
        g.setTransform(k, 0, 0, k, 0, 0); drawFrame(g, flat, n, timeline);
        const d = g.getImageData(0, 0, W * k, H * k).data; let a = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { if (d[i] > 240 && d[i + 1] < 15 && d[i + 2] > 240) a++; else if (Math.abs(d[i] - 31) + Math.abs(d[i + 1] - 63) + Math.abs(d[i + 2] - 214) < 12) b++; }
        const all = d.length / 4; sum += a / all; low = Math.min(low, a / all); blue = Math.max(blue, b / all);
      }
      let sheet = null;
      if (save) {
        const s = Object.assign(document.createElement('canvas'), { width: 216 * 9, height: 384 * 3 }), q = s.getContext('2d');
        for (let j = 0; j < 27; j++) { q.setTransform(0.3, 0, 0, 0.3, j % 9 * 216, Math.floor(j / 9) * 384); q.save(); q.beginPath(); q.rect(0, 0, W, H); q.clip(); drawFrame(q, reel, Math.min(449, Math.round(j * (STORY + 30) / 26)), timeline); q.restore(); }
        sheet = s.toDataURL('image/jpeg', 0.85).split(',')[1];
      }
      out.push({ name: c.name, photo_mean: sum / STORY, photo_min: low, blue_max: blue, captions_s: timeline.lines.map((l) => (l.to - l.from) / 30), shots_s: timeline.shots.map((x) => x.len / 30), sheet });
    }
    return out;
  }, save);
  for (const { sheet, ...r } of rows) {
    console.log(JSON.stringify(r));
    if (sheet) await writeFile(path.join(OUT, 'tmp', `frames-${r.name.toLowerCase()}.jpg`), Buffer.from(sheet, 'base64'));
    assert.ok(r.photo_mean >= 0.7, '사진 면적 평균 70% 이상'); assert.ok(r.blue_max <= 0.3, '단색 바탕 30% 이하');
    assert.ok(r.captions_s.every((s) => s >= 2.5 && s <= 4.5), '문구 2.5~4.5초');
  }
  assert.deepEqual(page.errors, []); console.log('통과');
} catch (e) { console.error(String(e.stack ?? e).slice(0, 1200)); process.exitCode = 1; } finally { await close(); }
