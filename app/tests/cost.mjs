// 합격 기준 4와 5: 첫 접속 전송 크기, 그리고 Chrome 프로세스 전체를 늦춘 상태의 단계별 시간(휴대폰 실측이 아닌 대리 수치).
// 사용: node app/tests/cost.mjs size | time [배수 목록, 기본 1,4]   결과: results/raw/phase3_{size,time}.json
import { spawn } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { launch } from './browser.mjs';
import { h1, open, press, samples, story } from './kit.mjs';
import { ARTIFACTS } from '../serve.mjs';

const save = (name, x) => writeFile(`results/raw/phase3_${name}.json`, `${JSON.stringify(x, null, 1)}\n`);
const kind = (u) => (u.endsWith('.onnx') || u.endsWith('heads.bin') ? 'model' : u.startsWith('/vendor/ort/') ? 'engine' : u.startsWith('/fonts/') ? 'fonts' : u.startsWith('/samples/') ? 'samples' : 'code');

async function size() {
  const sent = [], { url, browser, close } = await launch({ onSent: (u, n) => sent.push([u, n]) });
  const sum = (rows) => { const o = {}; for (const [u, n] of rows) o[kind(u)] = (o[kind(u)] ?? 0) + n; return { ...o, total: rows.reduce((a, r) => a + r[1], 0) }; };
  try {
    const page = await open(browser, url); await page.waitForNetworkIdle();
    const start = sent.length; await samples(page); await story(page); await press(page, 'Make the reel'); await h1(page, 'is ready', 60000); await page.waitForNetworkIdle();
    // 같은 파일을 다시 부를 때는 처음 한 번만 센다(실제 호스팅에서는 캐시된다. 이 서버는 no-cache다)
    const once = (rows) => [...new Map([...rows].reverse())].reverse(), all = once(sent), wasm = 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm';
    const out = { note: '이 서버의 gzip(기본 단계) 전송 바이트, 머리글 포함', start_page: sum(once(sent.slice(0, start))), through_reel: sum(all), files: Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, 12)),
      engine_wasm: { raw: (await stat(wasm)).size, brotli_q9: brotliCompressSync(await readFile(wasm), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length } };
    await save('size', out); console.log(JSON.stringify(out, null, 1));
  } finally { await close(); }
}

async function throttle(pid, factor) {
  const p = spawn('.venv/Scripts/python.exe', ['spikes/tools/throttle_tree.py', String(pid), String(factor)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }); let t = '';
  p.stdout.on('data', (d) => { t += d; }); while (!t.includes('ready')) await new Promise((ok) => setTimeout(ok, 50));
  return async () => { const done = new Promise((ok) => p.once('exit', ok)); p.stdin.end(); await done; return t.replace('ready', '').trim(); };
}
async function load() { const s = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y); return [a[0] + t - c.times.idle, a[1] + t]; }, [0, 0]), a = s(); await new Promise((ok) => setTimeout(ok, 2000)); const b = s(); return { cpuBusyPct: Math.round(100 * (b[0] - a[0]) / (b[1] - a[1])), freeMB: Math.round(os.freemem() / 1048576) }; }

async function time(factors) {
  const out = { note: '데스크톱에서 Chrome 프로세스 전체를 늦춘 대리 수치. 휴대폰 실측이 아니다. 내려받는 시간은 localhost라 거의 없다', cpu: os.cpus()[0].model, rows: [] };
  for (const f of factors) for (let k = 0; k < 3; k++) {
    const host = await load(), { url, browser, close } = await launch({ extra: [['/big/', path.join(ARTIFACTS, 'photos')], ['/shot/', path.join(ARTIFACTS, 'app', 'tmp', 'fixtures')]] }); let release;
    try {
      const page = await open(browser, url);
      if (f > 1) release = await throttle(browser.process().pid, f);
      const photo = await page.evaluate(async () => {
        const { warmUp, readPhoto } = await import('/js/photos.js'), t0 = performance.now(); await warmUp(); const engine = performance.now() - t0, rows = [];
        for (const u of ['/samples/oyen-1.jpg', '/samples/oyen-1.jpg', '/samples/oyen-2.jpg', '/samples/oyen-3.jpg', '/big/pet1.jpg', '/big/pet2.jpg', '/shot/shot.jpg', '/shot/shot.jpg', '/shot/shot.jpg']) { const b = await (await fetch(u)).blob(), t = performance.now(), r = await readPhoto(b); rows.push({ u, total: performance.now() - t, ...r.ms }); }
        return { engine, rows };
      });
      const clock = async (go) => { const t = Date.now(); await go(); return Date.now() - t; };
      const pick = await clock(() => samples(page)); await story(page);
      const reel = await clock(async () => { await press(page, 'Make the reel'); await h1(page, 'is ready', 120000); });
      const achieved = release && await release(); release = null;
      const mid = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1], small = photo.rows.filter((r) => r.u.startsWith('/samples')).slice(1), large = photo.rows.filter((r) => r.u.startsWith('/big')), shots = photo.rows.filter((r) => r.u.startsWith('/shot')), four = (rows) => Object.fromEntries(['decode', 'copy', 'infer', 'total'].map((c) => [c, mid(rows.map((r) => r[c]))]));
      const row = { throttle: f, achieved, host, engine_ready_ms: photo.engine, photo_1mp: four(small), photo_12mp: four(large), screenshot_two_inferences: four(shots), five_samples_to_cover_ms: pick, reel_ms: reel };
      out.rows.push(JSON.parse(JSON.stringify(row, (_, v) => (typeof v === 'number' ? Math.round(v) : v)))); console.log(JSON.stringify(out.rows.at(-1)));
    } finally { if (release) await release(); await close(); }
  }
  await save('time', out);
}
await (process.argv[2] === 'size' ? size() : time((process.argv[3] ?? '1,4').split(',').map(Number)));
