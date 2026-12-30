// 하루 상한, 끄는 스위치, 미리보기 잠금, 운영 명령(ops.mjs)과 확인(deploy.mjs verify). 모두 이 PC의 workerd와 wrangler --local에서만 돈다.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { buildApart, leaks } from '../server/build.mjs';
import { config, masked, verify, wrangler, writeConfig } from '../server/deploy.mjs';
import { startWorker } from '../server/local.mjs';
import { clear, pin, place, setSwitch, status, takedown } from '../server/ops.mjs';
import { CRON, DAILY, KEEP_DAYS, MAX, PIN_UNTIL } from '../www/js/rules.js';
import { client, id, jpeg } from './wire.mjs';

const many = { limit: 1e6, period: 60 }, FREE = { WRITES: many, GIFTS: many }, today = () => new Date().toISOString().slice(0, 10);
const on = async (f, o = {}) => { const w = await startWorker({ limits: FREE, ...o }); try { return await f(w, client(w)); } finally { await w.stop(); } };
const days = (w) => w.db.prepare('SELECT n, bytes FROM days WHERE day = ?').bind(today()).first(), stored = async (w) => { let n = 0, cursor; do { const r = await w.kv.list({ cursor }); n += r.keys.length; cursor = r.list_complete ? null : r.cursor; } while (cursor); return n; };
const set = (w, v) => w.db.prepare("UPDATE meta SET v = ? WHERE k = 'closed'").bind(v).run(), tally = (rs) => rs.reduce((a, r) => { const k = r.status === 201 ? 'made' : `${r.status} ${r.x.error}`; a[k] = (a[k] ?? 0) + 1; return a; }, {});

test('상한의 셈: 가장 큰 사진으로 채워도 KV의 무료 1GB를 넘지 않고, 예시만 한 사진으로는 100건이 된다', () => {
  assert.ok(MAX.photos * MAX.photo * DAILY.campaigns * KEEP_DAYS > 1e9, '건수만으로는 넘는다. 그래서 바이트로도 막는다');
  assert.ok(DAILY.bytes * (KEEP_DAYS + 2) < 1e9, '14일 보관은 UTC 날짜로 최대 15일에 걸치고, 만료가 늦는 하루를 더 둔다'); assert.ok(DAILY.bytes / 582_626 >= DAILY.campaigns, '예시 5장으로 만든 것(잰 값)');
});

describe('서버', { concurrency: 3 }, () => {
  test('하루 100건: 동시에 130건이 와도 정확히 100건만 받고, 넘친 것은 사진도 남기지 않는다', () => on(async (w, { ask, draft, send }) => {
    const all = await Promise.all(Array.from({ length: 130 }, () => draft())), got = await Promise.all(all.map((d) => ask('campaigns', { method: 'POST', body: d.body })));
    assert.deepEqual(tally(got), { made: 100, '503 today': 30 }); assert.equal((await days(w)).n, 100); assert.equal(await w.db.prepare('SELECT COUNT(*) n FROM campaigns').first('n'), 100); assert.equal(await stored(w), 100);
    assert.deepEqual(await ask('nonce', { method: 'POST' }).then((r) => [r.status, r.x]), [503, { error: 'today' }], '영상을 만들기 전에 알려 준다');
    const first = got.findIndex((r) => r.status === 201), again = await ask('campaigns', { method: 'POST', body: all[first].body }); assert.deepEqual([again.status, again.x.error, again.x.at], [409, 'used', got[first].x.at], '응답을 잃고 다시 보낸 사람은 꽉 찬 뒤에도 처음의 답을 받는다');
    assert.equal((await ask(`campaigns/${all[first].c.id}`)).status, 200, '있던 화면은 그대로 열린다');
    await w.db.prepare("UPDATE days SET day = '2020-01-01'").run(); assert.equal((await send()).status, 201, '날이 바뀌면 다시 받는다'); await (await w.mf.getWorker()).scheduled({ cron: CRON.daily }); assert.equal(await w.db.prepare("SELECT COUNT(*) n FROM days WHERE day = '2020-01-01'").first('n'), 0);
  }));
  test('하루 60MB: 가장 큰 것(2.4MB) 40건이 동시에 오면 25건에서 멈추고, 작은 것은 남은 자리만큼 받는다', () => on(async (w, { ask, draft, send }) => {
    const big = Array.from({ length: MAX.photos }, () => jpeg(1080, 800, MAX.photo)), all = []; for (let i = 0; i < 40; i++) all.push(await draft({}, { photos: big, vectors: [] }));
    const got = []; for (let i = 0; i < 40; i += 10) got.push(...await Promise.all(all.slice(i, i + 10).map((d) => ask('campaigns', { method: 'POST', body: d.body }))));
    assert.deepEqual(tally(got), { made: 25, '503 today': 15 }); assert.deepEqual(await days(w), { n: 25, bytes: 60_000_000 }); assert.equal(await stored(w), 25); assert.equal((await send()).x.error, 'nonce', '꽉 차면 nonce를 받지 못한다');
  }));
  test('KV에 쓴 것은 받지 못하게 되어도 오늘의 몫을 돌려주지 않는다: 같은 값의 동시 재전송, 지우기, 고쳐 만들기. 남의 번호는 쓰기 전에 돌려보내 몫이 그대로다', () => on(async (w, { ask, draft, send }) => {
    const a = await send(); assert.equal((await days(w)).n, 1); assert.equal((await send({ id: a.c.id })).x.error, 'taken'); assert.deepEqual(await days(w), { n: 1, bytes: 500 });
    const d = await draft(), same = await Promise.all(Array.from({ length: 12 }, () => ask('campaigns', { method: 'POST', body: d.body }))); assert.equal(same.filter((r) => r.status === 201).length, 1); const { n: used } = await days(w); assert.ok(used >= 2 && used <= 13, `${used}건`); for (let i = 0; i < 100 && await stored(w) !== 2; i++) await new Promise((ok) => setTimeout(ok, 30)); assert.equal(await stored(w), 2);
    assert.equal((await send({ id: a.c.id, owner: a.c.owner })).status, 201); assert.equal((await days(w)).n, used + 1); assert.equal((await ask(`campaigns/${a.c.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${a.c.owner}` } })).status, 200); assert.equal((await days(w)).n, used + 1, '만들고 지우기를 되풀이해 한도를 피하지 못한다');
  }));
  test('끄는 스위치: make는 만들기만, all은 후원까지 닫는다. 열면 바로 다시 된다. 이미 보낸 것의 답은 잃지 않는다', () => on(async (w, { ask, post, draft, send, see, give }) => {
    const a = await send(), d = await draft(), fresh = async () => (await see(a.c.id)).nonce; assert.equal((await see(a.c.id)).campaign.paused, false);
    await set(w, 'make'); assert.equal((await ask('nonce', { method: 'POST' })).x.error, 'make-closed'); assert.deepEqual(await ask('campaigns', { method: 'POST', body: d.body }).then((r) => [r.status, r.x.error]), [503, 'make-closed']); assert.equal((await post('shelters', { name: 'X' })).x.error, 'make-closed');
    assert.equal((await ask('campaigns', { method: 'POST', body: a.body })).x.error, 'used'); assert.equal((await give(a.c.id, 1000)).status, 201, '후원은 열려 있다'); assert.equal(await stored(w), 1);
    const kept = await fresh(); await set(w, 'all'); assert.deepEqual(await give(a.c.id, 1000, 'qr', kept).then((r) => [r.status, r.x.error]), [503, 'gifts-closed']); const s = await see(a.c.id); assert.equal(s.campaign.paused, true); assert.equal(s.gifts.length, 1); assert.equal((await ask('nonce', { method: 'POST' })).x.error, 'make-closed');
    assert.equal((await post(`campaigns/${a.c.id}/reports`, { reason: 'remove' })).status, 201, '신고는 닫지 않는다'); await set(w, 'typo'); assert.equal((await give(a.c.id, 1000)).x.error, 'gifts-closed', '모르는 값은 모두 닫힌 것으로 본다');
    await set(w, ''); assert.equal((await give(a.c.id, 1000)).status, 201); assert.equal((await ask('campaigns', { method: 'POST', body: d.body })).status, 201); assert.equal((await ask(`campaigns/${a.c.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${a.c.owner}` } })).status, 200);
  }));

  const { dist, drop } = buildApart(); after(drop); const PASS = `${id(12)} &한글`, FILES = ['', 'index.html', 'js/main.js', 'js/api.js', 'model/model.onnx', 'model/heads.bin', 'samples/kopi-embeddings.json', 'vendor/qrcode/qrcode.mjs', 'app.css', '_headers', 'none'];
  const get = (w) => (u, o = {}) => w.mf.dispatchFetch(u, { redirect: 'manual', ...o, ...(o.body instanceof URLSearchParams ? { body: o.body.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...o.headers } } : {}) });
  test('잠금: 비밀번호 없이는 화면, 모델, 예시, API가 모두 401이다. 틀린 값과 지어낸 쿠키도 같다', () => on(async (w) => {
    const at = get(w), enter = (password, p = '') => at(`http://x/${p}`, { method: 'POST', body: new URLSearchParams({ password }) });
    for (const p of FILES) for (const headers of [{}, { Cookie: 'preview=x' }, { Cookie: `preview=${'A'.repeat(43)}` }]) { const r = await at(`http://x/${p}`, { headers }), b = await r.text(); assert.equal(r.status, 401, p); assert.ok(b.length < 3000 && /Preview/.test(b), p); assert.equal(r.headers.get('Cache-Control'), 'no-store'); assert.match(r.headers.get('X-Robots-Tag'), /noindex/); }
    for (const [m, p] of [['GET', 'campaigns'], ['POST', 'nonce'], ['GET', 'photos/aaaaaaaaaaaa'], ['POST', 'campaigns']]) { const r = await at(`http://x/api/${p}`, { method: m, ...(m === 'POST' ? { body: new URLSearchParams({ password: PASS }) } : {}) }); assert.deepEqual([r.status, await r.json()], [401, { error: 'locked' }], p); }
    for (const p of ['', ' ', 'wrong', PASS.toUpperCase(), `${PASS}x`]) { const r = await enter(p); assert.equal(r.status, 401); assert.equal(r.headers.get('Set-Cookie'), null); assert.match(await r.text(), /isn’t the password/); }
    assert.equal((await enter('x'.repeat(5000))).status, 413);
    const ok = await enter(PASS), cookie = ok.headers.get('Set-Cookie'); assert.deepEqual([ok.status, ok.headers.get('Location')], [303, '/']); assert.match(cookie, /^preview=[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/); assert.ok(!cookie.includes(PASS)); assert.equal((await enter(PASS, '/evil.example/x')).headers.get('Location'), '/evil.example/x', '다른 곳으로 보내지 않는다');
    const headers = { Cookie: `a=1; ${cookie.split(';')[0]}` }; for (const p of FILES) { const r = await at(`http://x/${p}`, { headers }); await r.arrayBuffer(); if (p === 'none' || p === '_headers') assert.equal(r.status, 404, p); else { assert.ok([200, 307].includes(r.status), `${p} ${r.status}`); assert.match(r.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/, p); assert.match(r.headers.get('Cache-Control'), /private/); } }
    assert.equal((await at('http://x/api/campaigns', { headers })).status, 200); const v = await verify('http://x', 'locked', { password: PASS, get: at }); assert.ok(v.ok, JSON.stringify(v.checks.filter((c) => !c.ok))); assert.equal((await verify('http://x', 'open', { get: at })).ok, false);
  }, { assets: dist, lock: PASS }));
  test('잠금: 비밀번호를 아직 넣지 않았으면 아무도 못 연다. 여러 번 틀리면 잠시 막힌다', async () => {
    await on(async (w) => { for (const body of [undefined, new URLSearchParams({ password: '' }), new URLSearchParams({ password: 'undefined' })]) for (const p of ['', 'js/main.js', 'api/campaigns']) { const r = await get(w)(`http://x/${p}`, { method: body ? 'POST' : 'GET', body }); await r.text(); assert.equal(r.status, 503, p); } }, { assets: dist, lock: '' });
    await on(async (w) => { const s = [], left = 60_000 - Date.now() % 60_000; if (left < 20_000) await new Promise((ok) => setTimeout(ok, left + 100)); /* 분마다 새로 세므로 도중에 분이 바뀌면 막히지 않는다 */ for (let i = 0; i < 26; i++) { const r = await get(w)('http://x/', { method: 'POST', body: new URLSearchParams({ password: 'guess' }), headers: { 'CF-Connecting-IP': '203.0.113.9' } }); await r.text(); s.push(r.status); } assert.ok(s.slice(0, 20).every((x) => x === 401) && s.at(-1) === 429, s.join()); }, { assets: dist, lock: PASS, limits: { WRITES: { limit: 20, period: 60 }, GIFTS: many } });
  });
  test('연 모양: 정적 파일은 Worker를 거치지 않고 나가고(_headers가 붙음), 설정 하나로 잠금과 함께 바뀐다', () => on(async (w) => {
    const v = await verify('http://x', 'open', { get: get(w) }); assert.ok(v.ok, JSON.stringify(v.checks.filter((c) => !c.ok))); assert.equal((await verify('http://x', 'locked', { get: get(w) })).ok, false);
    for (const locked of [true, false]) { const c = config(locked); assert.deepEqual(c.triggers.crons, ['0 * * * *', '0 19 * * *']); assert.deepEqual([c.vars.LOCK, c.assets.run_worker_first, c.preview_urls, c.observability.enabled, c.send_metrics], [locked ? 'on' : 'off', locked, false, false, false]); assert.doesNotMatch(JSON.stringify(c), /password|account_id/i); }
  }, { assets: dist }));

  test('운영 명령: wrangler --local이 보는 같은 D1과 KV에서 신고 확인, 마른 실행, 내리기, 정리, 스위치', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'fifteen-ops-')), c = config(false), o = { persist: path.join(folder, 'v3'), ids: { d1: c.d1_databases[0].database_id, kv: c.kv_namespaces[0].id } }, cli = (...a) => { try { return { code: 0, x: JSON.parse(execFileSync(process.execPath, ['app/server/ops.mjs', ...a, '--local', folder], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) }; } catch (e) { return { code: e.status, x: JSON.parse(e.stdout) }; } };
    try {
      const m = await on(async (w, { ask, post, send, give, see }) => {
        const demo = (await send({ name: 'Reported' })).c, fine = (await send()).c, s = (await post('shelters', { name: 'Real' })).x, real = (await send({ shelter: s.id, shelterKey: s.key })).c; await w.db.prepare("UPDATE shelters SET status = 'verified' WHERE id = ?").bind(s.id).run();
        await give(demo.id, 1000); await give(real.id, 1000); await post(`campaigns/${demo.id}/reports`, { reason: 'cruel' }); await post(`campaigns/${demo.id}/reports`, { reason: 'cruel' }); await post(`campaigns/${real.id}/reports`, { reason: 'remove' }); await post(`campaigns/${fine.id}/reports`, { reason: 'photos' });
        return { demo, fine, real, shelter: s.id, secret: await w.db.prepare("SELECT v FROM meta WHERE k = 'secret'").first('v'), files: Object.fromEntries(await Promise.all([demo, fine, real].map(async (x) => [x.id, (await see(x.id)).campaign.file]))), all: (await ask('campaigns')).status };
      }, o), p = place(folder);
      const a = cli('status'); assert.equal(a.code, 0, JSON.stringify(a.x)); assert.deepEqual([a.x.attention, a.x.switch, a.x.today_utc.made, a.x.today_utc.photo_bytes, a.x.storage.campaigns, a.x.storage.photo_bytes_now, a.x.storage.photo_bytes_at_most, a.x.warnings], [true, 'open', 3, 1500, 3, 1500, 1500, []]);
      assert.deepEqual(a.x.reports.map((r) => [r.campaign, r.reason]).sort(), [[m.demo.id, 'cruel'], [m.fine.id, 'photos'], [m.real.id, 'remove']].sort()); assert.ok(!JSON.stringify(a.x).includes(m.secret) && !JSON.stringify(a.x).includes(m.demo.owner), '비밀은 나오지 않는다'); assert.equal(a.x.storage.d1_bytes, null, 'wrangler --local은 DB 크기를 주지 않는다. 배포한 곳은 준다(미확인)');
      const dry = cli('takedown', m.demo.id, '--dry-run'); assert.deepEqual([dry.code, dry.x.dry_run, dry.x.done, dry.x.gifts], [0, true, false, 1]); const same = status(p); assert.deepEqual([same.reports, same.storage], [a.x.reports, a.x.storage], '마른 실행과 status는 아무것도 바꾸지 않는다');
      for (const bad of [["x' OR 1=1--"], ['kopi'], []]) assert.equal(cli('takedown', ...bad).code, 2); assert.deepEqual([cli('takedown', 'zzzzzzzz').code, cli('close', 'everything').code, cli('nothing').code], [1, 2, 2]);
      assert.equal(takedown(p, m.demo.id).done, true); assert.deepEqual([takedown(p, m.real.id).ledger_kept, clear(p, m.fine.id).cleared], [true, 1]); assert.equal(takedown(p, m.demo.id).found, false);
      assert.equal(setSwitch(p, 'all').switch, 'all-closed'); const z = status(p); assert.deepEqual([z.switch, z.warnings.length, z.reports.map((r) => r.campaign), z.storage.campaigns], ['all-closed', 1, [m.real.id], 2]);
      await on(async (w, { ask, see, give }) => {
        assert.equal((await ask('nonce', { method: 'POST' })).x.error, 'make-closed'); await set(w, ''); assert.equal((await ask(`campaigns/${m.demo.id}`)).status, 404); for (const t of ['gifts', 'registers', 'reports']) assert.equal(await w.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE campaign = ?`).bind(m.demo.id).first('n'), 0, t);
        assert.deepEqual(await Promise.all([m.demo, m.fine, m.real].map(async (x) => (await ask(`photos/${m.files[x.id]}`)).status)), [404, 200, 404]); const r = await see(m.real.id); assert.deepEqual([r.campaign.open, r.gifts.length], [false, 1], '실제 보호소의 장부는 남고 후원만 닫힌다'); assert.equal((await give(m.real.id, 1000)).x.error, 'unverified'); assert.equal((await give(m.fine.id, 1000)).status, 201);
      }, o);
      assert.deepEqual([cli('close', 'make').x.switch, cli('open').x.switch], ['make-closed', 'open']);
      wrangler(['d1', 'execute', 'fifteen', '--local', '--persist-to', path.join(folder, 'new'), '--yes', '--file', path.join(dist, '..', 'schema.sql'), '--config', writeConfig(true, path.join(folder, 'w.json'))]); assert.equal(status(place(path.join(folder, 'new'))).attention, false, '배포 묶음의 schema.sql이 wrangler로 들어가고, 빈 곳에서도 status가 돈다');
      assert.equal((await on(async (w) => w.db.prepare('SELECT COUNT(*) n FROM campaigns').first('n'), { persist: path.join(folder, 'v3'), ids: o.ids })), 2, '껐다 켜도 남는다(serve.mjs)');
    } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  });
});

test('pin: 표가 없던 DB에 schema를 다시 돌려도 자료가 남고, 기한과 KV 사진이 함께 늘고, 매시간 0으로 돌아가고, 내리면 함께 없어진다', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'fifteen-pin-test-')), c = config(false), o = { persist: path.join(folder, 'v3'), ids: { d1: c.d1_databases[0].database_id, kv: c.kv_namespaces[0].id } }, end = Date.parse(PIN_UNTIL), cli = (...a) => { const r = spawnSync(process.execPath, ['app/server/ops.mjs', ...a, '--local', folder], { encoding: 'utf8' }); return { code: r.status, x: JSON.parse(r.stdout) }; };
  try {
    const photos = [jpeg(1080, 810, 40_000), jpeg(600, 1080, 7001)], m = await on(async (w, { send, post, give }) => {
      const a = (await send({ name: 'Video' }, { photos })).c, s = (await post('shelters', { name: 'Real' })).x; await w.db.prepare("UPDATE shelters SET status = 'verified' WHERE id = ?").bind(s.id).run(); const real = (await send({ shelter: s.id, shelterKey: s.key })).c;
      await give(a.id, 1000); await w.db.prepare('DROP TABLE pins').run(); return { a, real }; // 고정이 생기기 전에 배포한 DB
    }, o), p = place(folder);
    await on(async (w, { see }) => { const x = await see(m.a.id); assert.deepEqual([x.gifts.length, x.campaign.pinned], [1, false], '자료가 그대로 있다'); assert.ok(Math.abs(x.campaign.expires - Date.now() - KEEP_DAYS * 86_400_000) < 120_000); }, o); // 켤 때 schema를 다시 돌린다
    for (const [bad, code] of [[['zzzzzzzz'], 1], [[m.real.id], 2], [[m.a.id, '--until', '2020-01-01'], 2], [[m.a.id, '--until', '2027-05-02'], 2], [[m.a.id, '--until', 'x'], 2], [["x' OR 1=1--"], 2]]) assert.equal(cli('pin', ...bad).code, code, bad.join(' ')); assert.deepEqual(status(p).pinned, []);
    const done = cli('pin', m.a.id); assert.deepEqual([done.code, done.x.done, done.x.until, done.x.photo_bytes], [0, true, new Date(end).toISOString(), 47_001]); assert.equal(pin(p, m.a.id).done, true, '두 번 해도 같다'); assert.deepEqual(status(p).pinned.map((x) => [x.campaign, x.until, x.received_cents, x.goal_cents]), [[m.a.id, new Date(end).toISOString(), 1985, 5000]]);
    await on(async (w, { see, ask, give }) => {
      const { campaign: x } = await see(m.a.id); assert.deepEqual([x.pinned, x.expires], [true, end]); assert.deepEqual([...(await ask(`photos/${x.file}`)).b], [...photos[0], ...photos[1]], '사진은 바이트까지 그대로다'); assert.equal((await w.kv.list()).keys.find((k) => k.name === x.file).expiration, Math.floor(end / 1000));
      assert.equal((await give(m.a.id, 1000)).status, 201); await (await w.mf.getWorker()).scheduled({ cron: CRON.hourly }); assert.deepEqual((await see(m.a.id)).gifts, []); assert.equal((await see(m.a.id)).campaign.expires, end);
    }, o);
    const t = takedown(p, m.a.id); assert.equal(t.done, true); assert.deepEqual([status(p).pinned, p.sql('SELECT COUNT(*) AS n FROM pins')[0].results[0].n], [[], 0]);
  } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

test('verify: 배포 직후 앞 판이 섞이면 기다렸다가 판정한다. 계속 아니면 실패다. .dev가 아닌 곳의 http는 넘어가야 한다', async () => {
  const H = { 'content-security-policy': 'x', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' }, site = (old, http = 200) => async (u) => { const { pathname, protocol } = new URL(u); if (protocol === 'http:') return new Response('', { status: http, headers: { location: 'https://x.example/' } }); if (old()) return new Response('', { status: 401 }); return new Response('', { status: pathname.endsWith('zzzzzzzz') ? 404 : 200, headers: { ...H, 'cache-control': pathname.startsWith('/api') ? 'no-store' : 'max-age=86400' } }); };
  let n = 0; const soon = await verify('https://test.workers.dev', 'open', { get: site(() => n++ < 12), settle: 20 }); assert.ok(soon.ok, JSON.stringify(soon.checks.filter((c) => !c.ok)));
  assert.equal((await verify('https://test.workers.dev', 'open', { get: site(() => true), settle: 1 })).ok, false); assert.equal((await verify('https://a.example', 'open', { get: site(() => false) })).ok, false, 'http가 200이면 실패'); assert.equal((await verify('https://a.example', 'open', { get: site(() => false, 301) })).ok, true);
});

test('wrangler의 오류 글에서 계정과 DB의 번호를 가린다', () => {
  const hex = 'ab12'.repeat(8), uuid = [8, 4, 4, 4, 12].map((n) => 'c'.repeat(n)).join('-'), t = masked(`(/accounts/${hex}/d1/database/${uuid}/query) no such table: pins "accountTag": "${hex}"`); assert.ok(!t.includes(hex) && !t.includes(uuid)); assert.match(t, /no such table: pins/);
  assert.throws(() => wrangler(['d1', 'execute', 'fifteen', '--command', hex, '--config', uuid]), (e) => !e.message.includes(uuid) && !e.message.includes(hex));
});

test('이 PC의 경로가 든 파일을 찾는다. 하나라도 있으면 deploy.mjs up이 멈춘다', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fifteen-leaks-')), files = { 'a.bin': `\0\x01C:${'\\'}Users${'\\'}someone${'\\'}x.py`, 'b.js': '// /home/web_user', 'c.js': "'https://x/Users'", 'd.map': ['', 'home', 'me', 'x'].join('/') };
  try { for (const [f, s] of Object.entries(files)) writeFileSync(path.join(dir, f), s, 'latin1'); assert.deepEqual(leaks(dir, Object.keys(files).map((f) => [f])), ['a.bin', 'd.map']); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('password --go: 값을 표준 입력으로만 넘기고 저장소 밖 파일에만 적는다. 화면, 인자, 환경 변수, 로그, 오류에는 없다. verify가 그 파일을 읽는다(가짜 wrangler)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fifteen-password-')), out = path.join(dir, 'app', 'deploy'), file = path.join(out, 'preview-password.txt'), fake = path.join(dir, 'wrangler.mjs'), seen = path.join(dir, 'seen.json');
  const env = { ...process.env, FIFTEEN_ARTIFACTS: dir, WRANGLER_BIN: fake, SEEN: seen }, run = (...a) => { const r = spawnSync(process.execPath, ['app/server/deploy.mjs', ...a], { env, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
  delete env.PREVIEW_PASSWORD; mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'ids.json'), JSON.stringify({ d1: 'd', kv: 'k' }));
  // 받은 것을 적고, 표준 출력과 오류에 비밀번호를 일부러 흘린다
  writeFileSync(fake, "import { readFileSync, writeFileSync } from 'node:fs'; const value = readFileSync(0, 'utf8'); writeFileSync(process.env.SEEN, JSON.stringify({ args: process.argv.slice(2), env: process.env, value })); console.log(`got ${value}`); console.error(`got ${value}`); process.exit(process.env.FAIL ? 1 : 0);");
  try {
    const dry = run('password'); assert.deepEqual([dry.code, existsSync(seen), existsSync(file)], [0, false, false], '--go가 없으면 아무것도 만들지 않는다');
    const a = run('password', '--go'), x = JSON.parse(readFileSync(seen, 'utf8')), value = readFileSync(file, 'utf8').trim();
    assert.equal(a.code, 0, a.text); assert.ok(value.length >= 20 && /^[A-Za-z0-9]+$/.test(value)); assert.equal(x.value, value); assert.deepEqual(x.args.slice(0, 3), ['secret', 'put', 'PREVIEW_PASSWORD']);
    for (const [where, s] of [['화면', a.text], ['인자', x.args.join(' ')], ['환경 변수', JSON.stringify(x.env)]]) assert.ok(!s.includes(value), where);
    assert.deepEqual([x.env.WRANGLER_WRITE_LOGS, x.env.WRANGLER_LOG_SANITIZE, x.env.WRANGLER_SEND_METRICS], ['false', 'true', 'false']);
    const holders = readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && readFileSync(path.join(e.parentPath, e.name), 'utf8').includes(value)).map((e) => e.name); assert.deepEqual(holders, ['preview-password.txt']);
    env.FAIL = '1'; const bad = run('password', '--go'), tried = JSON.parse(readFileSync(seen, 'utf8')).value; assert.notEqual(bad.code, 0); assert.ok(tried !== value && !bad.text.includes(tried) && bad.text.includes('***')); assert.equal(readFileSync(file, 'utf8').trim(), value, '넣지 못했으면 앞의 비밀번호가 남는다'); assert.deepEqual(readdirSync(out).filter((f) => f.endsWith('.new')), []);
    delete env.FAIL; assert.equal(run('password', '--go').code, 0); const second = readFileSync(file, 'utf8').trim(); assert.notEqual(second, value, '부를 때마다 새로 만든다');
    const posts = [], s = createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; if (q.method === 'POST') posts.push(new URLSearchParams(b).get('password')); r.writeHead(401).end(); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
    try { const p = spawn(process.execPath, ['app/server/deploy.mjs', 'verify', `http://127.0.0.1:${s.address().port}`, 'locked'], { env }); let t = ''; p.stdout.on('data', (d) => { t += d; }); p.stderr.on('data', (d) => { t += d; }); await new Promise((ok) => p.on('close', ok)); assert.ok(posts.includes(second), 'verify가 파일의 값을 쓴다'); assert.ok(!t.includes(second)); } finally { s.close(); }
    for (const f of ['preview-password.txt', 'artifacts/app/deploy/preview-password.txt', 'preview-password.txt.new']) assert.notEqual(spawnSync('git', ['check-ignore', '-q', f]).status, 1, `.gitignore: ${f}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
