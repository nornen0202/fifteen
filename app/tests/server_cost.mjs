// 한 흐름(열기 → 만들기 → 다른 기기에서 후원 → 장부)이 쓰는 서버 자원을 잰다. 결과: results/raw/phase3_server_cost.json
// CPU는 workerd 프로세스가 쓴 시간이라 에뮬레이터의 D1·KV까지 들어간다. 플랫폼이 세는 값의 상한에 가까운 대리 수치이고, 플랫폼 실측이 아니다.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import { launch } from './browser.mjs';
import { h1, open, press, samples, story } from './kit.mjs';
import { startWorker } from '../server/local.mjs';
import { CRON } from '../www/js/rules.js';

const ENTRY = 'tests/measure-worker.js', many = { limit: 1e6, period: 60 }, FREE = { requests: 100_000, rows_read: 5_000_000, rows_written: 100_000, kv_put: 1000, kv_delete: 1000, kv_get: 100_000, d1_bytes: 500e6, kv_bytes: 1e9 }, KEEP = 14;
const cost = async (w) => (await w.mf.dispatchFetch('http://x/api/__cost')).json();

async function flow() {
  const log = [], a = await launch({ entry: ENTRY, onSent: (u, n) => log.push([u, n]) }), b = await launch({ share: a }), out = {};
  const size = async () => { await a.worker.db.prepare('SELECT 1').all(); return (await a.worker.db.prepare('SELECT 1').all()).meta.size_after; };
  const step = async (name, f) => { log.length = 0; await cost(a.worker); await f(); await new Promise((ok) => setTimeout(ok, 700)); const { by_route, ...c } = await cost(a.worker), api = log.filter(([u]) => u.startsWith('/api/')); out[name] = { worker_requests: api.length, static_requests: log.length - api.length, api_bytes_sent: api.reduce((s, r) => s + r[1], 0), ...c, by_route }; };
  try {
    let p, q, link; const start = await size();
    await step('open', async () => { p = await open(a.browser, a.url); });
    await step('make', async () => { await samples(p); await story(p); await press(p, 'Make the reel'); await h1(p, 'is ready', 60000); link = await p.$eval('a.button.big', (e) => e.href); });
    await step('visitor_opens_qr', async () => { q = await open(b.browser, a.url, { hash: link.split('/').slice(3).join('/') }); await h1(q, 'Help'); });
    await step('gift_and_ledger', async () => { await press(q, 'Give RM25'); await h1(q, 'ledger'); });
    await step('maker_opens_ledger', async () => { await p.evaluate((x) => { location.hash = `${x}/ledger`; }, new URL(link).hash); await h1(p, 'ledger'); });
    await a.worker.db.prepare('UPDATE campaigns SET expires = 1').run(); await a.worker.db.batch([a.worker.db.prepare('UPDATE registers SET created = created - 90000000 WHERE created > 0'), a.worker.db.prepare('UPDATE nonces SET at = 1')]);
    await step('daily_cleanup', async () => { await (await a.worker.mf.getWorker()).scheduled({ cron: CRON.daily }); });
    out.d1_bytes_at_start = start; return out;
  } finally { await b.close(); await a.close(); }
}

const vector = () => { const v = Float32Array.from({ length: 1280 }, () => Math.random() - 0.5), n = Math.hypot(...v); return v.map((x) => x / n); };
const jpeg = (size) => { const u = new Uint8Array(size); u.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 2, 208, 4, 56, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]); u.set([0xff, 0xd9], size - 2); return u; }, id = (n) => Array.from({ length: n }, () => 'abcdefghjk'[Math.floor(Math.random() * 10)]).join('');
/** 사진 n장, 임베딩 n개인 만들기 요청 */
async function body(w, n, size) { await w.db.prepare('DELETE FROM days').run(); /* 하루 상한에 걸리지 않게 */ const nonce = (await (await w.mf.dispatchFetch('http://x/api/nonce', { method: 'POST' })).json()).nonce, key = id(8), photos = Array.from({ length: n }, () => jpeg(size)), head = Buffer.from(JSON.stringify({ id: key, nonce, owner: id(32), device: id(16), name: 'Oyen', captions: ['Found behind a kopitiam', 'Naps anywhere', 'Ready'], need: { label: 'Vaccination', cents: 1_000_000 }, stats: { name: { chars: 30, ms: 9000 } }, photos: photos.map((p) => ({ size: p.length, mode: 'fill', focus: { x: 0.5, y: 0.5 } })) })), len = Buffer.alloc(4); len.writeUInt32LE(head.length); return { key, data: Buffer.concat([len, head, ...photos, ...photos.map(() => Buffer.from(vector().buffer))]) }; }

async function cpu() {
  const seconds = () => Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='workerd.exe'" | ForEach-Object { ($_.KernelModeTime + $_.UserModeTime) / 1e7 } | Measure-Object -Sum).Sum`], { windowsHide: true }).toString());
  const w = await startWorker({ entry: ENTRY, limits: { WRITES: many, GIFTS: many } }), hit = async (path, o) => { const r = await w.mf.dispatchFetch(`http://x/api/${path}`, o), t = await r.text(); if (r.status >= 400 && path !== 'none') throw new Error(`${path} ${r.status} ${t}`); return t; };
  const per = async (n, prepare, f) => { const xs = []; for (let i = 0; i < n; i++) xs.push(await prepare(i)); const t = seconds(); for (const x of xs) await f(x); return (seconds() - t) * 1000 / n; }, round = (v) => Math.round(v * 10) / 10;
  try {
    const make = (d) => hit('campaigns', { method: 'POST', body: d.data }), seedOf = [];
    for (let i = 0; i < 45; i++) { const d = await body(w, 5, 180_000); await make(d); seedOf.push(d.key); } // 비교할 최근 등록 40건을 채운다
    const beat = async (n) => { const t = performance.now(); await hit(`__heavy?n=${n}`); return performance.now() - t; }; await hit('__heavy?n=0'); const idle = []; for (let i = 0; i < 9; i++) idle.push(await beat(-1)); const empty = idle.sort((x, y) => x - y)[4], cold = await beat(1) - empty; /* -1은 아무 일도 안 하는 요청 */ await beat(30); const warm = (await beat(100) - empty) / 100;
    const base = await per(200, () => 0, () => hit('none')), size = async () => (await w.db.prepare('SELECT COUNT(*) FROM registers').all()).meta.size_after, s0 = await size();
    await cost(w);
    const create5 = await per(60, () => body(w, 5, 180_000), make), used = await cost(w), s1 = await size(), create8 = await per(20, () => body(w, 8, 300_000), make) /* 하루 60MB 안 */;
    const key = seedOf[0], view0 = await per(200, () => 0, () => hit(`campaigns/${key}`)), gift = await per(150, async () => JSON.parse(await hit(`campaigns/${key}`)).nonce, (nonce) => hit(`campaigns/${key}/gifts`, { method: 'POST', body: JSON.stringify({ cents: 1000, method: 'qr', nonce }) })), view150 = await per(200, () => 0, () => hit(`campaigns/${key}`));
    return { note: 'workerd 프로세스 전체의 CPU 시간(에뮬레이터의 D1과 KV 포함). 무료 플랜의 한도는 요청당 10ms', cpu: os.cpus()[0].model, worker_js: { what: '최근 등록 20건(사진 5장씩)의 임베딩을 풀고 guard를 돌리는 JS만. 저장소 제외', first_run_ms: round(cold), warmed_up_ms: round(warm) }, empty_request_ms: round(base), create_5_photos_ms: round(create5), create_8_photos_max_size_ms: round(create8), view_no_gifts_ms: round(view0), gift_ms: round(gift), view_150_gifts_ms: round(view150),
      busy_create: { rows_read: used.by_route['POST /api/campaigns'].rows_read / 60, rows_written: used.by_route['POST /api/campaigns'].rows_written / 60, d1_bytes_each: Math.round((s1 - s0) / 60) } };
  } finally { await w.stop(); }
}

const what = process.argv[2], [f, c] = await Promise.all([what === 'cpu' ? null : flow(), what === 'flow' ? null : cpu()]);
if (f && c) {
  const { d1_bytes_at_start, ...steps } = f, all = Object.values(steps), sum = (k) => all.reduce((a, s) => a + (s[k] ?? 0), 0), one = { worker_requests: sum('worker_requests'), static_requests: sum('static_requests'), rows_read: sum('rows_read'), rows_written: sum('rows_written'), kv_put: sum('kv_put'), kv_get: sum('kv_get'), kv_delete: sum('kv_delete'), kv_bytes: sum('kv_put_bytes'), d1_bytes: c.busy_create.d1_bytes_each };
  const busy = { ...one, rows_read: one.rows_read + 500 + 20 }; // 하루 등록이 많을 때 만들기 한 번이 더 읽는 최대치(하루 500줄 + 최근 20줄)
  const per_day = { worker_requests: FREE.requests / one.worker_requests, rows_read_worst: FREE.rows_read / busy.rows_read, rows_written: FREE.rows_written / one.rows_written, kv_put: FREE.kv_put / one.kv_put, kv_storage: FREE.kv_bytes / one.kv_bytes / KEEP, d1_storage: 450e6 / one.d1_bytes / KEEP };
  const floor = Object.fromEntries(Object.entries(per_day).map(([k, v]) => [k, Math.floor(v)])), tight = Object.entries(floor).sort((x, y) => x[1] - y[1])[0];
  const out = { measured: new Date().toISOString().slice(0, 10), note: '로컬 에뮬레이터(miniflare)로 예시 사진 5장의 한 흐름을 잰 것. 무료 한도는 docs/HOSTING.md. 실제 플랫폼에서 재지 않았다', flow_total: one, steps, cpu: c, free_plan: FREE, flows_per_day: { formula: '한도 ÷ 한 흐름의 양. 저장은 14일 동안 쌓이므로 14로 더 나눈다. 읽기는 하루 등록이 500건을 넘은 최악으로 센다', ...floor, tightest: tight } };
  await writeFile('results/raw/phase3_server_cost.json', `${JSON.stringify(out, null, 1)}\n`); console.log(JSON.stringify({ one, cpu: c, flows: out.flows_per_day }, null, 1)); console.log(JSON.stringify(steps));
} else console.log(JSON.stringify(f ?? c, null, 1));
