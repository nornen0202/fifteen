// H6(가로 사진의 구도) 실험. 앱의 Worker와 화면 계산(panRect, panFocus)을 그대로 쓴다. 규칙은 results/phase5-framing.md.
// 사용: node app/bench/framing.mjs dev      개발 100장: 모든 후보를 재고 고른다 → results/raw/phase5_framing_dev.json
//       node app/bench/framing.mjs test     시험 200장: 개발에서 고른 하나와 가운데 고정만, 한 번 → results/raw/phase5_framing_test.json
//       node app/bench/framing.mjs check    개발 100장을 다시 재어 기록과 같은지만 본다(쓰지 않음)
//       node app/bench/framing.mjs app      앱이 사진을 읽는 그 경로(readPhoto)로 개발 100장의 초점을 내어 기록과 견준다(쓰지 않음)
//       node app/bench/framing.mjs apptime  앱에서 사진 한 장에 더 걸리는 시간과, 8장을 넣을 때 화면이 멈춘 가장 긴 시간(늦춘 데스크톱) → results/raw/phase5_framing_app_time.json
//       node app/bench/framing.mjs time     창 3개에 더 걸리는 시간(늦춘 데스크톱) → results/raw/phase5_framing_time.json
//       node app/bench/framing.mjs sheet    시험에서 뽑은 40장의 두 화면을 좌우 무작위로 붙인 그림과 정답표 → artifacts/app/framing/
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, FOUND } from './framing-data.mjs';
import { AIM, focusOf } from '../www/js/aim.js';
import { ARTIFACTS } from '../serve.mjs';
import { launch } from '../tests/browser.mjs';
import { W, panFocus, panRect } from '../www/js/reel.js';

const mode = process.argv[2], role = mode === 'test' ? 'test' : 'dev', file = (r) => `results/raw/phase5_framing_${r}.json`, STOP = 0.66, GOOD = 0.9;
if (!['dev', 'test', 'check', 'app', 'apptime', 'time', 'sheet'].includes(mode)) throw new Error('dev, test, check, app, apptime, time, sheet 중 하나');
if (['dev', 'test'].includes(mode) && existsSync(file(mode))) throw new Error('이미 쟀다. 개발 값은 check로 다시 견준다');
const EXTRA = [['/framing/', path.join(ROOT, 'images')], ['/bench/', path.resolve('app/bench')], ['/www/', path.resolve('app/www')]];
/** 페이지 안: Worker 하나로 사진을 차례로 */
const inPage = async (ids, counts) => { const w = new Worker('/bench/framing-worker.js', { type: 'module' }), out = []; for (const id of ids) { const blob = await (await fetch(`/framing/${id}.jpg`)).blob(); out.push({ id, ...await new Promise((ok, no) => { w.onmessage = (e) => ok(e.data); w.onerror = (e) => no(new Error(e.message)); w.postMessage({ blob, counts }); }) }); } w.terminate(); return out; };
if (mode === 'time') { await time(); process.exit(); }
if (mode === 'apptime') { await appTime(); process.exit(); }
if (mode === 'sheet') { await sheet(); process.exit(); }
const chosen = role === 'test' ? JSON.parse(await readFile(file('dev'), 'utf8')).chosen : null, counts = chosen ? [chosen.n] : [2, 3, 4, 5];
const photos = FOUND.filter((p) => p.role === role);
/** 페이지 안: 앱이 사진을 읽는 그대로 */
const byApp = async (ids) => { const { readPhoto } = await import('/js/photos.js'), out = []; for (const id of ids) { const r = await readPhoto(await (await fetch(`/framing/${id}.jpg`)).blob(), { aim: true }); out.push({ id, width: r.width, height: r.height, notPet: r.notPet, focus: r.focus }); } return out; };

const { url, browser, close } = await launch({ extra: EXTRA }), t0 = Date.now(); let rows;
try {
  const LANES = 4;
  rows = (await Promise.all(Array.from({ length: LANES }, async (_, k) => {
    const page = await browser.newPage(); await page.goto(`${url}/#/`); const mine = photos.filter((_, i) => i % LANES === k);
    return mode === 'app' ? page.evaluate(byApp, mine.map((p) => p.id)) : page.evaluate(inPage, mine.map((p) => p.id), counts);
  }))).flat();
} finally { await close(); }
console.log(`${rows.length}장, ${Math.round((Date.now() - t0) / 1000)}초`);
const by = new Map(rows.map((r) => [r.id, r])), data = photos.map((p) => { const r = by.get(p.id); if (r.width !== p.width || r.height !== p.height) throw new Error(`크기가 다르다: ${p.id}`); return { ...p, ...r }; });

/** 그 시각의 화면에 보이는 가로 범위와 상자가 겹치는 폭 ÷ min(상자 폭, 창 폭). 가로 사진의 창은 늘 사진 높이를 꽉 채우므로 가로만 본다 */
function cover(p, focus, t, reach) {
  const zoom = 1 + 0.04 * t, [, , w, h] = panRect(p), half = w / 2 / (p.width * Math.max(w / p.width, h / p.height) * zoom), { x } = panFocus({ ...p, focus }, zoom, t, reach);
  return (Math.min(x + half, p.x1) - Math.max(x - half, p.x0)) / Math.min(p.x1 - p.x0, 2 * half);
}
const rate = (xs) => xs.filter((v) => v >= GOOD - 1e-9).length / xs.length, focusBy = (rule) => (p) => (rule && !p.notPet ? focusOf(p.by[rule.n], p, rule) : null);
const stop = (f) => data.map((p) => Math.max(0, cover(p, f(p), STOP, 0.9))), start = (f, reach) => data.map((p) => Math.max(0, cover(p, f(p), 0, reach)));
const r3 = (x) => Math.round(x * 1e4) / 1e4;
/** 시작 화면의 비율이 멈춘 화면보다 5%p 넘게 낮지 않은 가장 큰 이동 폭 */
const reachOf = (f) => { const at = rate(stop(f)), steps = Array.from({ length: 9 }, (_, i) => (i + 1) / 10).map((reach) => ({ reach, start: r3(rate(start(f, reach))) })); return { steps, reach: steps.filter((s) => s.start >= at - 0.05 - 1e-9).at(-1)?.reach ?? 0.1 }; };
const base = { note: '가로 사진. 값은 (상자와 창이 겹치는 폭) / min(상자 폭, 창 폭). 창은 앱의 panRect와 panFocus', seed: 2027, role, photos: data.length, flagged_not_pet: data.filter((p) => p.notPet).length };

if (mode === 'app') {
  const was = JSON.parse(await readFile(file('dev'), 'utf8')), rule = { by: was.chosen.by, T: was.chosen.T }, old = new Map(was.rows.map((r) => [r.id, r])), f = (p) => p.focus;
  if (AIM.n !== was.chosen.n || AIM.by !== rule.by || AIM.T !== rule.T) throw new Error('앱의 값이 개발에서 고른 것과 다르다');
  const far = Math.max(...data.map((p) => { const r = old.get(p.id); if (r.notPet !== p.notPet || !!p.focus === p.notPet) throw new Error(`2a의 판정이나 초점의 유무가 다르다: ${p.id}`); return p.focus ? Math.abs(p.focus.x - focusOf(r.by[AIM.n].map(([z]) => ({ z })), p, rule).x) : 0; }));
  const now = { stop: r3(rate(stop(f))), start: r3(rate(start(f, was.chosen.reach))), center_stop: r3(rate(stop(() => null))), center_start: r3(rate(start(() => null, was.chosen.center_reach))) }, at = (steps, reach) => steps.find((s) => s.reach === reach).start;
  const want = { stop: was.chosen_stop, start: at(was.reach_model, was.chosen.reach), center_stop: was.center_stop, center_start: at(was.reach_center, was.chosen.center_reach) };
  console.log(JSON.stringify({ now, want, focus_far: far, no_focus: data.filter((p) => !p.focus).length })); if (JSON.stringify(now) !== JSON.stringify(want) || far > 1e-3) throw new Error('기록과 다르다'); console.log('기록과 같다');
} else if (role === 'dev') {
  const order = ['pet', 'mean/4', 'mean/2', 'mean/1', 'mean/0.5', 'appeal'], rules = counts.flatMap((n) => order.map((o) => { const [by, T] = o.split('/'); return { n, by, ...(T ? { T: Number(T) } : {}) }; }));
  const table = rules.map((r) => ({ ...r, stop: r3(rate(stop(focusBy(r)))) })), best = Math.max(...table.map((r) => r.stop)), key = (r) => order.indexOf(r.T ? `${r.by}/${r.T}` : r.by);
  const [{ stop: got, ...pick }] = table.filter((r) => r.stop >= best - 0.02 - 1e-9).sort((a, b) => a.n - b.n || b.stop - a.stop || key(a) - key(b));
  const model = reachOf(focusBy(pick)), center = reachOf(() => null);
  const out = { ...base, center_stop: r3(rate(stop(() => null))), center_start_now: r3(rate(start(() => null, 0.9))), candidates: table, chosen: { ...pick, reach: model.reach, center_reach: center.reach }, chosen_stop: got, reach_model: model.steps, reach_center: center.steps, rows: data.map(({ id, z, notPet, by }) => ({ id, z: r3(z), notPet, by: Object.fromEntries(Object.entries(by).map(([n, v]) => [n, v.map((x) => [r3(x.z), r3(x.score)])])) })) };
  if (mode === 'check') { const { rows: a, ...x } = JSON.parse(await readFile(file('dev'), 'utf8')), { rows: b, ...y } = out; if (JSON.stringify(x) !== JSON.stringify(y)) throw new Error('기록과 다르다'); const far = Math.max(...a.flatMap((r, i) => Object.keys(r.by).flatMap((n) => r.by[n].map((v, k) => Math.abs(v[0] - b[i].by[n][k][0]))))); console.log(`기록과 같다(고른 것, 모든 비율). z의 가장 큰 차이 ${far}`); process.exit(); }
  await writeFile(file('dev'), `${JSON.stringify(out, null, 1)}\n`); const { rows: _, ...show } = out; console.log(JSON.stringify({ ...show, candidates: undefined }, null, 1)); console.table(table);
} else {
  const f = focusBy(chosen), c = () => null, one = (p, i, all) => r3(all[i]);
  const cols = { center_stop: stop(c), model_stop: stop(f), center_start_now: start(c, 0.9), center_start_new: start(c, chosen.center_reach), model_start: start(f, chosen.reach) };
  const out = { ...base, chosen, rates: Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, r3(rate(v))])), rows: data.map((p, i) => ({ id: p.id, category: p.category, notPet: p.notPet, x: f(p) ? r3(f(p).x) : null, ...Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, one(p, i, v)])) })) };
  await writeFile(file('test'), `${JSON.stringify(out, null, 1)}\n`); const { rows: _, ...show } = out; console.log(JSON.stringify(show, null, 1));
}

async function time() {
  const out = { note: 'Chrome 프로세스 전체를 늦춘 데스크톱. 휴대폰 값이 아니다. windows_ms는 창 3개를 자르고 추론하는 시간, photo_ms는 앱이 사진 한 장을 읽고 점검하는 시간(개발 사진 11장의 중앙값, 첫 장은 뺌)', rows: [] }, ids = FOUND.filter((p) => p.role === 'dev').slice(0, 12).map((p) => p.id), mid = (v) => Math.round(v.slice(1).sort((a, b) => a - b)[(v.length - 1) >> 1]);
  for (const f of [1, 4, 6]) {
    const { url, browser, close } = await launch({ extra: EXTRA }); let slow;
    try {
      const page = await browser.newPage(); await page.goto(`${url}/#/`);
      if (f > 1) { slow = spawn('.venv/Scripts/python.exe', ['spikes/tools/throttle_tree.py', String(browser.process().pid), String(f)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }); await new Promise((ok) => slow.stdout.on('data', (d) => String(d).includes('ready') && ok())); }
      const windows = (await page.evaluate(inPage, ids, [3])).map((r) => r.ms), photo = await page.evaluate(async (ids) => { const { readPhoto } = await import('/js/photos.js'), out = []; for (const id of ids) { const b = await (await fetch(`/framing/${id}.jpg`)).blob(), t = performance.now(); await readPhoto(b); out.push(performance.now() - t); } return out; }, ids);
      out.rows.push({ throttle: f, windows_ms: mid(windows), photo_ms: mid(photo) }); console.log(out.rows.at(-1));
    } finally { if (slow) { const done = new Promise((ok) => slow.once('exit', ok)); slow.stdin.end(); await done; } await close(); }
  }
  await writeFile(file('time'), `${JSON.stringify(out, null, 1)}\n`);
}

/** 앱에서 더 걸리는 시간. 같은 사진을 초점 고르기 없이, 있게 번갈아 읽는다. 멈춘 시간은 만들기 화면에 8장을 넣는 동안 문서의 10ms 타이머가 가장 오래 밀린 시간이다. */
async function appTime() {
  const out = { note: 'Chrome 프로세스 전체를 늦춘 데스크톱. 휴대폰 값이 아니다. 개발 사진 11장(첫 장은 뺌)의 중앙값, ms. off는 가운데 고정, on은 앱의 지금 방법. aim은 창 3개를 자르고 추론한 시간. add8은 만들기 화면에 가로 사진 8장을 넣고 표지 화면이 나올 때까지, stall은 그동안 문서가 멈춘 가장 긴 시간', rows: [] };
  const ids = FOUND.filter((p) => p.role === 'dev').slice(0, 12).map((p) => p.id), mid = (v) => Math.round(v.slice(1).sort((a, b) => a - b)[(v.length - 1) >> 1]);
  for (const f of [1, 4, 6]) {
    const { url, browser, close } = await launch({ extra: EXTRA }); let slow;
    try {
      const page = await browser.newPage(); await page.goto(`${url}/#/make/photos`); await page.waitForSelector('input[type=file]');
      if (f > 1) { slow = spawn('.venv/Scripts/python.exe', ['spikes/tools/throttle_tree.py', String(browser.process().pid), String(f)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }); await new Promise((ok) => slow.stdout.on('data', (d) => String(d).includes('ready') && ok())); }
      const rows = await page.evaluate(async (ids) => { const { readPhoto } = await import('/js/photos.js'), out = []; for (const id of ids) { const b = await (await fetch(`/framing/${id}.jpg`)).blob(), r = {}; for (const [k, aim] of [['off', false], ['on', true]]) { const t = performance.now(), x = await readPhoto(b, { aim }); r[k] = performance.now() - t; if (aim) r.aim = x.ms.aim; } out.push(r); } return out; }, ids);
      await (await page.$('input[type=file]')).uploadFile(...ids.slice(0, 8).map((id) => path.join(ROOT, 'images', `${id}.jpg`)));
      const add = await page.evaluate(async () => { const t0 = performance.now(); let last = t0, stall = 0; while (!document.querySelector('ol.photos')) { await new Promise((ok) => setTimeout(ok, 10)); const t = performance.now(); stall = Math.max(stall, t - last); last = t; } return { add8: Math.round(performance.now() - t0), stall: Math.round(stall) }; });
      out.rows.push({ throttle: f, off: mid(rows.map((r) => r.off)), on: mid(rows.map((r) => r.on)), aim: mid(rows.map((r) => r.aim)), ...add }); console.log(out.rows.at(-1));
    } finally { if (slow) { const done = new Promise((ok) => slow.once('exit', ok)); slow.stdin.end(); await done; } await close(); }
  }
  await writeFile('results/raw/phase5_framing_app_time.json', `${JSON.stringify(out, null, 1)}\n`);
}

/** 시험 사진 40장. 좌우 순서와 뽑기는 시드 2027의 난수. 그림에는 번호만 적고, 어느 쪽이 무엇인지는 정답표에만 둔다 */
async function sheet() {
  let s = 2027; const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const test = JSON.parse(await readFile(file('test'), 'utf8')), pool = [...test.rows]; for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const picked = pool.slice(0, 40).map((r, i) => ({ no: i + 1, id: r.id, x: r.x, left: rnd() < 0.5 ? 'center' : 'model', center_stop: r.center_stop, model_stop: r.model_stop })), out = path.join(ARTIFACTS, 'app', 'framing'); await mkdir(path.join(out, 'key'), { recursive: true });
  const { url, browser, close } = await launch({ extra: EXTRA });
  try {
    const page = await browser.newPage(); await page.goto(`${url}/#/`);
    for (let k = 0; k < 4; k++) {
      const jpg = await page.evaluate(async (rows) => {
        const { W, H, CENTER, fillRect, panFocus, panRect } = await import('/js/reel.js'), w = 270, h = 480, gap = 6, c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 5 * (2 * w + gap + 30); c.height = 2 * (h + 60); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        for (const [i, r] of rows.entries()) {
          const image = await createImageBitmap(await (await fetch(`/framing/${r.id}.jpg`)).blob()), x0 = (i % 5) * (2 * w + gap + 30) + 15, y0 = Math.floor(i / 5) * (h + 60) + 44;
          g.fillStyle = '#000'; g.font = '700 30px sans-serif'; g.fillText(`${r.no}`, x0, y0 - 12); g.font = '20px sans-serif'; g.fillText('L', x0 + w / 2, y0 - 12); g.fillText('R', x0 + w + gap + w / 2, y0 - 12);
          for (const [n, side] of [r.left, r.left === 'center' ? 'model' : 'center'].entries()) {
            const p = { image, width: image.width, height: image.height, focus: side === 'model' && r.x !== null ? { x: r.x, y: CENTER.y } : null }, zoom = 1 + 0.04 * 0.66;
            g.save(); g.translate(x0 + n * (w + gap), y0); g.scale(w / W, h / H); g.beginPath(); g.rect(0, 0, W, H); g.clip(); g.fillStyle = '#1F3FD6'; g.fillRect(0, 0, W, H); fillRect(g, p, panFocus(p, zoom, 0.66, 0.3), zoom, ...panRect(p)); g.restore();
          }
        }
        return c.toDataURL('image/jpeg', 0.88).split(',')[1];
      }, picked.slice(k * 10, k * 10 + 10));
      await writeFile(path.join(out, `pairs-${k + 1}.jpg`), Buffer.from(jpg, 'base64'));
    }
  } finally { await close(); }
  await writeFile(path.join(out, 'key', 'answers.csv'), `no,id,left,right,model_x,center_stop,model_stop\n${picked.map((r) => [r.no, r.id, r.left, r.left === 'center' ? 'model' : 'center', r.x ?? '', r.center_stop, r.model_stop].join(',')).join('\n')}\n`); console.log(out);
}
