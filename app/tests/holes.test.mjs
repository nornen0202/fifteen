// 공개 전 검토에서 나온 허점. 고치기 전에는 실패하던 시험이다: 열쇠 없는 지우기, 고쳐 쓴 nonce, 남의 번호와 하루 몫, 사진의 부가 정보, 못 지운 사진, 겹친 만들기, 끝없는 신고·보호소·본문·읽기.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS, startWorker } from '../server/local.mjs';
import { CRON, DAILY, MAX, bareJpeg, jpegSize } from '../www/js/rules.js';
import { ARTIFACTS } from '../paths.mjs';
import { client, id, jpeg, seg } from './wire.mjs';

const many = { limit: 1e6, period: 60 }, start = () => startWorker({ limits: { WRITES: many, GIFTS: many }, entry: 'tests/flaky-worker.js' }), w = await start(); after(() => w.stop());
const { ask, post, draft, send, see, give } = client(w, { fresh: true }), DAY = 86_400_000;
const n = (sql, ...a) => w.db.prepare(`SELECT COUNT(*) n FROM ${sql}`).bind(...a).first('n'), cron = async (when, on = w) => (await on.mf.getWorker()).scheduled({ cron: when });
const kv = async (q = '', on = w) => (await ask(`__kv?${q}`, { on })).x, stored = async (on = w) => { const all = []; let cursor; do { const r = await on.kv.list({ cursor }); all.push(...r.keys.map((k) => k.name)); cursor = r.list_complete ? null : r.cursor; } while (cursor); return all; };
const del = (key, owner) => ask(`campaigns/${key}`, { method: 'DELETE', headers: owner ? { Authorization: `Bearer ${owner}` } : {} }), later = async (f) => { for (let i = 0; i < 100; i++) { if (await f()) return true; await new Promise((ok) => setTimeout(ok, 30)); } return false; }; // 답을 준 뒤에 하는 일(waitUntil)을 기다린다

test('지우기: 없는 번호, 틀린 열쇠, 예시(kopi) 모두 네 표의 줄 수를 바꾸지 않는다', async () => {
  const { c } = await send(); await give(c.id, 1000); await post(`campaigns/${c.id}/reports`, { reason: 'photos' }); await w.db.prepare('INSERT INTO pins (campaign) VALUES (?)').bind(c.id).run();
  await w.db.prepare("INSERT INTO registers (created, campaign, shelter, device, stats, vectors) VALUES (1, 'orphan01', 'demo', '', '{}', '')").run(); // 캠페인 없이 기록만 있는 번호
  const all = async () => Object.fromEntries(await Promise.all(['campaigns', 'gifts', 'registers', 'reports', 'pins'].map(async (t) => [t, await n(t)]))), before = await all(); assert.equal(await n("registers WHERE campaign = 'kopi'"), 1);
  for (const key of ['kopi', 'orphan01', 'zzzzzzzz', c.id]) for (const owner of [null, id(32)]) { const r = await del(key, owner); assert.deepEqual([r.status, r.x.error], [404, 'gone'], key); assert.deepEqual(await all(), before, `${key}: 줄 수가 그대로여야 한다`); }
});

test('쓴 값에 조각을 더 붙여도 다시 쓰지 못한다(만들기와 후원)', async () => {
  const a = await send(), { nonce } = await see(a.c.id); assert.equal((await give(a.c.id, 1000, 'qr', nonce)).status, 201);
  for (const more of ['.1', '.', '..', '.x.y']) { const r = await send({ nonce: a.c.nonce + more }), g = await give(a.c.id, 1000, 'qr', nonce + more); assert.deepEqual([r.status, r.x.error, g.status, g.x.error], [400, 'nonce', 400, 'nonce'], more); }
  assert.equal(await n('gifts WHERE campaign = ?', a.c.id), 1);
});

test('남의 번호로 만들기: KV에 쓰지도 지우지도 않고 하루 몫도 쓰지 않는다. 후원이 온 자기 것도 같다', async () => {
  const a = await send(), b = await send(); await give(b.c.id, 1000); const d = []; for (let i = 0; i < 12; i++) d.push(await draft({ id: a.c.id }), await draft({ id: b.c.id, owner: b.c.owner })); await w.db.prepare('DELETE FROM days').run(); await kv('zero');
  const got = await Promise.all(d.map((x) => ask('campaigns', { method: 'POST', body: x.body }))); assert.ok(got.every((r) => r.status === 409 && r.x.error === 'taken')); assert.deepEqual(await kv(), { put: 0, delete: 0 }); assert.equal(await n('days'), 0);
});

test('만들기의 KV 쓰기는 하루 상한을 넘지 못한다: 같은 값 여러 건, 남의 번호, 같은 번호 여러 건이 동시에 와도', async () => {
  const one = await start(); try {
    const c = client(one), a = await c.send(), left = 20, same = await c.draft(), id_ = id(), owner = id(32), all = []; for (let i = 0; i < 15; i++) all.push(same, await c.draft({ id: a.c.id }), await c.draft({ id: id_ }), await c.draft({ id: id_, owner }), await c.draft());
    await one.db.prepare('UPDATE days SET n = ?').bind(DAILY.campaigns - left).run(); await kv('zero', one);
    for (let k = 0; k < 3; k++) await Promise.all(all.map((x) => c.ask('campaigns', { method: 'POST', body: x.body }))); // 세 번 되풀이한다
    const { put } = await kv('', one), made = await one.db.prepare('SELECT n FROM days').first('n'); assert.ok(put <= left, `남은 몫 ${left}건에 KV 쓰기 ${put}건`); assert.equal(made, DAILY.campaigns - left + put, '쓴 만큼 몫이 준다');
    const files = (await one.db.prepare('SELECT photos FROM campaigns').all()).results.map((r) => r.photos).sort(); assert.ok(await later(async () => (await stored(one)).length === files.length), '받지 못한 것의 사진은 남지 않는다'); assert.deepEqual((await stored(one)).sort(), files);
  } finally { await one.stop(); }
});

test('KV 쓰기가 실패한 만들기는 하루 몫을 돌려받는다', async () => {
  const d = await draft(); await w.db.prepare('DELETE FROM days').run(); await kv('fail=put'); try { assert.equal((await ask('campaigns', { method: 'POST', body: d.body })).x.error, 'busy'); } finally { await kv('fail=none'); }
  assert.equal(await w.db.prepare('SELECT n FROM days').first('n'), 0); assert.equal((await ask('campaigns', { method: 'POST', body: d.body })).status, 201, '같은 값으로 다시 보내면 된다');
});

/* 사진 */
const small = Object.fromEntries(Object.entries(JSON.parse(readFileSync('app/tests/jpegs.json', 'utf8'))).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));
const splice = (b, at, ...x) => new Uint8Array([...b.subarray(0, at), ...x.flat(), ...b.subarray(at)]), PRIVATE = [...Buffer.from('PRIVATE GPS 3.139,101.686')], has = (b) => Buffer.from(b).includes('PRIVATE');
/** 첫 스캔 뒤에 처음 나오는 표식의 자리(프로그레시브면 다음 표, 아니면 끝) */
const second = (b) => { let i = Buffer.from(b).indexOf(Buffer.from([0xff, 0xda])) + 2; for (; !(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)); i++); return i; };
const thumb = (b) => splice(b, 2, seg(0xe0, [...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 3, 3, ...PRIVATE, 0, 0]));

test('사진 속 글: 허용한 표식만 받는다. SOS 앞, 스캔 사이, 끝 뒤 어디에 넣어도 거절하고 bareJpeg는 뺀다', async () => {
  const p = small.progressive, b = small.baseline, end = b.length, bad = {
    'JFIF 썸네일': thumb(b), 'APP2(색 프로필)': splice(b, 2, seg(0xe2, PRIVATE)), APP5: splice(b, 2, seg(0xe5, PRIVATE)), APP11: splice(b, 2, seg(0xeb, PRIVATE)), APP15: splice(b, 2, seg(0xef, PRIVATE)), '모르는 APP0': splice(b, 2, seg(0xe0, PRIVATE)), 'Adobe처럼 보이는 APP14': splice(b, 2, seg(0xee, [...Buffer.from('Adobe'), ...PRIVATE])), '모르는 표식': splice(b, 2, seg(0xf3, PRIVATE)),
    '스캔 사이의 주석': splice(p, second(p), seg(0xfe, PRIVATE)), '스캔 사이의 EXIF': splice(p, second(p), seg(0xe1, PRIVATE)), '마지막 스캔 뒤의 주석': splice(b, end - 2, seg(0xfe, PRIVATE)), '끝 뒤의 글': splice(b, end, PRIVATE, [0xff, 0xd9]), '끝 뒤의 다른 사진': splice(b, end, [...small.tagged]),
  };
  for (const [k, x] of Object.entries(bad)) { assert.equal(jpegSize(x), null, `${k}: 받으면 안 된다`); const c = bareJpeg(x); assert.ok(jpegSize(c), `${k}: 빼면 받는다`); assert.ok(!has(c), `${k}: 남았다`); }
  assert.equal((await send({}, { photos: [bad['끝 뒤의 글']] })).x.error, 'photo-type'); assert.equal((await send({}, { photos: [b, bareJpeg(p)] })).status, 201);
  for (const [k, x] of Object.entries({ '길이가 어긋난 DQT': splice(b, 2, seg(0xdb, [0, ...Array(64).fill(1), ...PRIVATE])), '길이가 어긋난 DHT': splice(b, 2, seg(0xc4, [0, ...Array(16).fill(0), ...PRIVATE])), '길이가 어긋난 DRI': splice(b, 2, seg(0xdd, [0, 0, ...PRIVATE])), '두 번째 SOF': splice(b, 2, seg(0xc0, [8, 0, 9, 0, 9, 1, 1, 0x11, 0])), '긴 SOF': jpeg(800, 600, 900, seg(0xc0, [8, 0, 9, 0, 9, 1, 1, 0x11, 0, ...PRIVATE])), '잘린 사진': b.subarray(0, end - 40), 'SOF 없음': new Uint8Array([0xff, 0xd8, ...seg(0xda, [1, 1, 0, 0, 63, 0]), ...Array(200).fill(0), 0xff, 0xd9]) })) assert.equal(jpegSize(x), null, k);
});

test('정상 사진은 bareJpeg를 거치면 늘 통과한다: 프로그레시브, 재시작 표식, 흑백, CMYK, JFIF 썸네일, 색 프로필, EXIF, 회전, 채움 바이트, 예시와 시험 사진', () => {
  const real = [['app/www/samples', /\.jpg$/], [path.join(ARTIFACTS, 'app/tmp/fixtures'), /^(bowl|food|rotated|shot|tiny|used)\.jpg$/]].flatMap(([dir, re]) => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).map((f) => [f, new Uint8Array(readFileSync(path.join(dir, f)))]) : [])); assert.ok(real.length >= 15, `${real.length}장`);
  for (const [k, b] of [...Object.entries(small), ...real]) for (const [how, x] of [['그대로', b], ['JFIF 썸네일', thumb(b)], ['EXIF와 색 프로필', splice(b, 2, seg(0xe1, PRIVATE), seg(0xe2, PRIVATE))], ['표식 앞의 채움', splice(splice(b, second(b), [0xff, 0xff]), 2, [0xff, 0xff])], ['끝 뒤의 0', splice(b, b.length, Array(40).fill(0))]]) {
    const c = bareJpeg(x), s = jpegSize(c); assert.ok(s?.width && s.height, `${k}, ${how}`); assert.ok(!has(c), `${k}, ${how}: 정보가 남았다`); assert.deepEqual(bareJpeg(c), c, '두 번 거쳐도 같다');
  }
  assert.deepEqual(jpegSize(bareJpeg(small.progressive_restart)), { width: 96, height: 72 });
});

/* 못 지운 사진 */
test('지우기: 사진을 못 지우면 그렇게 답하고, 매시간 예약이 다시 지운다', async () => {
  const { c } = await send(), { file } = (await see(c.id)).campaign, ok = await send(); await kv('fail=delete');
  try { const r = await del(c.id, c.owner); assert.deepEqual([r.status, r.x], [200, { deleted: true, photos: 'later' }]); assert.equal((await ask(`campaigns/${c.id}`)).status, 404); assert.ok((await stored()).includes(file)); assert.equal(await n('trash WHERE file = ?', file), 1); await cron(CRON.hourly); assert.equal(await n('trash WHERE file = ?', file), 1, '아직 못 지웠으면 줄이 남는다'); } finally { await kv('fail=none'); }
  await cron(CRON.hourly); assert.ok(!(await stored()).includes(file)); assert.equal(await n('trash'), 0); assert.deepEqual((await del(ok.c.id, ok.c.owner)).x, { deleted: true, photos: 'gone' }); assert.equal(await n('trash'), 0);
});

test('고쳐 다시 만들 때 옛 사진을 못 지우면 매시간 예약이 지운다', async () => {
  const a = await send(), { file } = (await see(a.c.id)).campaign; await kv('fail=delete'); try { assert.equal((await send({ id: a.c.id, owner: a.c.owner })).status, 201); assert.equal(await n('trash WHERE file = ?', file), 1); } finally { await kv('fail=none'); }
  await cron(CRON.hourly); const now = (await see(a.c.id)).campaign.file, all = await stored(); assert.notEqual(now, file); assert.ok(!all.includes(file) && all.includes(now)); assert.equal(await n('trash'), 0);
});

test('같은 번호와 열쇠로 동시에 두 번 만들어도 기록은 한 줄이고 남는 사진이 없다(20번)', async () => {
  const pairs = []; for (let i = 0; i < 20; i++) { const key = id(), owner = id(32); pairs.push([await draft({ id: key, owner }), await draft({ id: key, owner }), key]); }
  const got = await Promise.all(pairs.flatMap(([a, b]) => [a, b].map((d) => ask('campaigns', { method: 'POST', body: d.body })))); assert.ok(got.every((r) => r.status === 201), JSON.stringify(got.map((r) => r.x.error)));
  for (const [, , key] of pairs) { assert.equal(await n('registers WHERE campaign = ?', key), 1, '등록 기록'); const now = (await see(key)).campaign.file; assert.ok(await later(async () => (await stored()).filter((f) => f.startsWith(key)).length === 1), '사진'); assert.deepEqual((await stored()).filter((f) => f.startsWith(key)), [now]); }
  assert.ok(await later(async () => await n('trash') === 0));
});

/* 끝이 없던 것 */
test('신고: 한 페이지의 같은 이유는 20건까지만 적고 답은 같다', async () => {
  const { c } = await send(), all = await Promise.all(Array.from({ length: 50 }, (_, i) => new Promise((ok) => setTimeout(ok, i * 5)).then(() => post(`campaigns/${c.id}/reports`, { reason: i % 2 ? 'untrue' : 'cruel' })))); assert.ok(all.every((r) => r.status === 201));
  for (let i = 0; i < 25; i++) await post(`campaigns/${c.id}/reports`, { reason: 'cruel' }); assert.equal(await n("reports WHERE campaign = ? AND reason = 'cruel'", c.id), 20); assert.ok(await n('reports WHERE campaign = ?', c.id) <= 40);
  assert.equal((await post(`campaigns/${c.id}/reports`, { reason: 'remove' })).status, 201); assert.equal(await n("reports WHERE campaign = ? AND reason = 'remove'", c.id), 1, '다른 이유는 따로 센다');
});

test('보호소: 하루 20곳까지. 14일이 지나도록 확인되지 않고 페이지가 없는 곳만 청소가 지운다', async () => {
  const one = await start(); try {
    const c = client(one), got = await Promise.all(Array.from({ length: 30 }, (_, i) => c.post('shelters', { name: `S${i}` }))), ok = got.filter((r) => r.status === 201).map((r) => r.x); assert.equal(ok.length, 20); assert.ok(got.filter((r) => r.status !== 201).every((r) => r.status === 503 && r.x.error === 'today'));
    const [page, sure, young] = ok; assert.equal((await c.send({ shelter: page.id, shelterKey: page.key })).status, 201); await one.db.batch([one.db.prepare('UPDATE shelters SET created = ? WHERE id <> ?').bind(Date.now() - 15 * DAY, 'demo'), one.db.prepare('UPDATE shelters SET created = ? WHERE id = ?').bind(Date.now() - 13 * DAY, young.id), one.db.prepare("UPDATE shelters SET status = 'verified' WHERE id = ?").bind(sure.id), one.db.prepare("UPDATE shelters SET created = 0, status = 'unverified' WHERE id = 'demo'")]);
    await cron(CRON.hourly, one); assert.equal(await one.db.prepare('SELECT COUNT(*) n FROM shelters').first('n'), 21); await cron(CRON.daily, one); assert.deepEqual((await one.db.prepare('SELECT id FROM shelters').all()).results.map((r) => r.id).sort(), ['demo', page.id, sure.id, young.id].sort()); assert.equal((await c.post('shelters', { name: 'Tomorrow' })).status, 201);
  } finally { await one.stop(); }
});

/** 길이를 알리지 않고(chunked) 보낸다. 끝을 보내지 않은 채 기다려, 다 받기 전에 답하는지 본다 */
const chunked = (url, p, bytes, { end = false, type } = {}) => new Promise((ok) => { const r = http.request(new URL(p, url), { method: 'POST', headers: type ? { 'Content-Type': type } : {} }, (res) => { let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { clearTimeout(t); r.destroy(); ok({ status: res.statusCode, text: s }); }); }), t = setTimeout(() => { r.destroy(); ok({ status: 'no answer' }); }, 4000); r.on('error', () => {}); for (let i = 0; i < bytes.length; i += 65536) r.write(bytes.subarray(i, i + 65536)); if (end) r.end(); });
test('길이를 알리지 않은 본문은 읽으면서 세고 한도를 넘는 순간 멈춘다. 한도 안이면 받는다', async () => {
  const url = await w.mf.ready, d = await draft(); assert.equal((await chunked(url, '/api/campaigns', d.body, { end: true })).status, 201); const g = Buffer.from(JSON.stringify({ cents: 1000, method: 'qr', nonce: (await see(d.c.id)).nonce })); assert.equal((await chunked(url, `/api/campaigns/${d.c.id}/gifts`, g, { end: true })).status, 201);
  assert.equal((await chunked(url, '/api/campaigns', Buffer.alloc(MAX.body + 1))).status, 413); assert.equal((await chunked(url, `/api/campaigns/${d.c.id}/gifts`, Buffer.alloc(5000, 32))).status, 413); assert.equal((await chunked(url, '/api/shelters', Buffer.alloc(5000, 32))).status, 413);
  const lock = await startWorker({ limits: {}, lock: 'open sesame' }); try { const u = await lock.mf.ready, type = 'application/x-www-form-urlencoded'; assert.equal((await chunked(u, '/', Buffer.alloc(3000, 97), { type })).status, 413); assert.equal((await chunked(u, '/', Buffer.from('password=open+sesame'), { type, end: true })).status, 303); } finally { await lock.stop(); }
});

test('읽기: 주소 하나에 분당 120번. 다른 주소는 그대로다', async () => {
  const one = await startWorker(); try {
    const c = client(one), left = 60_000 - Date.now() % 60_000; if (left < 15_000) await new Promise((ok) => setTimeout(ok, left + 100)); assert.equal(LIMITS.READS?.limit, 120); // 분마다 새로 세므로 도중에 분이 바뀌지 않게 한다
    const got = await Promise.all(Array.from({ length: 150 }, (_, i) => c.ask(['campaigns', 'campaigns/zzzzzzzz', 'photos/none-such-file'][i % 3]))), stop = got.filter((r) => r.status === 429); assert.equal(stop.length, 30); assert.ok(stop.every((r) => r.x.error === 'slow-down')); assert.equal((await c.ask('nonce', { method: 'POST' })).status, 200, '쓰기는 따로 센다');
    assert.equal((await c.ask('campaigns', { headers: { 'CF-Connecting-IP': '203.0.113.90' } })).status, 200);
  } finally { await one.stop(); }
});
