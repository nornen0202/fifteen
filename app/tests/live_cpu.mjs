// 배포한 서버에서 만들기 한 건이 쓰는 CPU를 잰다. 무료 플랜의 한도는 요청당 10ms다.
// 앱의 예시 사진은 임베딩을 보내지 않아 닮은 사진 비교가 돌지 않는다. 그래서 여기서는 자기 사진 5장을 올린 것처럼 임베딩 5개(무작위)를 보낸다.
// 견줄 최근 등록 20건은 같은 모양의 기록을 DB에 바로 넣고 끝나면 지운다. 필요할 때만 돌린다.
// 재는 요청은 먼저 만든 1건을 같은 번호와 같은 열쇠로 고쳐 만드는 것이다(201). 잴 때마다 하루 상한 100건에서 1건씩 쓰므로, 시작 전에 남은 몫을 읽어 모자라면 멈춘다. 방문자의 몫을 남기려고 10건을 더 둔다.
// 2026-12-29의 기록(results/raw/phase5_live_cpu.json의 now)은 다른 열쇠로 보내 저장에서 거절되는 길(409)로 쟀다. 지금 서버는 그런 요청을 KV에 쓰기 전에 돌려보내므로 그렇게는 잴 수 없다.
// 사용: node app/tests/live_cpu.mjs <주소> [--n 20] [--photos 5]    20건에 1분쯤 걸린다. --clean이면 멈춘 실행이 남긴 것만 지운다. --sample이면 앱의 예시 사진처럼 임베딩 없이 보낸다. 주소 대신 --local이면 이 PC의 에뮬레이터에서 흐름만 확인한다(CPU는 재지 않는다)
//       --versions <번호1>,<번호2>: 두 판을 번갈아 잰다. 두 판이 모두 지금의 배포에 들어 있어야 한다(wrangler versions deploy 새것@100% 옛것@0%). 실행 환경과 시각에 따라 두 배까지 흔들리므로 고치기 앞뒤는 이렇게만 견준다
//       --formats f32,i8: 판마다 견줄 기록을 어떤 모양으로 둘지(판의 순서대로, 기본 i8). 5건씩 앞, 뒤, 뒤, 앞의 차례로 재고, 차례가 바뀔 때 DB의 최근 20건을 그 모양으로 바꾼다
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG, NAME, tail, wrangler } from '../server/deploy.mjs';
import { startWorker } from '../server/local.mjs';
import { place, takedown } from '../server/ops.mjs';
import { shrink } from '../server/vectors.js';
import { DAILY, RECENT, bareJpeg } from '../www/js/rules.js';
import { OUT } from './kit.mjs';
import { id } from './wire.mjs';

const args = process.argv.slice(2), url = args[0]?.replace(/\/$/, ''), num = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d), N = num('--n', 20), PHOTOS = num('--photos', 5), VERSIONS = args.includes('--versions') ? args[args.indexOf('--versions') + 1].split(',') : [null], FORMATS = args.includes('--formats') ? args[args.indexOf('--formats') + 1].split(',') : VERSIONS.map(() => 'i8'), BLOCK = 5, SAMPLE = args.includes('--sample'), LOCAL = args[0] === '--local', SPARE = 10;
if (!LOCAL && !/^https:/.test(url ?? '')) { console.error('사용: live_cpu.mjs https://<주소> [--n 20] [--photos 5] [--versions 번호1,번호2] [--formats f32,i8] [--sample] [--clean]'); process.exit(2); }
const LEFT = path.join(OUT, 'tmp', 'live-cpu.json'), MARK = 'cpu-check-', emu = LOCAL ? await startWorker({ limits: {} }) : null, p = LOCAL ? null : place(null), sleep = (s) => new Promise((ok) => setTimeout(ok, s * 1000)); let made = null;
const sql = async (q) => (LOCAL ? (await emu.db.prepare(q).all()).results : p.sql(q)[0].results), send = (u, o) => (LOCAL ? emu.mf.dispatchFetch(`http://x/api/${u}`, o) : fetch(`${url}/api/${u}`, o));
/** 요청 수 제한(429)이면 쉬었다가 다시 보낸다 */
async function ask(p, o = {}) { for (let i = 0; ; i++) { const r = await send(p, o), x = await r.json().catch(() => null); if (r.status !== 429 || i > 12) return { status: r.status, x }; await sleep(8); } }
const unit = () => { const v = Float32Array.from({ length: 1280 }, () => Math.random() - 0.5), n = Math.hypot(...v); return v.map((x) => x / n); };
const jpegs = Array.from({ length: PHOTOS }, (_, i) => bareJpeg(new Uint8Array(readFileSync(`app/www/samples/oyen-${i % 5 + 1}.jpg`))));
async function make(tag, version = null) {
  const measure = tag !== 'first', c = { id: measure ? made.id : id(), nonce: (await ask('nonce', { method: 'POST' })).x?.nonce, owner: measure ? made.owner : id(32), device: id(16), name: 'Speed check', captions: ['A test page, deleted soon'], need: { label: 'Vaccination', cents: 5000 }, stats: { name: { chars: 11, ms: 2000 + Math.floor(Math.random() * 3000), pasted: false } }, photos: jpegs.map((j) => ({ size: j.length, mode: 'pan' })) };
  const h = Buffer.from(JSON.stringify(c)), n = Buffer.alloc(4); n.writeUInt32LE(h.length);
  const r = await ask('campaigns', { method: 'POST', body: Buffer.concat([n, h, ...jpegs, ...(SAMPLE ? [] : jpegs.map(() => Buffer.from(unit().buffer)))]), headers: { 'User-Agent': `fifteen-check ${tag}`, ...(version ? { 'Cloudflare-Workers-Version-Overrides': `fifteen="${version}"` } : {}) } });
  if (r.status !== 201) throw new Error(`만들기 ${r.status} ${JSON.stringify(r.x)}`); if (!measure) { made = { id: c.id, owner: c.owner }; if (!LOCAL) writeFileSync(LEFT, c.id); }
}
/** 견줄 기록. 캠페인은 없고 등록 기록만 있다. 번호가 MARK로 시작하는 것만 넣고 지운다 */
async function fill() {
  const f = path.join(OUT, 'tmp', 'live-cpu.sql'), bytes = { f32: (vs) => Buffer.concat(vs.map((v) => Buffer.from(v.buffer))), i8: (vs) => Buffer.from(shrink(vs)) }; writeFileSync(f, [...new Set(FORMATS)].flatMap((k) => Array.from({ length: RECENT }, (_, i) => `INSERT INTO registers (created, campaign, shelter, device, stats, vectors) VALUES (1, '${MARK}${k}-${i}', 'demo', '', '{"name":{"chars":11,"ms":${2000 + i * 37},"pasted":false}}', '${bytes[k](Array.from({ length: PHOTOS }, unit)).toString('base64')}');`)).join('\n'));
  if (LOCAL) { for (const q of readFileSync(f, 'utf8').split('\n')) await sql(q); return rmSync(f); }
  wrangler(['d1', 'execute', NAME, '--remote', '--yes', '--file', f, '--config', path.join(path.dirname(CONFIG), 'wrangler-ops.json')]); rmSync(f);
}
/** 이 모양의 20건만 최근 등록으로 둔다. 나머지는 1970년으로 보내 읽히지 않게 한다 */
const turn = (k) => sql(`UPDATE registers SET created = CASE WHEN campaign LIKE '${MARK}${k}-%' THEN ${Date.now()} ELSE 1 END WHERE campaign LIKE '${MARK}%'`);
async function clean() { const n = (await sql(`DELETE FROM registers WHERE campaign LIKE '${MARK}%' RETURNING campaign`)).length; if (LOCAL) { const r = made && await ask(`campaigns/${made.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${made.owner}` } }); console.log(`지움: 기록 ${n}건, 페이지 ${r?.status}, 남은 캠페인 ${(await sql('SELECT id FROM campaigns')).length}, 남은 사진 ${(await emu.kv.list()).keys.length}`); return; }
  const id = made?.id ?? (existsSync(LEFT) ? readFileSync(LEFT, 'utf8') : null), page = id ? takedown(p, id) : null; if (page && !page.done && page.found) throw new Error(`시험 페이지가 남았다: ${id}`); rmSync(LEFT, { force: true }); console.log(`지움: 기록 ${n}건, 페이지 ${page?.done ? 1 : 0}건`); }

/** 이 스크립트가 보낸 만들기만 고르고, CPU 시간, 결과, 버전만 남긴다. 나머지는 버린다 */
const seen = [], t = LOCAL || args.includes('--clean') ? null : tail(); let buf = '', ready = false;
t?.stdout.on('data', (d) => {
  buf += d; for (let end; (end = buf.search(/^\}\r?$/m)) >= 0;) {
    const text = buf.slice(0, end + 1); buf = buf.slice(end + 1); let e; try { e = JSON.parse(text.slice(text.indexOf('{'))); } catch { continue; } ready = true;
    const r = e.event?.request, tag = /^fifteen-check (\w+)$/.exec(r?.headers?.['user-agent'] ?? '')?.[1]; if (tag && e.event.response?.status === 201) seen.push({ tag, cpu: e.cpuTime, wall: e.wallTime, outcome: e.outcome, version: e.scriptVersion?.id?.slice(0, 8) });
  }
});
let note = ''; t?.stderr.on('data', (d) => { note += d; });
/** 오늘 남은 몫. 재는 만큼 쓰므로 모자라면 시작하지 않는다 */
async function enough() {
  const [d] = await sql(`SELECT n, bytes FROM days WHERE day = '${new Date().toISOString().slice(0, 10)}'`), want = 1 + N * VERSIONS.length, size = jpegs.reduce((a, j) => a + j.length, 0), left = Math.min(DAILY.campaigns - (d?.n ?? 0), Math.floor((DAILY.bytes - (d?.bytes ?? 0)) / size)) - SPARE;
  if (left < want) throw new Error(`오늘 남은 몫이 모자란다: 잴 것 ${want}건, 쓸 수 있는 것 ${Math.max(0, left)}건(방문자용 ${SPARE}건은 남긴다). 새 날은 00:00 UTC에 시작한다`);
}
try {
  if (LOCAL || t) {
    await enough(); for (let i = 0; !LOCAL && !ready && i < 30; i++) { await ask('campaigns'); await sleep(1); } if (!LOCAL && !ready) throw new Error(`기록이 오지 않는다 ${note.slice(0, 300)}`);
    await make('first'); await fill();
    let now = null; for (let b = 0; b * BLOCK < N; b++) for (const k of b % 2 ? [...VERSIONS.keys()].reverse() : VERSIONS.keys()) { if (now !== FORMATS[k]) await turn(now = FORMATS[k]); for (let i = b * BLOCK; i < Math.min(N, (b + 1) * BLOCK); i++) await make('measure', VERSIONS[k]); }
    if (LOCAL) console.log(`만든 건수 ${(await sql('SELECT n FROM days'))[0].n}, 견준 최근 등록 ${(await sql(`SELECT campaign FROM registers WHERE created > 1 AND campaign LIKE '${MARK}%'`)).length}`); else await sleep(6);
    const own = seen.filter((x) => x.tag === 'measure');
    for (const version of new Set(own.map((x) => x.version))) {
      const rows = own.filter((x) => x.version === version), stored = VERSIONS[0] ? FORMATS[VERSIONS.findIndex((v) => v.startsWith(version))] : FORMATS[0], cpu = rows.map((x) => x.cpu).sort((a, b) => a - b), at = (q) => cpu[Math.min(cpu.length - 1, Math.floor(q * cpu.length))];
      console.log(JSON.stringify({ at: new Date().toISOString(), version, stored, photos: PHOTOS, embeddings: !SAMPLE, compared_with: RECENT, measured: cpu.length, cpu_ms: { median: at(0.5), mean: +(cpu.reduce((a, x) => a + x, 0) / cpu.length).toFixed(1), p90: at(0.9), max: cpu.at(-1), over_10: cpu.filter((x) => x > 10).length }, outcomes: [...new Set(rows.map((x) => x.outcome))], in_order: rows.map((x) => x.cpu) }));
    }
  }
} finally { t?.kill(); await clean(); await emu?.stop(); }
