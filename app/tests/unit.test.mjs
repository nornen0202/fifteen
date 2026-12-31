// 화면 없이 확인할 수 있는 계산. 사용: node --test app/tests/unit.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CENTS, METHODS, MIN_CENTS, amountProblem, feeOf, ledger, matchLimit, matchOf, maxGift, netOf, parseCents, rm, tooMuch } from '../www/js/money.js';
import { AIM, focusOf } from '../www/js/aim.js';
import { MODES, STORY, drawFrame, panFocus, panRect, plan } from '../www/js/reel.js';
import { draftScale, resizeBicubic } from '../www/js/shrink.js';

test('수수료: 전자지갑과 QR 1.5%, FPX RM1.25', () => assert.deepEqual([feeOf(2500, 'ewallet'), feeOf(5000, 'qr'), feeOf(1000, 'fpx')], [38, 75, 125]));
test('금액 읽기와 한도', () => {
  assert.deepEqual(['25', ' RM 42.50', '1,000', '9.999', 'abc', '', '-5'].map(parseCents), [2500, 4250, 100000, null, null, null, null]);
  assert.deepEqual([999, 1000, 1_000_000, 1_000_001, null].map((c) => !!amountProblem(c)), [true, false, false, true, true]);
  assert.deepEqual([rm(5000), rm(4925), rm(5000, true), rm(987650)], ['RM50', 'RM49.25', 'RM50.00', 'RM9,876.50']);
});
test('장부는 보호소가 받은 금액으로 세고 남은 금액은 0 아래로 가지 않는다', () => {
  const l = ledger(5000, [{ at: 2, net: 4000 }, { at: 1, net: 2000 }]);
  assert.deepEqual([l.rows.map((r) => r.left), l.received, l.left, l.done], [[3000, 0], 6000, 0, true]);
});
test('장면은 1~8장 어느 조합이든 빈틈없이 이어지고 0.6초보다 짧지 않다', () => {
  for (let n = 1; n <= 8; n++) for (const mode of MODES) for (let c = 0; c <= 3; c++) {
    const { shots, lines } = plan({ photos: Array.from({ length: n }, () => ({ mode, width: 4, height: 3 })), captions: Array(c).fill('x') });
    assert.equal(shots[0].from, 0); assert.equal(shots.at(-1).from + shots.at(-1).len, STORY);
    shots.forEach((s, i) => { assert.ok(s.len >= 18, `${n} ${mode} ${s.len}`); if (i) assert.equal(s.from, shots[i - 1].from + shots[i - 1].len); });
    assert.deepEqual(new Set(shots.map((s) => s.i)).size, n); assert.ok(shots[0].len >= 30, '표지와 이름은 1초 이상');
    assert.equal(lines.length, c); lines.forEach((l) => assert.ok(l.to - l.from >= 75, `문구가 2.5초보다 짧다 ${n} ${mode} ${c} ${l.to - l.from}`));
    if (c === 3) lines.forEach((l) => assert.ok(l.to - l.from <= 135, `문구가 4.5초보다 길다 ${n} ${mode} ${l.to - l.from}`));
  }
});
test('구도: 개발에서 고른 값 그대로이고, 개·고양이 쪽 창으로 초점이 간다', () => {
  assert.deepEqual([AIM.n, AIM.by, AIM.T], [3, 'mean', 2]); const p = { width: 1200, height: 800 }, x = (...z) => focusOf(z.map((v) => ({ z: v })), p, AIM).x;
  assert.ok(Math.abs(x(1, 1, 1) - 0.5) < 1e-9); assert.ok(x(-9, 0, 0) < 0.35); assert.ok(x(0, 0, -9) > 0.65); assert.equal(focusOf([{ z: 0 }, { z: 0 }, { z: 0 }], p, AIM).y, 0.42);
});
test('구도: 모델이 고른 초점만 이동 폭이 0.2이고, 초점이 없거나 사람이 정했으면 전과 같은 0.3이다', () => {
  const drawn = (focus) => { // 장면마다 첫 프레임에 사진을 그린 가로 자리
    const xs = [], g = new Proxy({}, { get: (_, k) => (k === 'drawImage' ? (_i, x) => xs.push(x) : k === 'measureText' ? () => ({ width: 1 }) : () => {}), set: () => true }), photos = Array.from({ length: 4 }, () => ({ image: {}, width: 1600, height: 900, mode: 'pan', focus })), reel = { name: 'x', shelter: 'y', captions: [], photos };
    return plan(reel).shots.filter((s) => s.enter === 'cut').map((s) => { xs.length = 0; drawFrame(g, reel, s.from); return xs[0]; });
  };
  const want = (focus, reach) => { const p = { width: 1600, height: 900, focus }, [, , w, h] = panRect(p), s = Math.max(w / p.width, h / p.height); return [0.2, reach].map((r) => w / 2 - panFocus(p, 1, 0, r).x * p.width * s); }, near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} ${b}`));
  near(drawn(null), want(null, 0.3)); near(drawn({ x: 0.4, y: 0.42 }), want({ x: 0.4, y: 0.42 }, 0.3)); near(drawn({ x: 0.4, y: 0.42, auto: true }), want({ x: 0.4, y: 0.42 }, 0.2));
});
test('축소: Pillow draft와 같은 배율, 단색은 그대로', () => {
  assert.deepEqual([[447, 900], [448, 448], [896, 1000], [3024, 4032], [4032, 4032]].map(([w, h]) => draftScale(w, h, 224)), [1, 1, 2, 4, 8]);
  assert.deepEqual([...new Set(resizeBicubic(new Uint8ClampedArray(300 * 200 * 4).fill(77), 300, 200, 224))], [77]);
});

/** 저장소의 give와 같은 순서: 지금 장부를 보고 매칭을 정해 붙인다 */
const give = (goal, gifts, cents, method = 'ewallet') => { const fee = feeOf(cents, method), g = { id: `g${gifts.length}`, at: gifts.length, cents, method, fee, net: cents - fee }; g.match = matchOf(ledger(goal, gifts), cents, method); gifts.push(g); return g.match; };
test('매칭: 한도는 요청의 절반(센 단위 내림)', () => assert.deepEqual([12000, 4300, 1001, 987651].map(matchLimit), [6000, 2150, 500, 493825]));
test('매칭: 낸 금액(수수료 빼기 전)과 같고, 최소 금액과 FPX도 같다', () => { assert.equal(give(12000, [], 1000), 1000); assert.equal(give(12000, [], 2500, 'fpx'), 2500); });
test('매칭: 한도 경계', () => {
  const g = []; assert.equal(give(12000, g, 3500), 3500); assert.equal(give(12000, g, 2500), 2500); // 정확히 한도 6000
  const h = []; for (let k = 0; k < 48; k++) give(100000, h, 1000, 'fpx'); give(100000, h, 1999, 'fpx'); // 49999센까지 매칭
  assert.equal(ledger(100000, h).matchLeft, 1); assert.equal(give(100000, h, 1000), 1); assert.equal(give(100000, h, 1000), 0); // 1센 남음, 그다음 0
});
test('매칭: 남은 금액 경계', () => {
  assert.equal(give(5000, [], 2500), 2500); // 2463 + 2500 = 4963, 한도와 남은 금액 안
  const g = []; give(5000, g, 1200); // 1182 + 1200 = 2382, 남은 2618, 남은 한도 1300
  assert.equal(give(5000, g, 2000), 648); // 2618 - 1970 = 648 < 한도 1300
  assert.equal(ledger(5000, g).left, 0);
  assert.equal(give(2001, [], 2030), 1); // 2030 - 30 = 2000, 1센이 남는다
});
test('매칭: 후원으로 이미 채워지면 0, 채워진 뒤에도 0', () => { const g = []; assert.equal(give(5000, g, 6000), 0); assert.equal(give(5000, g, 1000), 0); assert.equal(ledger(5000, g).matched, 0); });
test('장부: 매칭은 별도 줄이고, 매칭이 없는 예전 기록도 읽는다', () => {
  const g = []; give(12000, g, 2500); const l = ledger(12000, g);
  assert.deepEqual(l.rows.map((r) => [r.kind, r.cents, r.fee, r.net, r.left]), [['gift', 2500, 38, 2462, 9538], ['match', 2500, 0, 2500, 7038]]);
  assert.deepEqual([l.received, l.matched, l.matchLeft, l.left], [4962, 2500, 3500, 7038]);
  assert.equal(ledger(5000, [{ at: 1, net: 1000 }]).received, 1000);
});
test('장부의 합: 무작위 후원 1,000번(시드 2027)', () => {
  let s = 2027; const rand = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, int = (a, b) => a + Math.floor(rand() * (b - a + 1));
  let n = 0, capped = 0, short = 0, zero = 0, idle;
  while (n < 1000) {
    idle = 0;
    const goal = int(1000, 60000), gifts = [], many = rand() < 0.4; // 열에 넷은 RM10 안팎의 FPX가 많은 캠페인(수수료가 커서 한도에 먼저 닿는다)
    for (let k = many ? 60 : int(1, 12); k > 0 && n < 1000; k--, n++) {
      const before = ledger(goal, gifts), cents = int(1000, many ? 1500 : rand() < 0.8 ? 6000 : 40000), method = many ? 'fpx' : Object.keys(METHODS)[int(0, 2)], m = give(goal, gifts, cents, method), l = ledger(goal, gifts);
      const paid = gifts.reduce((a, g) => a + g.cents, 0), fees = gifts.reduce((a, g) => a + g.fee, 0), match = gifts.reduce((a, g) => a + g.match, 0);
      assert.equal(l.received, paid - fees + match); assert.equal(l.rows.reduce((a, r) => a + r.net, 0), l.received); assert.equal(l.rows.at(-1).left, Math.max(0, goal - l.received));
      assert.equal(l.matched, match); assert.equal(l.matchLeft, l.limit - match); assert.ok(match <= Math.floor(goal / 2)); assert.ok(Number.isInteger(m) && m >= 0 && m <= cents);
      if (m) assert.ok(l.received <= goal, '매칭이 요청을 넘기지 않는다'); if (before.done) assert.equal(m, 0);
      if (m === before.matchLeft && m) capped++; else if (m && m < cents) short++; else if (!m && ++zero && ++idle > 2) { k = 1; } // 매칭이 끝난 캠페인은 세 건까지만
    }
  }
  assert.ok(capped >= 5 && short >= 10 && zero >= 50, `경계를 충분히 지났다 ${capped} ${short} ${zero}`);
});

test('여백 자르기: 단추 줄을 건너뛰고 사진만 남긴다, 평범한 사진과 단색은 그대로', async () => {
  const { trimBox, trimPixels } = await import('../www/js/trim.js'), n = 224, x = new Uint8Array(n * n * 3).fill(18), noisy = (r) => (r * 7919 + 13) % 251;
  assert.equal(trimBox(x, n), null);
  for (let y = 80; y < 150; y++) for (let i = 0; i < n * 3; i++) x[y * n * 3 + i] = noisy(y * n * 3 + i);
  for (let y = 210; y < 216; y++) for (let i = 0; i < n; i += 3) x.fill(230, (y * n + i) * 3, (y * n + i) * 3 + 3); // 아래 단추 줄
  assert.deepEqual(trimBox(x, n), [0, 80, 224, 150]);
  assert.equal(trimBox(Uint8Array.from({ length: n * n * 3 }, (_, i) => noisy(i)), n), null);
  assert.deepEqual(trimPixels([0, 80, 224, 150], n, 1080, 2340), [0, 840, 1080, 1560]);
});

test('장부 묶음: 후원마다 한 묶음이고 합이 줄과 같다', () => {
  const gifts = [{ id: 'a', at: 1, method: 'ewallet', cents: 2500, fee: 38, net: 2462, match: 2500 }, { id: 'b', at: 2, method: 'fpx', cents: 1000, fee: 125, net: 875, match: 0 }], l = ledger(12000, gifts);
  assert.deepEqual(l.groups.map((g) => [g.id, g.match, g.shelter, g.left]), [['a', 2500, 4962, 7038], ['b', 0, 875, 6163]]);
  assert.equal(l.groups.reduce((a, g) => a + g.shelter, 0), l.received); assert.equal(l.groups.at(-1).left, l.left);
});

test('후원 한도: 순액이 남은 금액 이상이 되는 가장 작은 금액이고 RM10보다 작지 않다(모든 방법, 남은 금액 1센부터)', () => {
  for (const m of Object.keys(METHODS)) {
    for (let c = 1001; c < 60_000; c++) assert.ok(netOf(c, m) >= netOf(c - 1, m)); // 서버의 SQL이 기대는 성질
    for (let left = 1, k = 0; left < 990_000; left += k++ < 6000 ? 1 : 997) {
      const max = maxGift(left, m); assert.ok(max >= MIN_CENTS && max <= MAX_CENTS);
      if (max < MAX_CENTS) assert.ok(netOf(max, m) >= left, `${m} ${left}`); if (max > MIN_CENTS && max < MAX_CENTS) { assert.ok(netOf(max - 1, m) < left); assert.equal(netOf(max, m), left); }
    }
  }
  assert.equal(maxGift(1_000_000, 'qr'), MAX_CENTS);
  assert.equal(tooMuch(4300, 'ewallet'), 'The most you can give now is RM43.65. After the fee, that covers the RM43 still needed.'); assert.equal(tooMuch(425, 'fpx'), 'Only RM4.25 is still needed, so RM10 is the most you can give.');
});
