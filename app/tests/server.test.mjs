// 서버(worker.js)를 HTTP로 직접 두드린다: 돈 계산, 동시 후원, 한 번만 쓰는 값, 조작한 입력, 확인 전 보호소, 기한과 삭제, 남기지 않는 것.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { startWorker } from '../server/local.mjs';
import { comparer, shrink, small, split } from '../server/vectors.js';
import { IP, client, id, jpeg, seg, vector } from './wire.mjs';
import { LIMITS } from '../www/js/guard.js';
import { METHODS, ledger, matchLimit, matchOf, maxGift, netOf } from '../www/js/money.js';
import { CRON, MAX, NONCE_LIFE, REPORTS, bareJpeg, jpegSize } from '../www/js/rules.js';

const many = { limit: 1e6, period: 60 }, w = await startWorker({ limits: { WRITES: many, GIFTS: many } }); after(() => w.stop());
const { ask, post, draft, send, see, give } = client(w, { fresh: true });
const row = (key) => w.db.prepare('SELECT * FROM campaigns WHERE id = ?').bind(key).first();
/** 화면이 쓰는 장부 계산과 DB의 합계가 같고, 매칭이 한도를 넘지 않는다 */
async function sound(key) {
  const { campaign: c, gifts } = await see(key), l = ledger(c.need.cents, gifts, c.match.limit), r = await row(key);
  assert.equal(l.received, r.received); assert.equal(l.matched, r.matched); assert.ok(l.matched <= matchLimit(c.need.cents), '매칭 한도'); assert.equal(l.received, gifts.reduce((a, g) => a + g.net + g.match, 0));
  return { l, gifts };
}

test('만들고 열기: 글과 사진이 그대로 오고 열쇠는 나가지 않는다', async () => {
  const p = [jpeg(1080, 810, 900), jpeg(600, 1080, 700)], r = await send({ captions: ['a', 'b', 'c'] }, { photos: p }); assert.equal(r.status, 201); assert.deepEqual(r.x.reasons, []);
  assert.ok(Math.abs(r.x.expires - Date.now() - 14 * 86_400_000) < 5000);
  const { campaign: c } = await see(r.c.id); assert.deepEqual([c.name, c.captions, c.need, c.match.limit, c.open], ['Oyen', ['a', 'b', 'c'], { label: 'Vaccination', cents: 5000 }, 2500, true]);
  assert.deepEqual(c.photos.map((x) => [x.size, x.width, x.height]), [[900, 1080, 810], [700, 600, 1080]]);
  const f = await ask(`photos/${c.file}`); assert.deepEqual([...f.b], [...p[0], ...p[1]]); assert.equal(f.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.doesNotMatch(JSON.stringify(await see(r.c.id)), new RegExp(`${r.c.owner}|owner|vector|stats|device`));
});

test('서버의 매칭 계산은 money.js의 matchOf와 같다(캠페인 30개에 무작위 후원)', async () => {
  const methods = ['ewallet', 'qr', 'fpx']; let n = 0;
  await Promise.all(Array.from({ length: 30 }, async (_, k) => {
    const goal = 5000 + k * 3777, { c } = await send({ need: { label: 'x', cents: goal } });
    for (let i = 0; i < 10; i++) {
      const before = await see(c.id), l = ledger(goal, before.gifts, before.campaign.match.limit), cents = 1000 + Math.floor(Math.random() * goal / 5), method = methods[i % 3], r = await give(c.id, cents, method, before.nonce);
      if (l.done) { assert.equal(r.x.error, 'done'); break; }
      if (cents > maxGift(l.left, method)) { assert.deepEqual([r.status, r.x.error, r.x.max], [409, 'too-much', maxGift(l.left, method)]); continue; }
      assert.equal(r.x.gift.match, matchOf(l, cents, method)); n++;
    }
    await sound(c.id);
  }));
  assert.ok(n > 80, `${n}번`);
});

test('동시 후원 50건, 남은 매칭 RM15: 모두 받고 매칭은 한도에서 딱 멈춘다', async () => {
  const { c } = await send({ need: { label: 'x', cents: 200_000 } }); await w.db.prepare('UPDATE campaigns SET match_limit = 1500 WHERE id = ?').bind(c.id).run(); // 한도가 요청의 절반이면 거의 함께 차므로, 한도만 먼저 닿게 낮춘다
  const nonces = await Promise.all(Array.from({ length: 50 }, async () => (await see(c.id)).nonce)), all = await Promise.all(nonces.map((n, i) => give(c.id, 1000, ['ewallet', 'qr', 'fpx'][i % 3], n)));
  assert.ok(all.every((r) => r.status === 201)); const { l, gifts } = await sound(c.id); assert.equal(gifts.length, 50); assert.equal(l.matched, 1500); assert.equal(l.matchLeft, 0);
});

test('동시 후원 50건, 한도가 요청의 절반인 그대로 남은 매칭 RM15에서', async () => {
  const { c } = await send({ need: { label: 'x', cents: 200_000 } }); await give(c.id, 98_500); assert.equal((await sound(c.id)).l.matchLeft, 1500);
  const nonces = await Promise.all(Array.from({ length: 50 }, async () => (await see(c.id)).nonce)), all = await Promise.all(nonces.map((n) => give(c.id, 1000, 'fpx', n)));
  const { l, gifts } = await sound(c.id); assert.ok(l.done && l.matched <= 100_000 && l.matched > 98_500); assert.equal(all.filter((r) => r.status === 201).length, gifts.length - 1); assert.ok(all.every((r) => r.status === 201 || r.x.error === 'done'));
});

test('동시 후원 50건, 남은 금액 RM30 근처: 다 차면 더 받지 않는다', async () => {
  const { c } = await send({ need: { label: 'x', cents: 20_000 } }); await give(c.id, 7000); // 6895 + 7000 → 6105 남음, 매칭 3000 남음
  const nonces = await Promise.all(Array.from({ length: 50 }, async () => (await see(c.id)).nonce)), all = await Promise.all(nonces.map((n) => give(c.id, 1000, 'qr', n)));
  const { l, gifts } = await sound(c.id); assert.ok(l.done); assert.equal(all.filter((r) => r.status === 201).length, gifts.length - 1); assert.ok(all.every((r) => r.status === 201 || r.x.error === 'done')); assert.ok(l.received - 20_000 < 985, '넘친 것은 마지막 한 건뿐');
});

test('초과 후원: 남은 금액을 수수료 빼고 딱 채우는 금액까지만 받고, 넘으면 적지 않고 한도를 알려 준다', async () => {
  for (const [method, max] of [['ewallet', 4365], ['qr', 4365], ['fpx', 4425]]) {
    const { c } = await send({ need: { label: 'Food for a month', cents: 4300 } }), before = await row(c.id);
    for (const cents of [1_000_000, max + 1]) { const r = await give(c.id, cents, method); assert.deepEqual([r.status, r.x], [409, { error: 'too-much', left: 4300, method, max }], `${method} ${cents}`); }
    assert.deepEqual(await row(c.id), before); assert.equal((await see(c.id)).gifts.length, 0);
    const r = await give(c.id, max, method); assert.deepEqual([r.status, r.x.gift.net, r.x.gift.match], [201, 4300, 0]); assert.equal((await sound(c.id)).l.received, 4300); assert.equal((await give(c.id, 1000, method)).x.error, 'done');
  }
  // 남은 금액이 작으면 RM10까지는 받고, 넘친 만큼 장부에 그대로 보인다
  const { c } = await send({ need: { label: 'x', cents: 4300 } }); await w.db.prepare('UPDATE campaigns SET match_limit = 0 WHERE id = ?').bind(c.id).run(); await give(c.id, 4000, 'fpx'); // 3875 → 425 남음
  assert.deepEqual((await give(c.id, 1001, 'qr')).x, { error: 'too-much', left: 425, method: 'qr', max: 1000 }); assert.equal((await give(c.id, 1000, 'qr')).status, 201); assert.equal((await row(c.id)).received, 3875 + 985);
});

test('동시 초과 후원: 두 사람이 함께 내도 한도는 그때의 남은 금액으로 정해진다(40번)', async () => {
  let refused = 0;
  await Promise.all(Array.from({ length: 40 }, async (_, k) => {
    const goal = 10_000, method = Object.keys(METHODS)[k % 3], { c } = await send({ need: { label: 'x', cents: goal } }); if (k % 2) await w.db.prepare('UPDATE campaigns SET match_limit = 0 WHERE id = ?').bind(c.id).run();
    const nonces = await Promise.all([see(c.id), see(c.id)]), pair = await Promise.all(nonces.map((n) => give(c.id, 7000, method, n.nonce))), ok = pair.filter((r) => r.status === 201), no = pair.filter((r) => r.status !== 201);
    assert.equal(ok.length, 1); const left = goal - ok[0].x.gift.net - ok[0].x.gift.match; assert.equal(no.length, 1);
    if (left > 0) { refused++; assert.deepEqual(no[0].x, { error: 'too-much', left, method, max: maxGift(left, method) }); } else assert.equal(no[0].x.error, 'done');
    assert.equal((await see(c.id)).gifts.length, 1); assert.ok((await row(c.id)).received <= goal);
    if (left > 0) { assert.equal((await give(c.id, maxGift(left, method), method)).status, 201); assert.equal((await row(c.id)).received, Math.max(goal, goal - left + netOf(maxGift(left, method), method))); }
  }));
  assert.ok(refused >= 20, `${refused}번`);
});

test('같은 nonce로 동시에 20번: 한 건만 남고 나머지는 그 후원을 돌려받는다', async () => {
  const { c } = await send(), { nonce } = await see(c.id), all = await Promise.all(Array.from({ length: 20 }, () => give(c.id, 1000, 'qr', nonce)));
  assert.equal(all.filter((r) => r.status === 201).length, 1); const one = all.find((r) => r.status === 201).x.gift; assert.ok(all.filter((r) => r.status === 409).every((r) => r.x.error === 'used' && r.x.gift.id === one.id)); assert.equal((await sound(c.id)).gifts.length, 1);
});

test('조작한 후원: 금액, 방법, 보낸 매칭과 수수료, 남의 nonce, 지난 nonce', async () => {
  const { c } = await send(), other = (await send()).c, fresh = async () => (await see(c.id)).nonce;
  for (const cents of [999, 0, -5000, 1000.5, 1_000_001, '5000', null, 1e308]) assert.equal((await give(c.id, cents)).x.error, 'amount', String(cents));
  for (const method of ['cash', '__proto__', 'toString', null]) assert.equal((await give(c.id, 1000, method)).x.error, 'method', String(method));
  const r = await post(`campaigns/${c.id}/gifts`, { cents: 1000, method: 'ewallet', nonce: await fresh(), fee: 0, net: 9e9, match: 9e9, id: 'x', at: 1 }); assert.deepEqual([r.x.gift.fee, r.x.gift.net, r.x.gift.match], [15, 985, 1000]);
  assert.equal((await give(c.id, 1000, 'qr', (await see(other.id)).nonce)).x.error, 'nonce', '다른 캠페인의 값'); assert.equal((await give(c.id, 1000, 'qr', (await ask('nonce', { method: 'POST' })).x.nonce)).x.error, 'nonce', '다른 용도의 값');
  const [until, rand, mac] = (await fresh()).split('.'); for (const n of [`${until}.${rand}.x`, `${(parseInt(until, 36) + 1).toString(36)}.${rand}.${mac}`, '', 7, 'a'.repeat(500), '..']) assert.equal((await give(c.id, 1000, 'qr', n)).x.error, 'nonce');
  assert.equal((await ask(`campaigns/${c.id}/gifts`, { method: 'POST', body: '{' })).x.error, 'json'); assert.equal((await give('zzzzzzzz', 1000, 'qr', await fresh())).x.error, 'nonce');
  assert.equal((await sound(c.id)).gifts.length, 1); assert.ok(NONCE_LIFE > 0);
});

test('조작한 만들기: 사진 크기와 형식, 글, 금액, 임베딩, 틀', async () => {
  const bad = async (want, ...a) => assert.equal((await send(...a)).x.error, want, `${want} ${JSON.stringify(a).slice(0, 80)}`);
  await bad('photo-size', {}, { photos: [jpeg(1081, 800)] }); await bad('photo-size', {}, { photos: [jpeg(1080, 800, MAX.photo + 1)] }); await bad('too-big', {}, { photos: Array.from({ length: 9 }, () => jpeg(1080, 800, 300_000)) });
  await bad('photo-type', {}, { photos: [Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">${' '.repeat(200)}</svg>`)] }); await bad('photo-type', {}, { photos: [new Uint8Array(500)] }); await bad('photo-type', {}, { photos: [Buffer.from(`\x89PNG\r\n\x1a\n${'x'.repeat(300)}`, 'latin1')] });
  await bad('photo-type', {}, { photos: [jpeg(800, 600, 500, seg(0xe1, [...Buffer.from('Exif\0\0GPS')]))] }); await bad('photo-type', {}, { photos: [jpeg().subarray(0, 300)] });
  await bad('photos', {}, { photos: [] }); await bad('photos', {}, { photos: Array.from({ length: 9 }, () => jpeg()) }); await bad('photo-type', {}, { shape: { size: 499 } }); await bad('format', {}, { shape: { size: -1 } }); await bad('format', {}, { shape: { size: 1e9 } }); await bad('format', {}, { shape: { focus: { x: 5, y: 0 } } }); await bad('format', {}, { shape: { mode: 'spin' } });
  await bad('name', { name: '' }); await bad('name', { name: 'x'.repeat(25) }); await bad('name', { name: 'a\u202Egnp' }); await bad('name', { name: 'a\nb' }); await bad('name', { name: { toString: 1 } }); await bad('caption', { captions: ['x'.repeat(31)] }); await bad('caption', { captions: ['a', 'b', 'c', 'd'] }); await bad('label', { need: { label: '', cents: 5000 } });
  for (const cents of [999, 1_000_001, 1000.5, '5000']) await bad('amount', { need: { label: 'x', cents } });
  await bad('vector', {}, { vectors: [new Float32Array(1280)] }); await bad('vector', {}, { vectors: [new Float32Array(1280).fill(NaN)] }); await bad('format', {}, { vectors: [new Float32Array(7)] }); await bad('format', {}, { vectors: [vector(1), vector(2)] });
  await bad('id', { id: 'kopi' }); await bad('id', { id: "a' OR 1=1" }); await bad('owner', { owner: 'short' }); await bad('nonce', { nonce: 'made.up.value' }); await bad('shelter', { shelter: 'nope' });
  assert.equal((await ask('campaigns', { method: 'POST', body: Buffer.alloc(3_000_000) })).status, 413); assert.equal((await ask('campaigns', { method: 'POST', body: Buffer.from([255, 255, 255, 255, 0, 0, 0, 0]) })).x.error, 'format');
  for (const [m, p, s] of [['PUT', 'campaigns', 405], ['GET', 'nothing', 404], ['GET', 'photos/../../x', 404], ['GET', 'photos/nonexistent-file', 404], ['GET', "campaigns/a'b", 404]]) assert.equal((await ask(p, { method: m, body: m === 'PUT' ? 'x' : undefined })).status, s, `${m} ${p}`);
  const name = '<img src=x onerror=1>'; const r = await send({ name }); assert.equal(r.status, 201); assert.equal((await see(r.c.id)).campaign.name, name, '글자 그대로 두고 화면이 글자로만 그린다');
});

test('만들기를 다시 보내기: 두 번 만들어지지 않고, 남의 것은 바꾸지 못하고, 후원이 있으면 바꾸지 못한다', async () => {
  const a = await send(), again = await ask('campaigns', { method: 'POST', body: a.body }); assert.equal(again.status, 409); assert.deepEqual([again.x.error, again.x.at, again.x.reasons], ['used', a.x.at, []]);
  assert.equal((await send({ id: a.c.id })).x.error, 'taken'); assert.equal((await see(a.c.id)).campaign.name, 'Oyen');
  const file = (await see(a.c.id)).campaign.file, b = await send({ id: a.c.id, owner: a.c.owner, name: 'Oyen 2' }); assert.equal(b.status, 201); assert.equal((await see(a.c.id)).campaign.name, 'Oyen 2'); assert.equal((await w.db.prepare('SELECT COUNT(*) n FROM registers WHERE campaign = ?').bind(a.c.id).first('n')), 1);
  assert.equal(await w.kv.get(file), null, '바뀐 사진은 남지 않는다');
  await give(a.c.id, 1000); assert.equal((await send({ id: a.c.id, owner: a.c.owner, name: 'Oyen 3' })).x.error, 'taken'); assert.equal((await see(a.c.id)).campaign.name, 'Oyen 2');
});

test('서버에서 도는 guard: 닮은 사진, 빠른 입력, 같은 기기의 잦은 등록, 예시 사진의 사본', async () => {
  const v = vector(777), a = await send({}, { vectors: [v] }); assert.deepEqual(a.x.reasons, []);
  assert.match((await send({}, { vectors: [v] })).x.reasons.join(), /1 of 1 photo looks like photos on an earlier page/); assert.match((await send({}, { photos: [jpeg(), jpeg()], vectors: [v, vector(778)] })).x.reasons.join(), /1 of 2 photos look like/);
  assert.match((await send({ stats: { name: { chars: 40, ms: 300, pasted: false } } })).x.reasons.join(), /filled in within 0\.3 seconds/);
  const kopi = new Float32Array(Uint8Array.from(Buffer.from(JSON.parse(readFileSync('app/www/samples/kopi-embeddings.json', 'utf8'))[0], 'base64')).buffer); assert.match((await send({}, { vectors: [kopi] })).x.reasons.join(), /looks like photos/);
  const device = id(16); let last; for (let i = 0; i < 21; i++) last = await send({ device }); assert.match(last.x.reasons.join(), /made 21 pages within an hour/); assert.deepEqual((await send()).x.reasons, [], '다른 기기는 걸리지 않는다');
});

test('확인 전 보호소: 목록에 없고 후원이 열리지 않는다. 사람이 확인하면 열린다', async () => {
  const s = (await post('shelters', { name: 'New Shelter', status: 'verified' })).x; assert.equal(s.status, 'unverified'); assert.equal((await send({ shelter: s.id })).x.error, 'shelter', '열쇠 없이는 그 보호소로 못 만든다');
  const { c } = await send({ shelter: s.id, shelterKey: s.key }), listed = async () => (await ask('campaigns')).x.campaigns.some((x) => x.id === c.id);
  assert.equal((await see(c.id)).campaign.open, false); assert.equal(await listed(), false); assert.equal((await give(c.id, 1000)).x.error, 'unverified');
  await w.db.prepare("UPDATE shelters SET status = 'verified' WHERE id = ?").bind(s.id).run(); assert.equal((await see(c.id)).campaign.open, true); assert.equal(await listed(), true); assert.equal((await give(c.id, 1000)).status, 201);
  assert.ok((await ask('campaigns')).x.campaigns.every((x) => x.shelter.id !== 'demo'), '데모로 만든 것은 목록에 없다'); assert.equal((await send({ shelter: s.id, shelterKey: s.key })).x.expires, null, '확인된 보호소는 기한이 없다');
});

test('지우기: 열쇠를 가진 사람만. 사진, 장부, 등록 기록이 함께 없어진다', async () => {
  const { c } = await send(), { file } = (await see(c.id)).campaign; await give(c.id, 1000);
  assert.equal((await ask(`campaigns/${c.id}`, { method: 'DELETE' })).status, 404); assert.equal((await ask(`campaigns/${c.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${id(32)}` } })).status, 404); assert.ok(await row(c.id));
  assert.equal((await ask(`campaigns/${c.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${c.owner}` } })).x.deleted, true);
  assert.equal((await ask(`campaigns/${c.id}`)).status, 404); assert.equal((await ask(`photos/${file}`)).status, 404); for (const [t, k] of [['gifts', 'campaign'], ['registers', 'campaign'], ['campaigns', 'id']]) assert.equal(await w.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${k} = ?`).bind(c.id).first('n'), 0, t);
});

test('기한: 14일이 지나면 바로 닫히고, 매일 도는 청소가 지운다. 하루 지난 기기 표시도 지운다', async () => {
  const { c } = await send(), keep = (await send()).c; await give(c.id, 1000); const { nonce } = await see(c.id);
  await w.db.prepare('UPDATE campaigns SET expires = ? WHERE id = ?').bind(Date.now() - 1, c.id).run(); assert.equal((await ask(`campaigns/${c.id}`)).status, 404); assert.equal((await give(c.id, 1000, 'qr', nonce)).x.error, 'gone');
  await w.db.prepare('UPDATE registers SET created = created - 90000000 WHERE campaign = ?').bind(keep.id).run();
  await (await w.mf.getWorker()).scheduled({ cron: CRON.daily }); assert.equal(await row(c.id), null); assert.ok(await row(keep.id));
  assert.deepEqual(await w.db.prepare('SELECT device, shelter FROM registers WHERE campaign = ?').bind(keep.id).first(), { device: '', shelter: 'demo' });
});

test('고정한 페이지(pins): 매시간 모의 후원만 0으로 되돌리고 다시 받는다. 청소는 하루 한 번 예약에서만 한다. 다른 페이지와 실제 보호소의 장부는 그대로다. 기한이 지나면 똑같이 지운다', async () => {
  const cron = async (when = CRON.hourly) => (await w.mf.getWorker()).scheduled({ cron: when }), pin = (c) => w.db.prepare('INSERT INTO pins (campaign) VALUES (?)').bind(c.id).run(), pinned = (c) => w.db.prepare('SELECT COUNT(*) n FROM pins WHERE campaign = ?').bind(c.id).first('n');
  const a = (await send()).c, other = (await send()).c, r = await real(), ledger_ = (await r.page()).c; for (const c of [a, other, ledger_]) { await give(c.id, 1000); await give(c.id, 1000); } await pin(a); await pin(ledger_); // 실제 보호소의 것은 명령이 받지 않지만, 표에 들어 있어도 장부를 지키는지 본다
  assert.deepEqual([(await see(a.id)).campaign.pinned, (await see(other.id)).campaign.pinned], [true, false]); const { nonce } = await see(a.id); assert.equal((await give(a.id, 1000, 'qr', nonce)).status, 201);
  await cron(); assert.deepEqual([(await see(a.id)).gifts, (await row(a.id)).received, (await row(a.id)).matched], [[], 0, 0]); await sound(a.id); for (const c of [other, ledger_]) assert.equal((await sound(c.id)).gifts.length, 2, '그대로'); assert.ok((await see(a.id)).campaign.pinned);
  assert.equal((await give(a.id, 1000, 'qr', nonce)).x.error, 'used', '되돌리기 전에 쓴 값은 다시 못 쓴다'); for (let i = 0; i < 9 && (await give(a.id, 1000)).status === 201; i++); assert.equal((await give(a.id, 1000)).x.error, 'done'); await cron(); assert.equal((await give(a.id, 1000)).status, 201, '다 찬 뒤에도 다음 시간에 다시 된다');
  await cron(CRON.daily); assert.equal((await sound(a.id)).gifts.length, 1, '하루 한 번의 청소는 되돌리지 않는다');
  const b = (await send()).c; await pin(b); assert.equal((await send({ id: b.id, owner: b.owner })).status, 201); assert.equal(await pinned(b), 0, '고쳐 다시 만든 것은 14일짜리다'); await pin(b); assert.equal((await del(b)).status, 200); assert.equal(await pinned(b), 0);
  await w.db.prepare('UPDATE campaigns SET expires = ? WHERE id = ?').bind(Date.now() - 1, a.id).run(); assert.equal((await ask(`campaigns/${a.id}`)).status, 404); await w.db.prepare('INSERT INTO nonces (nonce, at) VALUES (?, 1)').bind('old').run(); const used = () => w.db.prepare("SELECT COUNT(*) n FROM nonces WHERE nonce = 'old'").first('n');
  await cron(); assert.ok(await row(a.id), '매시간 예약은 기한 지난 것을 지우지 않는다'); assert.equal(await used(), 1); await cron(CRON.daily); assert.equal(await used(), 0); assert.equal(await row(a.id), null); for (const t of ['gifts', 'registers', 'pins']) assert.equal(await count(t, a.id), 0, t);
});

test('저장한 임베딩: 벡터마다 1,284바이트(int8)로 두고, 줄이기 전의 float32 줄도 읽어 견준다. 모르는 길이는 멈추지 않고 건너뛴다', async () => {
  const kept = (c) => w.db.prepare('SELECT vectors FROM registers WHERE campaign = ?').bind(c.id).first('vectors'), v = [vector(901), vector(902)], a = await send({}, { photos: [jpeg(), jpeg()], vectors: v }), bytes = Buffer.from(await kept(a.c), 'base64');
  assert.equal(bytes.length, 2 * 1284); assert.deepEqual(new Uint8Array(bytes), shrink(v)); assert.equal((await send({}, { vectors: [v[1]] })).x.similar, true);
  const old = async (seed, change) => { const x = vector(seed), { c } = await send({}, { vectors: [x] }); await w.db.prepare('UPDATE registers SET vectors = ? WHERE campaign = ?').bind(change(Buffer.from(x.buffer)).toString('base64'), c.id).run(); return (await send({}, { vectors: [x] })).x; };
  assert.equal((await old(903, (b) => b)).similar, true, '옛 줄'); assert.equal((await old(904, (b) => b.subarray(0, 100))).similar, false, '모르는 길이');
  assert.equal(Buffer.from(await w.db.prepare("SELECT vectors FROM registers WHERE campaign = 'kopi'").first('vectors'), 'base64').length % 1284, 0);
});

test('int8과 WebAssembly로 견주기: 내적의 차이가 0.003 이하이고, 판정이 JS로 int8을 푼 것과 같다. 옛 float32 바이트, 0만 있는 벡터, 옮긴 자리도 된다', () => {
  const dot = (a, b) => { let s = 0; for (let i = 0; i < 1280; i++) s += a[i] * b[i]; return s; }, open = (u) => Array.from({ length: u.length / 1284 }, (_, i) => { const b = u.slice(i * 1284, (i + 1) * 1284), k = new Float32Array(b.buffer, 0, 1)[0]; return Float32Array.from(new Int8Array(b.buffer, 4), (x) => x * k); });
  const real = JSON.parse(readFileSync('app/www/samples/kopi-embeddings.json', 'utf8')).flatMap((s) => split(new Uint8Array(Buffer.from(s, 'base64')))), near = real.flatMap((r, i) => Array.from({ length: 40 }, (_, k) => { const o = vector(3000 + i * 40 + k), t = 0.5 + k / 100, v = r.map((x, j) => x + t * o[j]), n = Math.sqrt(dot(v, v)); return v.map((x) => x / n); })), all = [...real, ...near], u = shrink(all), back = open(u);
  const module = new WebAssembly.Module(readFileSync('app/server/similar.wasm')), c = comparer(module, LIMITS.samePhoto), bytes = (i) => u.subarray(i * 1284, (i + 1) * 1284); let yes = 0, close = 0;
  for (const p of real) all.forEach((q, i) => {
    const d = dot(p, back[i]); assert.ok(Math.abs(dot(p, q) - d) <= 0.003); if (Math.abs(d - LIMITS.samePhoto) < 0.01) close++;
    if (Math.abs(d - LIMITS.samePhoto) > 1e-6) { const hit = c.like([p], [bytes(i)]); assert.equal(hit, d >= LIMITS.samePhoto ? 1 : 0, `${d}`); yes += hit; }
  });
  assert.ok(yes > 20 && yes < real.length * all.length - 20 && close > 5, `두 판정이 모두, 문턱 가까이에서도 나와야 뜻이 있다: ${yes}, ${close}`);
  for (const at of [1278 / 1284, 0]) for (const [cos, want] of [[LIMITS.samePhoto + 1e-4, 1], [LIMITS.samePhoto - 1e-4, 0]]) { const a = new Float32Array(1280), b = new Float32Array(1280); a[at ? 1278 : 0] = 1; b[at ? 1278 : 0] = 127; b[at ? 1279 : 1] = 127; const w2 = shrink([b]); new DataView(w2.buffer).setFloat32(0, cos / 127, true); assert.equal(c.like([a], [w2]), want, '첫 칸과 끝 칸도 읽는다'); }
  const most = real.slice(0, 1).concat(Array.from({ length: 7 }, (_, i) => vector(5000 + i))); assert.equal(c.like(most, [shrink(most)]), 8); assert.equal(c.like(most.toReversed(), [shrink(Array.from({ length: 12 }, (_, i) => vector(6000 + i))), bytes(0)]), 1); assert.equal(c.like([], [bytes(0)]), 0); assert.equal(c.like(most, []), 0); assert.throws(() => c.like([...most, most[0]], []));
  assert.equal(c.unit(most), true); assert.equal(c.unit([]), true); for (const v of [new Float32Array(1280), new Float32Array(1280).fill(NaN), most[0].map((x) => x * 1.01)]) assert.equal(c.unit([most[1], v]), false);
  assert.deepEqual(small(new Uint8Array(new Float32Array(all[0]).buffer)), shrink([all[0]])); assert.equal(small(u), u); assert.equal(small(new Uint8Array(100)), null); assert.equal(small(new Uint8Array(0)).length, 0); assert.equal(c.like([all[0]], [shrink([new Float32Array(1280)])]), 0);
  const moved = new Uint8Array(u.length + 1); moved.set(u, 1); assert.equal(c.like([all[0]], [small(moved.subarray(1))]), 1);
});

test('예시 사진만 올리면(임베딩 없음) 닮은 사진은 0이고, 입력 시간의 확인은 그대로 한다', async () => {
  const stats = { name: { chars: 40, ms: 9123, pasted: false } }, v = vector(777); await send({ stats }, { vectors: [v] }); const r = await send({ stats }, { vectors: [] }); assert.equal(r.x.similar, false); assert.match(r.x.reasons.join(), /exactly the same timing/); assert.equal((await send({}, { vectors: [v] })).x.similar, true);
});

test('공개 응답: 속도, 간격, 기기, 건수에 관한 사유는 어디에도 없다. 닮은 사진이 있는지만 나간다', async () => {
  const s = (await post('shelters', { name: 'Fast Shelter' })).x, quick = { name: { chars: 40, ms: 300, pasted: false } }, device = id(16); await w.db.prepare("UPDATE shelters SET status = 'verified' WHERE id = ?").bind(s.id).run();
  const made = []; for (let i = 0; i < 22; i++) made.push(await send({ shelter: s.id, shelterKey: s.key, device, stats: quick })); const last = made.at(-1), told = last.x.reasons.join(); // 같은 기기, 같은 간격, 같은 입력 시간, 잦은 등록, 순식간에 채움
  for (const re of [/22 pages within an hour/, /filled in within 0\.3 seconds/, /exactly the same timing/]) assert.match(told, re, '만든 사람은 받는다'); assert.equal(last.x.similar, false);
  const seen = await see(last.c.id), listed = (await ask('campaigns')).x; assert.equal(seen.campaign.similar, false); assert.ok(listed.campaigns.some((c) => c.shelter.id === s.id));
  const keys = new Set(['id', 'at', 'expires', 'shelter', 'open', 'paused', 'pinned', 'name', 'captions', 'need', 'match', 'photos', 'file', 'similar']); for (const c of [seen.campaign, ...listed.campaigns]) assert.deepEqual(Object.keys(c).filter((k) => !keys.has(k)), []);
  for (const x of [seen, listed]) assert.doesNotMatch(JSON.stringify(x), /reason|check|within|second|quick|timing|interval|device|browser|program|duplicate/i); assert.doesNotMatch(JSON.stringify(seen), /typed|stats|like/);
  const v = vector(4242), a = await send({}, { vectors: [v] }), b = await send({ stats: quick }, { vectors: [v] }); assert.equal(a.x.similar, false); assert.equal(b.x.similar, true); assert.equal((await see(a.c.id)).campaign.similar, false); assert.equal((await see(b.c.id)).campaign.similar, true); assert.doesNotMatch(JSON.stringify(await see(b.c.id)), /filled|0\.3|1 of 1/);
  const again = await ask('campaigns', { method: 'POST', body: b.body }); assert.deepEqual([again.x.error, again.x.reasons, again.x.similar], ['used', b.x.reasons, true], '응답을 잃은 만든 사람은 다시 받는다');
});

/** 확인된 실제 보호소와 그 보호소의 캠페인을 만드는 함수 */
async function real(status = 'verified') { const s = (await post('shelters', { name: 'Real Shelter' })).x, set = (v) => w.db.prepare('UPDATE shelters SET status = ? WHERE id = ?').bind(v, s.id).run(); await set(status); return { s, set, page: (more = {}) => send({ shelter: s.id, shelterKey: s.key, ...more }) }; }
const del = (c, owner = c.owner) => ask(`campaigns/${c.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${owner}` } });
const count = (t, key) => w.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${t === 'campaigns' ? 'id' : 'campaign'} = ?`).bind(key).first('n');

test('실제 보호소의 장부: 후원이 있으면 지우기를 거절하고, 없으면 지워진다. demo는 후원이 있어도 지워진다', async () => {
  const r = await real(), kept = (await r.page()).c, empty = (await r.page()).c; await give(kept.id, 1000); const { file } = (await see(kept.id)).campaign;
  const no = await del(kept); assert.deepEqual([no.status, no.x.error], [409, 'has-gifts']); assert.equal((await sound(kept.id)).gifts.length, 1); assert.equal((await ask(`photos/${file}`)).status, 200); assert.equal(await count('registers', kept.id), 1);
  const wrong = await del(kept, id(32)); assert.deepEqual([wrong.status, wrong.x.error], [404, 'gone'], '열쇠가 틀리면 후원이 있는지도 알려 주지 않는다');
  assert.equal((await del(empty)).x.deleted, true); assert.equal((await del(empty)).x.error, 'gone'); assert.equal((await ask(`campaigns/${empty.id}`)).status, 404);
  assert.equal((await r.page({ id: kept.id, owner: kept.owner, name: 'Swap' })).x.error, 'taken', '다시 만들기로도 바꿔치지 못한다'); await r.set('unverified'); assert.equal((await del(kept)).x.error, 'has-gifts', '확인이 취소되어도 남는다');
  const { c } = await send(); await give(c.id, 1000); assert.equal((await del(c)).x.deleted, true); assert.equal(await count('gifts', c.id), 0);
});

test('실제 보호소: 후원과 지우기가 동시에 와도 후원이 있는 장부는 사라지지 않는다(80번)', async () => {
  const r = await real(), seen = { kept: 0, deleted: 0 };
  await Promise.all(Array.from({ length: 80 }, async (_, k) => {
    const { c } = await r.page(), nonces = await Promise.all(Array.from({ length: 3 }, async () => (await see(c.id)).nonce));
    const late = (ms) => new Promise((ok) => setTimeout(ok, Math.max(0, ms))), [gone, ...all] = await Promise.all([late((k - 40) * 4).then(() => del(c)), ...nonces.map((n) => late((40 - k) * 4).then(() => give(c.id, 1000, 'qr', n)))]), paid = all.filter((x) => x.status === 201).length;
    if (gone.status === 200) { seen.deleted++; assert.equal(paid, 0, '지워졌다면 받은 후원이 없다'); assert.ok(all.every((x) => x.x.error === 'gone')); for (const t of ['campaigns', 'gifts', 'registers']) assert.equal(await count(t, c.id), 0, t); }
    else { seen.kept++; assert.equal(gone.x.error, 'has-gifts'); assert.equal(paid, 3); assert.equal((await sound(c.id)).gifts.length, 3); }
  }));
  assert.ok(seen.kept && seen.deleted, `후원을 160ms 늦추는 것부터 지우기를 156ms 늦추는 것까지 두 순서가 모두 나와야 뜻이 있다: ${JSON.stringify(seen)}`);
});

test('실제 보호소의 기한: 확인 전에 만든 페이지도 첫 후원부터 기한이 없고 청소가 장부를 지우지 않는다. 후원이 없으면 사진까지 지운다', async () => {
  const r = await real('unverified'), a = (await r.page()).c, b = (await r.page()).c; assert.ok((await see(a.id)).campaign.expires); await r.set('verified'); await give(a.id, 1000); assert.equal((await see(a.id)).campaign.expires, null);
  const file = async (c) => (await row(c.id)).photos, [fa, fb] = [await file(a), await file(b)], late = Date.now() - 1; await w.db.prepare('UPDATE campaigns SET expires = ? WHERE id IN (?, ?) AND expires IS NOT NULL').bind(late, a.id, b.id).run(); await post(`campaigns/${a.id}/reports`, { reason: 'photos' });
  assert.equal((await w.kv.list()).keys.find((k) => k.name === fa).expiration, undefined, 'KV가 스스로 지우지 않는다'); await (await w.mf.getWorker()).scheduled({ cron: CRON.daily });
  assert.equal((await sound(a.id)).gifts.length, 1); assert.equal((await ask(`photos/${fa}`)).status, 200); assert.equal(await count('campaigns', b.id), 0); assert.equal(await w.kv.get(fb), null);
  const demo = (await send()).c; await give(demo.id, 1000); assert.ok((await see(demo.id)).campaign.expires, 'demo는 후원이 와도 14일');
});

test('신고: 정한 이유만 받고, 번호와 이유와 시각만 적고, 몇 건이 와도 페이지는 그대로. 지우거나 기한이 지나면 함께 없어진다', async () => {
  const { c } = await send(), path = `campaigns/${c.id}/reports`, before = await see(c.id); assert.equal(Object.keys(REPORTS).length, 5);
  for (const reason of Object.keys(REPORTS)) assert.deepEqual([(await post(path, { reason, text: 'extra', name: 'x' })).status], [201]);
  for (const reason of ['spam', '', null, 7, 'toString', '__proto__', ['photos'], 'x'.repeat(300)]) assert.equal((await post(path, { reason })).x.error, 'reason', String(reason)); assert.equal((await ask(path, { method: 'POST', body: '{' })).x.error, 'json');
  const rows = (await w.db.prepare('SELECT * FROM reports WHERE campaign = ?').bind(c.id).all()).results; assert.equal(rows.length, 5); for (const r of rows) { assert.deepEqual(Object.keys(r).sort(), ['at', 'campaign', 'reason']); assert.ok(Math.abs(r.at - Date.now()) < 5000); }
  for (let i = 0; i < 30; i++) await post(path, { reason: 'cruel' }); const after = await see(c.id); assert.deepEqual(after.campaign, before.campaign); assert.doesNotMatch(JSON.stringify(after), /report|cruel/);
  assert.equal((await send({ id: c.id, owner: c.owner })).status, 201); assert.equal(await count('reports', c.id), 4 + 20, '고쳐 만들기로 신고를 지우지 못한다'); assert.equal((await give(c.id, 1000)).status, 201); assert.equal((await post('campaigns/zzzzzzzz/reports', { reason: 'photos' })).x.error, 'gone'); assert.equal((await ask(path)).status, 405, '신고 목록은 밖에서 볼 수 없다');
  assert.equal((await del(c)).status, 200); assert.equal(await count('reports', c.id), 0);
  const d = (await send()).c; await post(`campaigns/${d.id}/reports`, { reason: 'photos' }); await w.db.prepare('UPDATE campaigns SET expires = 1 WHERE id = ?').bind(d.id).run(); assert.equal((await post(`campaigns/${d.id}/reports`, { reason: 'photos' })).x.error, 'gone'); await (await w.mf.getWorker()).scheduled({ cron: CRON.daily }); assert.equal(await count('reports', d.id), 0);
});

test('사람이 내리는 절차: docs/HOSTING.md의 SQL이 그대로 돌고, 신고 목록이 보이고, 페이지가 내려간다', async () => {
  const doc = readFileSync('docs/HOSTING.md', 'utf8').replaceAll('\r', ''), sql = (name) => { const m = doc.match(new RegExp(`-- ${name}\\n([\\s\\S]*?)\`\`\``)); assert.ok(m, name); return m[1].replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean); }, run = async (name, key, more = {}) => { let r; for (const q of sql(name)) r = await w.db.prepare(Object.entries(more).reduce((s, [a, b]) => s.replaceAll(a, b), q.replaceAll('<캠페인 번호>', key))).all(); return r.results; };
  const { c } = await send({ name: 'Reported' }), file = (await see(c.id)).campaign.file; await give(c.id, 1000); await post(`campaigns/${c.id}/reports`, { reason: 'cruel' });
  const line = (await run('신고 목록', c.id)).find((x) => x.campaign === c.id && x.reason === 'cruel'); assert.equal(line.n, 1); assert.equal(line.name, 'Reported'); assert.equal((await run('캠페인 하나 보기', c.id))[0].photos, file);
  await w.kv.delete(file); assert.equal((await ask(`photos/${file}`)).status, 404); await run('모두 지우기', c.id); assert.equal((await ask(`campaigns/${c.id}`)).status, 404); for (const t of ['campaigns', 'gifts', 'registers', 'reports']) assert.equal(await count(t, c.id), 0, t);
  const r = await real(), k = (await r.page()).c; await give(k.id, 1000); await run('실제 보호소의 후원 닫기', k.id, { '<보호소 번호>': r.s.id }); assert.equal((await give(k.id, 1000)).x.error, 'unverified'); assert.equal((await sound(k.id)).gifts.length, 1); await run('신고 정리', k.id); assert.equal(await count('reports', k.id), 0);
});

test('남기지 않는 것: IP와 기기 번호, 지우는 열쇠의 원문은 어느 표에도 없다', async () => {
  const { c } = await send(); await give(c.id, 1000); await post(`campaigns/${c.id}/reports`, { reason: 'photos' }); let all = '';
  for (const t of ['meta', 'shelters', 'campaigns', 'gifts', 'registers', 'reports', 'nonces', 'days']) all += JSON.stringify((await w.db.prepare(`SELECT * FROM ${t}`).all()).results);
  for (const s of [IP, c.owner, c.device]) assert.ok(!all.includes(s)); assert.doesNotMatch(all, /user-agent|cookie/i);
});

test('요청 수 제한: 넘으면 429, 읽기는 그대로', async () => {
  const on = await startWorker(); try { const s = []; for (let i = 0; i < 30; i++) s.push((await ask('nonce', { method: 'POST', on })).status); assert.ok(s.slice(0, 20).every((x) => x === 200) && s.includes(429), s.join()); assert.equal((await ask('campaigns', { on })).status, 200); assert.equal((await ask('campaigns/abcdefgh/reports', { method: 'POST', body: '{"reason":"photos"}', on })).status, 429, '신고도 같은 제한'); assert.equal((await ask('campaigns/abcdefgh/reports', { method: 'POST', body: '{"reason":"photos"}', on, headers: { 'CF-Connecting-IP': '203.0.113.78' } })).status, 404, '다른 사람은 된다'); } finally { await on.stop(); }
});

test('표식 찾기: WebAssembly가 JS와 늘 같은 답을 낸다. 어느 자리에서 시작하든, 끝에 걸리든, 앞서 다른 사진을 훑었든', () => {
  const c = comparer(new WebAssembly.Module(readFileSync('app/server/similar.wasm')), LIMITS.samePhoto), scan = (b, i) => { for (; (i = b.indexOf(0xff, i)) >= 0; i += 2) if (b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) return i; return -1; };
  const pick = [0xff, 0xff, 0, 0, 0xd0, 0xd7, 0xd8, 0xcf, 0xd9, 7]; for (let k = 0; k < 3000; k++) { const b = Uint8Array.from({ length: 1 + k % 90 }, () => pick[Math.floor(Math.random() * pick.length)]), next = c.marks(b), one = (i) => { const j = scan(b, i); return j; }; for (let i = 0; i < b.length; i++) { // 겹친 ff(ff ff)에서는 앞의 것이 표식의 자리다
    let want = -1; for (let j = i; j < b.length; j++) if (b[j] === 0xff && (j + 1 >= b.length || (b[j + 1] !== 0 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7)))) { want = j; break; } const got = next(i); if (want === b.length - 1) assert.ok(got === want || got === -1); else assert.equal(got, want); if (want >= 0) assert.equal(one(i), want); } }
  const big = jpeg(1080, 1080, MAX.photo); assert.deepEqual(jpegSize(big, c.marks(big)), { width: 1080, height: 1080 }); const v = [vector(1)]; assert.ok(c.unit(v)); assert.equal(c.like(v, [shrink(v)]), 1);
  const many = new Uint8Array([...big.subarray(0, 25), ...Array.from({ length: 900 }, () => seg(0xda, [1, 1, 0, 0, 63, 0])).flat(), 0xff, 0xd9]); assert.equal(jpegSize(many), null, '스캔을 수백 개로 쪼갠 것');
});

test('부가 정보 빼기: EXIF가 든 JPEG도 bareJpeg를 거치면 서버가 받는 모양이 된다', () => {
  const b = jpeg(800, 600, 600, [...seg(0xe0, [1, 2]), ...seg(0xe1, [...Buffer.from('Exif\0\0GPS')]), ...seg(0xfe, [65])]); assert.equal(jpegSize(b), null); const c = bareJpeg(b); assert.deepEqual(jpegSize(c), { width: 800, height: 600 }); assert.ok(!Buffer.from(c).includes('GPS'));
});
