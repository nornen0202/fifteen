// 사진 Worker에 일을 맡기는 창구
let worker, seq = 0;
const waiting = new Map();

function start() {
  worker = new Worker(new URL('./photo-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => { const p = waiting.get(data.id); waiting.delete(data.id); data.error ? p.no(Object.assign(new Error(data.error.message), { code: data.error.code })) : p.ok(data.ok); };
  worker.onerror = (e) => { for (const p of waiting.values()) p.no(Object.assign(new Error(e.message ?? 'worker'), { code: 'engine' })); waiting.clear(); worker = null; };
}
function call(job, args) {
  if (!worker) start();
  return new Promise((ok, no) => { waiting.set(++seq, { ok, no }); worker.postMessage({ id: seq, job, args }); });
}
export const warmUp = () => call('warm');
let drawHere = false;
export async function readPhoto(blob, options) {
  const args = { blob, ...options };
  if (!drawHere) {
    try { return await call('photo', args); } catch (e) {
      if (e.code !== 'canvas') throw e;
      drawHere = true;
    }
  }
  // Worker에 캔버스가 없으면 그리기만 여기서 하고 추론은 계속 Worker에 맡긴다.
  const { preparePhoto } = await import('./photo-input.js');
  return call('check', await preparePhoto(args));
}
