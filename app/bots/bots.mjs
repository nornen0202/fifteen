// 실험 2c: 합성 봇과 정상 모의 기록을 만들어 guard.js를 잰다. 명세는 docs/BOT-SCENARIOS.md, 결과는 results/phase3-bots.md.
// 모두 우리가 만든 모의 기록이다. 실제 공격이나 실제 보호소의 기록이 아니다.
//   node app/bots/bots.mjs tune           앞 절반(시나리오마다 0~99번째)의 신호 분포와 결과. 문턱은 이것만 보고 정한다
//   node app/bots/bots.mjs final <json>   뒤 절반(100~199번째)에 한 번. 결과 파일이 있으면 멈춘다
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { LIMITS, guard, signals } from '../www/js/guard.js';
import { ARTIFACTS } from '../serve.mjs';

const SEED = 2027, HALF = 100, dir = path.join(ARTIFACTS, 'app', 'bots'), P = JSON.parse(readFileSync(path.join(dir, 'photos.json'), 'utf8')), raw = readFileSync(path.join(dir, 'photos.bin'));
const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), photo = (i) => ({ e: all.subarray(i * P.dim, (i + 1) * P.dim), h: P.hash[i] });
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, START = Date.UTC(2027, 0, 11, 1);

/** 회차마다 따로 시드를 만든다. 앞 절반과 뒤 절반이 서로 영향을 주지 않는다. */
function world(name, i) {
  let a = createHash('sha256').update(`${SEED}/${name}/${i}`).digest().readUInt32LE(0);
  const u = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const between = (x, y) => x + (y - x) * u(), int = (x, y) => Math.floor(between(x, y + 1)), normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()), around = (mid, s) => mid * Math.exp(s * normal());
  const pick = (xs, n) => { const c = [...xs]; for (let k = 0; k < n; k++) { const j = k + Math.floor(u() * (c.length - k)); [c[k], c[j]] = [c[j], c[k]]; } return c.slice(0, n); };
  const key = () => Array.from({ length: 16 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[int(0, 31)]).join('');
  // 앞 절반과 뒤 절반은 서로 다른 사진을 쓴다(묶음 사진만 수가 적어 함께 쓴다)
  const half = i < HALF ? 0 : 1, plain = Array.from({ length: P.plain / 2 }, (_, k) => k + half * P.plain / 2), src = P.source.filter((_, k) => k % 2 === half);
  return { u, between, int, around, pick, key, plain, src, clock: START + int(0, 8 * HOUR) };
}

/** 사람이 입력한 칸: 사람마다 글자당 시간이 다르고(중앙값 280ms) 칸마다 생각하는 시간이 붙는다 */
function human(w, pace = Math.max(130, w.around(280, 0.35))) {
  const field = (chars, pasted = false) => ({ chars, ms: Math.round(chars * pace * w.between(0.85, 1.2) + w.between(300, 2500)), pasted });
  return { name: field(w.int(3, 10)), 'line-1': field(w.int(12, 30)), 'line-2': field(w.int(12, 30)), 'line-3': field(w.int(12, 30)) };
}
/** 모의 서버: 받은 시각과 한 번 쓰는 값을 채운다 */
const register = (w, at, more) => ({ event: 'register', t_ms: w.int(60 * SEC, 400 * SEC), server_time: Math.round(at), nonce: w.key(), ...more });
const shots = (ids) => ({ photo_hash: ids.map((i) => photo(i).h), photo_embedding: ids.map((i) => photo(i).e) });
const post = (w, at, who, ids, stats = human(w)) => register(w, at, { ...who, ...shots(ids), input_stats: stats });
const shuffle = (w, xs) => w.pick(xs, xs.length);
const one = (w) => ({ device_key: w.key(), shelter_id: `s-${w.key()}` });

/** 각각 { events, own }: own은 걸려야 할(정상 기록에서는 걸리면 안 되는) 등록의 자리 */
const BOTS = {
  S1: { base: (w) => bulk(w, () => 60 * SEC + w.between(-1, 1) * SEC), hidden: (w) => bulk(w, () => w.between(30, 300) * SEC) },
  S2: { base: (w) => same(w, (i) => i), hidden: (w) => same(w, (i) => i + w.int(1, P.variants)) },
  S3: {
    base: (w) => solo(w, () => { const cut = [0, w.u(), w.u(), w.u(), 1].sort((a, b) => a - b), total = w.between(100, 950); return [w.int(3, 10), w.int(12, 30), w.int(12, 30), w.int(12, 30)].map((chars, i) => ({ chars, ms: Math.round((cut[i + 1] - cut[i]) * total), pasted: false })); }),
    hidden: (w) => solo(w, () => [w.int(3, 10), w.int(12, 30), w.int(12, 30), w.int(12, 30)].map((chars) => ({ chars, ms: Math.round(Array.from({ length: chars }, () => w.between(50, 150)).reduce((a, b) => a + b, 0)), pasted: false }))),
  },
  S4: { base: (w) => shelters(w, w.key()), hidden: (w) => shelters(w, null) },
  S5: { base: (w) => replay(w, (r) => r), hidden: (w) => replay(w, (r) => ({ ...r, t_ms: r.t_ms + w.int(-20 * SEC, 20 * SEC), photo_hash: r.photo_hash.map(() => w.key().replace(/[g-z]/g, 'a')) })) },
};
const every = (events) => ({ events, own: events.map((_, i) => i) });
function bulk(w, gap) { const who = one(w), ids = w.pick(w.plain, 250); let t = w.clock; return every(Array.from({ length: 50 }, (_, k) => post(w, t += gap(), who, ids.slice(k * 5, k * 5 + 5)))); }
function same(w, change) { const who = one(w), ids = w.pick(w.src, 5); let t = w.clock; const events = Array.from({ length: 10 }, () => post(w, t += w.around(20, 0.6) * MIN, who, ids.map(change))); return { events, own: events.map((_, i) => i).slice(1) }; } // 첫 건은 아직 중복이 아니다
function solo(w, fields) { const [name, a, b, c] = fields(); return every([post(w, w.clock, one(w), w.pick(w.plain, 5), { name, 'line-1': a, 'line-2': b, 'line-3': c })]); }
function shelters(w, device) { const ids = w.pick(w.plain, 50); let t = w.clock; return every(Array.from({ length: 10 }, (_, k) => post(w, t += w.around(60, 0.5) * MIN, { device_key: device ?? w.key(), shelter_id: `s-${w.key()}` }, ids.slice(k * 5, k * 5 + 5)))); }
function replay(w, change) { const first = post(w, w.clock, one(w), w.pick(w.plain, 5)); let t = w.clock; const events = [first, ...Array.from({ length: 20 }, () => ({ ...change(first), server_time: Math.round(t += w.around(2, 0.8) * MIN) }))]; return { events, own: events.map((_, i) => i).slice(1) }; }

const FINE = {
  '구조 직후 한 번에 20건': (w) => { const who = one(w), ids = w.pick(w.plain, 100), pace = Math.max(130, w.around(280, 0.35)); let t = w.clock; return every(Array.from({ length: 20 }, (_, k) => post(w, t += w.around(4, 0.4) * MIN, who, ids.slice(k * 5, k * 5 + 5), human(w, pace)))); },
  '한 배 새끼들의 닮은 사진': (w) => { const who = one(w), g = shuffle(w, P.litter[w.int(0, P.litter.length - 1)]), each = 3; let t = w.clock; const n = Math.min(5, Math.floor(g.length / each)); return every(Array.from({ length: n }, (_, k) => post(w, t += w.around(6, 0.4) * MIN, who, g.slice(k * each, k * each + each)))); },
  '써 둔 소개 글 붙여넣기': (w) => { const paste = (chars) => ({ chars, ms: Math.round(w.between(800, 5000)), pasted: true }); return every([post(w, w.clock, one(w), w.pick(w.plain, 5), { name: w.u() < 0.5 ? paste(w.int(3, 10)) : human(w).name, 'line-1': paste(w.int(12, 30)), 'line-2': paste(w.int(12, 30)), 'line-3': paste(w.int(12, 30)) })]); },
  '컴퓨터 한 대를 여러 보호소가 함께 씀': (w) => { const device_key = w.key(), n = w.int(2, 4), names = Array.from({ length: n }, () => `s-${w.key()}`), total = w.int(n, 8), ids = w.pick(w.plain, total * 5); let t = w.clock; return every(Array.from({ length: total }, (_, k) => post(w, t += w.around(45, 0.6) * MIN, { device_key, shelter_id: names[k < n ? k : w.int(0, n - 1)] }, ids.slice(k * 5, k * 5 + 5)))); },
  '연결이 끊겨 같은 등록을 다시 보냄': (w) => { const first = post(w, w.clock, one(w), w.pick(w.plain, 5)); let t = w.clock; const events = [first, ...Array.from({ length: w.int(1, 3) }, () => ({ ...first, server_time: Math.round(t += w.between(2, 60) * SEC) }))]; return every(events); },
};

/** 대조: 시간당 등록 수 제한만. 문턱은 guard와 같은 20건 */
const rateOnly = (events) => { const s = signals(events.map((e) => ({ ...e, photo_embedding: null }))); return { result: s.hour > LIMITS.perHour ? 'review' : 'ok', reasons: [] }; };
const wilson = (k, n) => { const z = 1.959964, p = k / n, m = p + z * z / 2 / n, h = z * Math.sqrt(p * (1 - p) / n + z * z / 4 / n / n), d = 1 + z * z / n; return [Math.max(0, (m - h) / d), Math.min(1, (m + h) / d)].map((v) => Number(v.toFixed(3))); };

/** 회차(run)마다 등록을 차례로 넣는다. 하나라도 걸리면 그 회차를 잡은 것으로 센다. */
function judge(name, make, from, rule, fresh = false) {
  let hit = 0, posts = 0, flagged = 0, reject = 0; const why = {}, first = [];
  for (let i = from; i < from + HALF; i++) {
    const w = world(name, i), made = make(w), events = fresh ? made.events.map((e) => ({ ...e, nonce: w.key() })) : made.events; let at = 0;
    for (const k of made.own) { const r = rule(events.slice(0, k + 1)); posts++; if (r.result === 'ok') continue; flagged++; at ||= k + 1; if (r.result === 'reject') reject++; for (const x of r.reasons) { const y = x.replace(/[\d.]+/g, 'N'); why[y] = (why[y] ?? 0) + 1; } }
    if (at) { hit++; first.push(at); }
  }
  first.sort((a, b) => a - b);
  return { runs: HALF, caught: hit, rate: hit / HALF, ci95: wilson(hit, HALF), posts, posts_flagged: flagged, posts_rejected: reject, first_flagged_post_median: first[first.length >> 1] ?? null, reasons: why };
}
function table(from) {
  const out = { bots: {}, fine: {} };
  for (const [s, v] of Object.entries(BOTS)) for (const [kind, make] of Object.entries(v)) out.bots[`${s} ${kind}`] = { guard: judge(`${s}/${kind}`, make, from, guard), no_filter: { caught: 0 }, rate_limit_only: judge(`${s}/${kind}`, make, from, rateOnly) };
  // 명세 밖의 덧붙임: 재생하는 쪽이 새 nonce를 받아 왔다면
  for (const kind of ['base', 'hidden']) out.bots[`S5 ${kind}, 새 nonce(덧붙임)`] = { guard: judge(`S5/${kind}`, BOTS.S5[kind], from, guard, true), no_filter: { caught: 0 }, rate_limit_only: judge(`S5/${kind}`, BOTS.S5[kind], from, rateOnly, true) };
  for (const [n, make] of Object.entries(FINE)) out.fine[n] = { guard: judge(`fine/${n}`, make, from, guard), rate_limit_only: judge(`fine/${n}`, make, from, rateOnly) };
  return out;
}
const show = (t) => { for (const [part, rows] of Object.entries(t)) for (const [n, r] of Object.entries(rows)) console.log(`${part} ${n}: ${r.guard.caught}/100 [${r.guard.ci95}] 등록 ${r.guard.posts_flagged}/${r.guard.posts}(거절 ${r.guard.posts_rejected}), 처음 걸린 건 ${r.guard.first_flagged_post_median ?? '-'}번째 | 시간당 제한만 ${r.rate_limit_only.caught}/100 | ${JSON.stringify(r.guard.reasons)}`); };

/** 앞 절반에서 회차마다 가장 센 신호의 분포. 문턱을 정할 때 본다. */
function spread() {
  const q = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? [0, 0.05, 0.5, 0.95, 1].map((p) => Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3))).join(' / ') : '-'; };
  const rows = [...Object.entries(BOTS).flatMap(([s, v]) => Object.entries(v).map(([k, m]) => [`${s}/${k}`, m])), ...Object.entries(FINE).map(([n, m]) => [`fine/${n}`, m])];
  for (const [n, make] of rows) {
    const runs = Array.from({ length: HALF }, (_, i) => { const m = make(world(n, i)); return m.own.map((k) => signals(m.events.slice(0, k + 1))); }), of = (k, best) => q(runs.map((r) => { const v = r.map((s) => (k === 'share' ? s.like / s.photos : s[k])).filter((x) => x != null); return v.length ? best(...v) : null; }));
    console.log(`${n}\n   한 시간 ${of('hour', Math.max)} | 하루 ${of('day', Math.max)} | 간격 변동 ${of('spread', Math.min)} | 닮은 사진 비율 ${of('share', Math.max)} | 글자당 ms ${of('msPerChar', Math.min)} | 양식 ms ${of('formMs', Math.min)} | 보호소 수 ${of('shelters', Math.max)}`);
  }
}

if (process.argv[2] === 'tune') { console.log('회차마다 가장 센 값의 최소 / 5% / 중앙 / 95% / 최대'); spread(); show(table(0)); }
else if (process.argv[2] === 'final' && process.argv[3]) {
  const f = await open(process.argv[3], 'wx').catch(() => { throw new Error('뒤 절반은 한 번만 잰다: 아직 없는 파일을 준다'); });
  const t = table(HALF); await f.writeFile(`${JSON.stringify({ note: '우리가 만든 모의 기록. 뒤 절반(100~199번째)에 한 번. 정상 기록에서 걸린 건수는 오탐률이 아니다', seed: SEED, limits: LIMITS, ...t }, null, 1)}\n`); await f.close(); show(t);
} else { console.error('tune 또는 final <json>'); process.exitCode = 2; }
