// 자동 등록 확인 규칙(guard.js)의 경계. 모의 시나리오로 재는 것은 app/bots/bots.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS, guard, isLike, likeText } from '../www/js/guard.js';

const MIN = 60_000, axis = (i) => { const v = new Float32Array(400); v[i] = 1; return v; };
let n = 0;
const reg = (at, more = {}) => { n++; return { event: 'register', t_ms: 90_000, server_time: at, device_key: 'd', shelter_id: 's', nonce: `n${n}`, photo_hash: [], photo_embedding: [axis(n % 400)], input_stats: { name: { chars: 5, ms: 2000 + n * 7, pasted: false }, 'line-1': { chars: 25, ms: 8000 + n * 13, pasted: false } }, ...more }; };
const uneven = (k) => Array.from({ length: k }, (_, i) => i * MIN + (i % 3) * 15_000);

test('등록 한 건, 다른 이벤트가 섞인 기록은 ok', () => {
  assert.deepEqual(guard([reg(0)]), { result: 'ok', reasons: [] });
  assert.equal(guard([{ event: 'open' }, reg(0), { event: 'pick', photo_embedding: [axis(1)] }, reg(9 * MIN)]).result, 'ok');
});
test('이미 쓴 nonce만 거절한다', () => {
  const a = reg(0); assert.equal(guard([a, { ...a, server_time: 5000 }]).result, 'reject');
  assert.equal(guard([reg(0, { nonce: null }), reg(4 * MIN, { nonce: null })]).result, 'ok');
});
test('한 시간 20건까지 ok, 21건은 확인', () => {
  const t = (i) => i * 2 * MIN + (i % 3) * 20_000, at = (k) => guard(Array.from({ length: k }, (_, i) => reg(t(i))));
  assert.equal(at(20).result, 'ok'); assert.deepEqual(at(21).reasons, ['You made 21 pages within an hour. Check for duplicates, and delete any you don’t need.']);
});
test('하루 30건까지 ok, 31건은 확인, 다른 보호소와 하루 지난 것은 세지 않는다', () => {
  const at = (k, gap = 10) => guard(Array.from({ length: k }, (_, i) => reg((i * gap + (i % 3) * 3) * MIN)));
  assert.equal(at(30).result, 'ok'); assert.match(at(31).reasons[0], /31 pages within a day/); assert.equal(at(31, 60).result, 'ok');
  assert.equal(guard(uneven(31).map((t, i) => reg(t, { shelter_id: `s${i % 2}`, device_key: `d${i}` }))).result, 'ok');
});
test('간격이 거의 같으면 확인, 여덟 간격이 안 되면 보지 않는다', () => {
  const at = (k, jitter) => guard(Array.from({ length: k }, (_, i) => reg(i * 4 * MIN + (i % 2) * jitter)));
  assert.equal(at(9, 500).reasons.length, 1); assert.match(at(9, 500).reasons[0], /at almost equal intervals/); assert.equal(at(8, 500).result, 'ok'); assert.equal(at(9, 60_000).result, 'ok');
});
test('사진 다섯 장 중 네 장이 닮으면 확인, 세 장은 ok', () => {
  const old = reg(0, { photo_embedding: [300, 301, 302, 303, 304].map(axis) }), now = (ids) => guard([old, reg(9 * MIN, { photo_embedding: ids.map((i) => (i ? axis(i) : null)) })]);
  assert.deepEqual(now([300, 301, 302, 303, 350]).reasons, [likeText(4, 5)]); assert.match(likeText(4, 5), /^4 of 5 photos look like photos on an earlier page\./); assert.ok(isLike(likeText(1, 1))); assert.equal(now([300, 301, 302, 350, 351]).result, 'ok');
  assert.equal(now([0, 0]).result, 'ok'); // 점검하지 못한 사진
});
test('입력 속도: 순식간에 채움, 사람보다 빠름, 붙여넣기는 ok, 짧은 글은 보지 않는다', () => {
  const s = (chars, ms, pasted = false) => guard([reg(0, { input_stats: { name: { chars: 4, ms: 500, pasted }, 'line-1': { chars, ms, pasted } } })]);
  assert.match(s(30, 400).reasons[0], /filled in within 0\.9 seconds/); assert.match(s(30, 3000).reasons[0], /went in very quickly/); assert.equal(s(30, 3400).result, 'ok');
  assert.equal(s(30, 1600, true).result, 'ok'); assert.equal(s(10, 100).result, 'ok');
});
test('기기 하나로 하루에 보호소 다섯 곳이면 확인, 네 곳은 ok, 시각이 없으면 보지 않는다', () => {
  const at = (k, time = (i) => i * 50 * MIN) => guard(Array.from({ length: k }, (_, i) => reg(time(i), { shelter_id: `s${i}` })));
  assert.equal(at(4).result, 'ok'); assert.equal(at(5).reasons.length, 1); assert.match(at(5).reasons[0], /pages for 5 shelters within a day/); assert.equal(at(5, () => null).result, 'ok');
});
test('입력 시간이 앞의 등록과 똑같으면 확인', () => {
  const a = reg(0); const { reasons } = guard([a, reg(9 * MIN, { input_stats: structuredClone(a.input_stats) })]); assert.equal(reasons.length, 1); assert.match(reasons[0], /exactly the same timing as before/); assert.ok(!isLike(reasons[0]));
});
test('입력을 바꾸지 않고 문턱은 고정이다', () => { const e = [reg(0), reg(9 * MIN)], copy = structuredClone(e); guard(e); assert.deepEqual(e, copy); assert.equal(LIMITS.samePhoto, 0.8275352716445923); });
