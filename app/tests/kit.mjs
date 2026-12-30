// 화면 시험이 함께 쓰는 도구
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import jsQR from 'jsqr';
import { ARTIFACTS, ffmpeg } from '../paths.mjs';

export const OUT = path.join(ARTIFACTS, 'app'), SHOTS = path.join(OUT, 'shots');
for (const d of [SHOTS, path.join(OUT, 'tmp')]) await mkdir(d, { recursive: true });
const run = promisify(execFile);

/** 오류를 모으는 새 쪽. 저장소를 나누려고 쪽마다 브라우저 컨텍스트를 따로 쓴다. */
export async function open(browser, url, { width = 390, height = 844, hash = '#/' } = {}) {
  const page = await (await browser.createBrowserContext()).newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(`${url}/${hash}`);
  await page.waitForSelector('h1');
  return page;
}
export const h1 = (page, text, timeout = 30000) => page.waitForFunction((t) => document.querySelector('h1')?.textContent.includes(t), { timeout }, text);
export const text = (page) => page.$eval('main', (e) => e.innerText);
export const press = async (page, name) => { const e = await page.waitForSelector(`::-p-aria([name="${name}"])`); await e.scrollIntoView(); await e.click(); };
/** delay를 주면 사람처럼 글자마다 쉰다. 안 주면 순식간에 채워져 만든 사람에게 자동 확인의 안내가 붙는다. */
export const type = async (page, id, value, delay = 0) => { await page.$eval(`#${id}`, (e) => { e.value = ''; }); await page.type(`#${id}`, value, { delay }); };

export async function samples(page) { await page.evaluate(() => { location.hash = '#/make/photos'; }); await h1(page, 'Add photos'); await press(page, 'Try with sample photos'); await h1(page, 'Choose the cover', 60000); }
export async function story(page, { name = 'Oyen', lines = ['Found behind a kopitiam', 'Naps anywhere, purrs loudly', 'Ready for a quiet home'], need = 'cat-neuter', delay = 0 } = {}) {
  await press(page, 'Next: story and need'); await h1(page, 'Tell the story');
  await type(page, 'name', name, delay);
  for (const [i, l] of lines.entries()) await type(page, `line-${i + 1}`, l, delay);
  await page.click(`input[name=need][value=${need}]`);
}

/** 만든 영상의 바이트(저장소에서 꺼낸다) */
export const videoOf = async (page) => Buffer.from(await page.evaluate(async () => {
  const { store } = await import('/js/store.js'), c = (await store.campaigns())[0], u = new Uint8Array(await c.video.arrayBuffer());
  let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s);
}), 'base64');

export async function probe(file) {
  const { stdout } = await run(ffmpeg('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,nb_frames,pix_fmt:format=duration,size', '-of', 'json', file]);
  const { streams: [s], format: f } = JSON.parse(stdout);
  return { codec: s.codec_name, width: s.width, height: s.height, fps: s.avg_frame_rate, frames: Number(s.nb_frames), pix: s.pix_fmt, seconds: Number(f.duration), bytes: Number(f.size) };
}
/** 검은 구간(없어야 한다) */
export const blackParts = async (file) => { const { stderr } = await run(ffmpeg('ffmpeg'), ['-hide_banner', '-i', file, '-vf', 'blackdetect=d=0.03:pic_th=0.98:pix_th=0.06', '-an', '-f', 'null', '-']); return stderr.match(/black_start.*/g) ?? []; };
/** 영상 속 QR을 읽는다. scale로 줄여 휴대폰 화면 크기에서도 읽히는지 본다. */
export async function readQr(file, at, width = 720) {
  const height = width * 16 / 9, { stdout } = await run(ffmpeg('ffmpeg'), ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 });
  return jsQR(new Uint8ClampedArray(stdout), width, height)?.data ?? null;
}
/** 카드 PNG의 QR 내용과, QR 안에서 흑도 백도 아닌 픽셀 수(0이어야 칸이 픽셀에 딱 맞는다) */
export async function cardQr(file) {
  const { width, height } = await probe(file), { stdout } = await run(ffmpeg('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 });
  const r = jsQR(new Uint8ClampedArray(stdout), width, height); if (!r) return { text: null };
  const { topLeftCorner: a, bottomRightCorner: b } = r.location; let gray = 0;
  for (let y = Math.ceil(a.y) + 2; y < b.y - 2; y++) for (let x = Math.ceil(a.x) + 2; x < b.x - 2; x++) { const v = stdout[(y * width + x) * 4]; if (v > 8 && v < 247) gray++; }
  return { text: r.data, gray, width, height };
}
export { contrast, layout } from './browsers.mjs';
