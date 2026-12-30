// 시험용 진입점: 진짜 Worker를 그대로 부르되 KV의 쓰기와 지우기를 세고, 시키면 실패하게 한다. /api/__kv?fail=delete|put|none. 배포 묶음에는 들어가지 않는다.
import worker from '../server/worker.js';

let n = { put: 0, delete: 0 }, fail = 'none';
const op = (kv, k) => async (...a) => { if (fail === k) throw new Error(`KV ${k} failed`); n[k]++; return kv[k](...a); };
const wrap = (env) => new Proxy(env, { get: (e, k) => (k === 'PHOTOS' ? { get: (...a) => e.PHOTOS.get(...a), put: op(e.PHOTOS, 'put'), delete: op(e.PHOTOS, 'delete') } : e[k]) });
export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url); if (u.pathname !== '/api/__kv') return worker.fetch(req, wrap(env), ctx);
    fail = u.searchParams.get('fail') ?? fail; const r = Response.json(n); if (u.searchParams.has('zero')) n = { put: 0, delete: 0 }; return r;
  },
  scheduled: (e, env, ctx) => worker.scheduled(e, wrap(env), ctx),
};
