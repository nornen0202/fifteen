// 화면 쪽에서 쓰는 영상 기능: 미리 보기, 영상 만들기, 카드
import { W, H, FPS, FRAMES, drawAsk, drawFrame, plan } from './reel.js';

export const FONTS = [['Gabarito', '/fonts/gabarito-latin-wght-normal.woff2', '400 900'], ['Hanken Grotesk', '/fonts/hanken-grotesk-latin-wght-normal.woff2', '100 900']];
export const fontsReady = () => Promise.all(['900 40px Gabarito', '700 40px Gabarito', '450 20px "Hanken Grotesk"'].map((f) => document.fonts.load(f))).catch(() => {});

/** 미리 보기용 작은 그림 */
export async function preview(blob, max = 900) {
  const b = await createImageBitmap(blob), s = max / Math.max(b.width, b.height);
  if (s >= 1) return b;
  const c = document.createElement('canvas'); c.width = Math.round(b.width * s); c.height = Math.round(b.height * s);
  c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close();
  return c;
}

/** canvas에 영상을 돌린다. 움직임 줄이기 설정이면 멈춘 채로 시작한다. */
export function player(canvas, reel) {
  const g = canvas.getContext('2d', { alpha: false }), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timeline = plan(reel), n = 0, id = 0, t0 = 0, playing = false;
  const paint = () => { g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0); drawFrame(g, reel, n, timeline); };
  const tick = (now) => {
    if (!canvas.isConnected) { playing = false; return; }
    const next = Math.max(0, Math.floor((now - t0) / 1000 * FPS)) % FRAMES; // 첫 프레임의 시각이 t0보다 빠를 수 있다
    if (next !== n) { n = next; if (canvas.offsetParent) paint(); } // 숨겨져 있으면 그리지 않는다
    id = requestAnimationFrame(tick);
  };
  const api = {
    get playing() { return playing; },
    play() { if (playing) return; playing = true; t0 = performance.now() - n / FPS * 1000; id = requestAnimationFrame(tick); },
    pause() { playing = false; cancelAnimationFrame(id); },
    update(next) { reel = next; timeline = plan(reel); paint(); },
    seek(f) { n = f; t0 = performance.now() - n / FPS * 1000; paint(); },
  };
  fontsReady().then(paint); paint();
  if (!still) requestAnimationFrame(() => api.play());
  return api;
}

/** 영상 만들기. { promise, cancel }. scale 1.5면 1080×1920. 취소하면 code: 'cancelled' */
export function makeVideo(reel, onProgress, scale = 1) {
  const worker = new Worker(new URL('./reel-worker.js', import.meta.url), { type: 'module' });
  let no;
  const promise = new Promise((ok, reject) => {
    no = reject;
    worker.onmessage = ({ data }) => { if (data.progress != null) return onProgress(data.progress, data.retry); worker.terminate(); data.error ? reject(Object.assign(new Error(data.error.message), { code: data.error.code })) : ok(new Blob([data.done], { type: 'video/mp4' })); };
    worker.onerror = (e) => { worker.terminate(); reject(Object.assign(new Error(e.message || 'worker'), { code: 'encode' })); };
  });
  const bare = ({ blob, focus, mode }) => ({ blob, focus, mode }), ending = reel.ending?.photo ? { ...reel.ending, photo: bare(reel.ending.photo) } : reel.ending;
  worker.postMessage({ scale, reel: { ...reel, photos: reel.photos.map(bare), ending }, fonts: FONTS.map(([f, u, w]) => [f, new URL(u, location.href).href, w]) });
  return { promise, cancel() { worker.terminate(); no(Object.assign(new Error('cancelled'), { code: 'cancelled' })); } };
}

/** 영상의 끝 화면과 같은 디자인의 PNG */
export async function makeCard(reel) {
  await fontsReady();
  const c = document.createElement('canvas'), k = 1.5; c.width = W * k; c.height = H * k;
  const g = c.getContext('2d', { alpha: false }); g.imageSmoothingQuality = 'high'; g.scale(k, k);
  drawAsk(g, reel, 1, true);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('card'))), 'image/png'));
}
