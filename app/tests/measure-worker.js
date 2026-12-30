// 시험용 진입점: 진짜 Worker를 그대로 부르되 D1과 KV를 감싸 쓴 양을 센다. /api/__cost가 지금까지의 합을 주고 0으로 되돌린다. 배포 묶음에는 들어가지 않는다.
import worker from '../server/worker.js';
import similar from '../server/similar.wasm';
import { comparer, shrink } from '../server/vectors.js';
import { LIMITS, guard, signals } from '../www/js/guard.js';
import { RECENT, jpegSize } from '../www/js/rules.js';

const zero = () => ({ rows_read: 0, rows_written: 0, queries: 0, d1_size: 0, kv_get: 0, kv_put: 0, kv_delete: 0, kv_put_bytes: 0, by_route: {} });
let sum = zero();
/** 만들기에서 가장 무거운 JS: 최근 등록의 임베딩을 풀고 guard를 돌린다(사진 5장씩). 저장소의 시간을 빼고 따로 재려고 둔다. */
const D = 1280, rand = () => { const v = new Float32Array(D); let s = 0; for (let i = 0; i < D; i++) { v[i] = Math.random() - 0.5; s += v[i] * v[i]; } s = Math.sqrt(s); for (let i = 0; i < D; i++) v[i] /= s; return v; };
let rows, mine; const compare = comparer(similar, LIMITS.samePhoto);
function prepare() { rows = Array.from({ length: RECENT + 1 }, () => shrink(Array.from({ length: 5 }, rand)).toBase64()); mine = Array.from({ length: 5 }, rand); }
function heavy() { const row = (photo_embedding, i) => ({ event: 'register', server_time: i, device_key: `d${i}`, shelter_id: `s${i}`, photo_embedding, input_stats: {}, nonce: null }); const events = [...rows.map((_, i) => row(null, i)), row(mine, 999)]; return guard(events, signals(events, compare.like(mine, rows.map((t) => Uint8Array.fromBase64(t))))).reasons.length; }
const count = (m) => { sum.rows_read += m.rows_read; sum.rows_written += m.rows_written; sum.queries++; if (m.size_after) sum.d1_size = m.size_after; };
const statement = (s) => ({ raw: s, bind: (...a) => statement(s.bind(...a)), all: async () => { const r = await s.all(); count(r.meta); return r; }, run: async () => { const r = await s.run(); count(r.meta); return r; }, first: async (k) => { const r = await s.all(); count(r.meta); const x = r.results[0] ?? null; return k && x ? x[k] : x; } });
let shots; // __scan이 훑을 사진들: 처음에 [길이들의 JSON][사진들]로 받는다
let real, db; // 감싼 DB가 요청마다 바뀌면 Worker가 비밀값을 매번 다시 읽는다. 한 번만 감싼다
const wrap = (env) => {
  if (!db) { real = env.DB; db = { prepare: (q) => statement(real.prepare(q)), batch: async (l) => { const r = await real.batch(l.map((s) => s.raw)); r.forEach((x) => count(x.meta)); return r; } }; }
  return { ...env, DB: db, PHOTOS: { get: (...a) => { sum.kv_get++; return env.PHOTOS.get(...a); }, put: (k, v, o) => { sum.kv_put++; sum.kv_put_bytes += v.byteLength; return env.PHOTOS.put(k, v, o); }, delete: (k) => { sum.kv_delete++; return env.PHOTOS.delete(k); } } };
};
export default {
  async fetch(req, env, ctx) {
    const { pathname, searchParams } = new URL(req.url); if (pathname === '/api/__heavy') { let x = 0; const n = Number(searchParams.get('n')); if (!n) prepare(); for (let i = 0; i < n; i++) x += heavy(); return new Response(String(x)); }
    if (pathname === '/api/__scan') { if (req.method === 'POST') { const b = await req.arrayBuffer(), k = JSON.parse(searchParams.get('sizes')); let at = 0; shots = k.map((z) => new Uint8Array(b, at, (at += z, z))); return new Response('ok'); } let x = 0; for (let i = 0; i < Number(searchParams.get('n')); i++) for (const p of shots) x += jpegSize(p, compare.marks(p)).width; return new Response(String(x)); }
    if (pathname === '/api/__cost') { const r = Response.json(sum); sum = zero(); return r; }
    if (!pathname.startsWith('/api/')) return worker.fetch(req, env, ctx); // miniflare의 준비 확인(GET /)이 가끔 섞인다. 앱은 /api/만 보내므로 세지 않는다
    const before = [sum.rows_read, sum.rows_written], r = await worker.fetch(req, wrap(env), ctx), k = `${req.method} ${pathname.replace(/^(\/api\/(?:campaigns|photos)\/)[^/]+/, '$1:id')}`, x = sum.by_route[k] ??= { requests: 0, rows_read: 0, rows_written: 0 };
    x.requests++; x.rows_read += sum.rows_read - before[0]; x.rows_written += sum.rows_written - before[1]; return r;
  },
  scheduled: (e, env, ctx) => worker.scheduled(e, wrap(env), ctx),
};
