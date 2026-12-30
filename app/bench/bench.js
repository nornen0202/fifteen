// 휴대폰에서 도는 측정 화면. 앱과 같은 Worker를 쓰고, 끝나면 이 PC의 측정 서버로 숫자만 보낸다.
import { plan } from '/js/reel.js';
import { makeVideo, fontsReady } from '/js/render.js';
import { reelOf } from '/js/view.js';
import { FRAMING, SAMPLE, samplePhoto } from '/js/seed.js';

const Q = new URLSearchParams(location.search), REPEAT = Number(Q.get('repeat') ?? 5), FULL = Number(Q.get('full') ?? 3), tell = (t) => { document.querySelector('#now').textContent = t; };
const clock = async (f) => { const t = performance.now(), value = await f(); return [performance.now() - t, value]; };

/** 매번 새 Worker로 앱의 사진 점검을 부른다(모델 준비를 처음부터 재려고) */
function photoWorker() {
  const w = new Worker('/js/photo-worker.js', { type: 'module' }), waiting = new Map(); let seq = 0;
  w.onmessage = ({ data }) => { const p = waiting.get(data.id); waiting.delete(data.id); data.error ? p.no(new Error(data.error.message)) : p.ok(data.ok); };
  w.onerror = (e) => { for (const p of waiting.values()) p.no(new Error(e.message || 'worker')); };
  return { call: (job, args) => new Promise((ok, no) => { waiting.set(++seq, { ok, no }); w.postMessage({ id: seq, job, args }); }), end: () => w.terminate() };
}

/** 하드웨어 인코더가 있는지. 실제로 그것이 쓰였는지는 브라우저가 알려 주지 않는다. */
async function encoder() {
  const ask = async (hardwareAcceleration) => { try { return (await VideoEncoder.isConfigSupported({ codec: 'avc1.640020', width: 720, height: 1280, framerate: 30, bitrate: 4_000_000, latencyMode: 'quality', avc: { format: 'avc' }, hardwareAcceleration })).supported; } catch { return false; } };
  return { hardware_available: await ask('prefer-hardware'), software_available: await ask('prefer-software') };
}

async function run() {
  const hidden = []; let lock = null;
  document.addEventListener('visibilitychange', () => hidden.push([Math.round(performance.now()), document.visibilityState]));
  try { lock = await navigator.wakeLock.request('screen'); } catch { /* 화면이 꺼지면 hidden에 남는다 */ }
  await fontsReady();
  const ua = await navigator.userAgentData?.getHighEntropyValues(['fullVersionList', 'platformVersion', 'model']).catch(() => null);
  const out = { chrome: ua?.fullVersionList?.find((b) => /Chrome|Chromium/.test(b.brand))?.version ?? null, cores: navigator.hardwareConcurrency, encoder: await encoder(), repeat: REPEAT, fetch_ms: [], ready_ms: [], photos: [], reel_ms: [], reel_bytes: [] };
  const blobs = await Promise.all(SAMPLE.map(samplePhoto));
  for (let k = 0; k < REPEAT; k++) {
    tell(`Model and photos, round ${k + 1} of ${REPEAT}`);
    // 모델과 엔진 파일을 USB로 받는 시간. 준비 시간에도 같은 만큼 들어 있다
    out.fetch_ms.push((await clock(() => Promise.all(['/model/model.onnx', '/vendor/ort/ort-wasm-simd-threaded.wasm'].map(async (u) => (await fetch(u)).arrayBuffer()))))[0]);
    const w = photoWorker(); out.ready_ms.push((await clock(() => w.call('warm')))[0]);
    for (const [i, blob] of blobs.entries()) { const [total, r] = await clock(() => w.call('photo', { blob })); if (!r.checked) throw new Error('model did not run'); out.photos.push({ round: k + 1, file: SAMPLE[i], pixels: r.width * r.height, total, ...r.ms }); }
    w.end();
  }
  const reel = await reelOf({ id: 'speedtest', name: 'Oyen', shelter: { name: 'Demo shelter' }, captions: ['Found behind a kopitiam', 'Naps anywhere, purrs loudly', 'Ready for a quiet home'], need: { label: 'Cat spay/neuter', cents: 12000 }, photos: blobs.map((blob, i) => ({ blob, ...FRAMING[SAMPLE[i]] })) });
  if (plan(reel).shots.length !== SAMPLE.length) throw new Error('plan');
  for (let k = 0; k < REPEAT; k++) { tell(`Video, round ${k + 1} of ${REPEAT}`); const [ms, v] = await clock(() => makeVideo(reel, () => {}).promise); out.reel_ms.push(ms); out.reel_bytes.push(v.size); }
  out.hidden = hidden;
  // 여기까지를 먼저 보낸다. 큰 영상을 만들다 탭이 죽어도 위의 값은 남는다
  await send({ ...out, partial: true });
  out.full = []; // 1080×1920. 판정 기준이 없는 참고값
  for (let k = 0; k < FULL; k++) { tell(`Large video, round ${k + 1} of ${FULL}`); const t = performance.now(); try { const v = await makeVideo(reel, () => {}, 1.5).promise; out.full.push({ ms: performance.now() - t, bytes: v.size }); } catch (e) { out.full.push({ ms: performance.now() - t, error: `${e.code ?? 'error'}: ${e.message}` }); } }
  await lock?.release();
  return out;
}

const send = (body) => fetch('/bench/result', { method: 'POST', body: JSON.stringify(body, (_, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)) });
run().then(send, (e) => send({ error: String(e?.message ?? e) })).then(() => tell('Done. You can close this tab.'), () => tell('The result didn’t reach the computer. Check the cable.'));
