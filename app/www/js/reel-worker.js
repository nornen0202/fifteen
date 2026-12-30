// 영상 만들기. 화면을 멈추지 않도록 Worker에서 그리고 인코딩한다. 취소는 부르는 쪽이 Worker를 끝내는 것으로 한다.
import { Muxer, ArrayBufferTarget } from '/vendor/mp4-muxer/mp4-muxer.mjs';
import { W, H, FPS, FRAMES, drawFrame, plan } from './reel.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

// 받는 쪽 앱에서 가장 잘 열리는 H.264만 쓴다. k는 크기 배율(1: 720×1280, 1.5: 1080×1920)
async function pickConfig(k, baseline = false) {
  if (!('VideoEncoder' in self) || !('OffscreenCanvas' in self)) return null;
  const profiles = k > 1 ? ['avc1.640028', 'avc1.4d0028', 'avc1.420028'] : ['avc1.640020', 'avc1.4d0020', 'avc1.42001f'];
  for (const codec of baseline ? [k > 1 ? 'avc1.42E028' : 'avc1.42E01F', profiles[2]] : profiles) {
    const c = { codec, width: W * k, height: H * k, framerate: FPS, bitrate: k > 1 ? 8_000_000 : 4_000_000, latencyMode: 'quality', avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch { /* 다음 후보 */ }
  }
  return null;
}

async function make({ reel, fonts, scale: k = 1 }) {
  const config = await pickConfig(k);
  if (!config) throw fail('unsupported', 'no H.264 encoder');
  await Promise.all(fonts.map(async ([family, url, weight]) => { const f = new FontFace(family, `url(${url})`, { weight }); await f.load(); self.fonts.add(f); })).catch(() => {}); // 못 읽으면 기기 글꼴로 그린다
  for (const p of [...reel.photos, reel.ending?.photo].filter(Boolean)) { p.image = await createImageBitmap(p.blob); p.width = p.image.width; p.height = p.image.height; }
  const g = new OffscreenCanvas(W * k, H * k).getContext('2d', { alpha: false }), timeline = plan(reel);
  g.imageSmoothingQuality = 'high';
  const frame = (n) => {
    g.setTransform(k, 0, 0, k, 0, 0); drawFrame(g, reel, n, timeline);
    return new VideoFrame(g.canvas, { timestamp: Math.round(n * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
  };
  let progress = 0;
  try {
    return await encode(config, frame, (n) => { progress = n / FRAMES; postMessage({ progress }); });
  } catch (e) {
    // 첫 시각이 다르거나 표시 시각이 역행한 경우에만 파일을 버리고 한 번 다시 만든다.
    if (e.code !== 'timing' || config.codec.startsWith('avc1.42')) throw e;
    const retry = await pickConfig(k, true);
    if (!retry) throw e;
    return encode(retry, frame, (n) => postMessage({ progress: progress + (1 - progress) * n / FRAMES, retry: true }));
  }
}

async function encode(config, frame, report) {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: 'avc', width: config.width, height: config.height, frameRate: FPS }, fastStart: 'in-memory' });
  const sent = [], received = [];
  let broken = null;
  const enc = new VideoEncoder({
    output(c, m) {
      if (broken) return;
      if (received.length === 0 && c.timestamp !== sent[0]) { broken = fail('timing', 'Unexpected first timestamp'); return; }
      if (received.length && c.timestamp < received.at(-1)) { broken = fail('timing', 'Out-of-order presentation timestamps'); return; }
      received.push(c.timestamp);
      // 콜백의 예외는 flush를 거쳐 오지 않으므로 호출자가 받을 수 있게 남긴다.
      try { muxer.addVideoChunk(c, m); } catch (e) { broken = e; }
    },
    error(e) { broken ??= e; },
  });
  try {
    enc.configure(config);
    for (let n = 0; n < FRAMES; n++) {
      const f = frame(n);
      sent.push(f.timestamp);
      try { enc.encode(f, { keyFrame: n % 60 === 0 }); } finally { f.close(); }
      while (enc.encodeQueueSize > 4 && !broken) await new Promise((ok) => { enc.addEventListener('dequeue', ok, { once: true }); setTimeout(ok, 50); });
      if (broken) throw broken;
      if (n % 9 === 0) report(n);
    }
    await enc.flush();
    if (broken) throw broken;
    // 첫 시각은 위에서 정확히 비교한다. 이후에는 반올림 차이를 1ms까지 허용하되 시각은 고치지 않는다.
    if (received.length !== FRAMES || received.some((t, i) => Math.abs(t - sent[i]) > 1_000)) throw fail('encode', 'Incomplete or mismatched video timestamps');
    muxer.finalize();
    return target.buffer;
  } finally { if (enc.state !== 'closed') enc.close(); }
}

onmessage = async ({ data }) => {
  try { const b = await make(data); postMessage({ done: b }, [b]); } catch (e) { postMessage({ error: { code: e?.code ?? 'encode', message: String(e?.message ?? e) } }); }
};
