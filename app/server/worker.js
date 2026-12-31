// Cloudflare Workers의 서버. 정적 파일은 플랫폼이 바로 주고, 여기는 /api/만 맡는다. 근거와 한도는 docs/HOSTING.md.
// 돈의 규칙(money.js)과 자동 등록 확인(guard.js)은 화면이 쓰는 파일을 그대로 쓴다. 브라우저가 보낸 계산값은 읽지 않는다.
// 방문자 정보와 IP는 저장하지도 기록하지도 않는다. IP는 요청 수 제한의 열쇠로만 그 자리에서 쓴다.
import { LIMITS, guard, isLike, likeText, signals } from '../www/js/guard.js';
import { METHODS, MIN_CENTS, SPONSOR, amountProblem, feeOf, matchLimit, maxGift, netOf } from '../www/js/money.js';
import { HEADERS } from './headers.js';
import similar from './similar.wasm';
import { comparer, shrink, small, split } from './vectors.js';
import { CRON, DAILY, FEW, KEEP_DAYS, MAX, NONCE_LIFE, RECENT, REPORTS, jpegSize } from '../www/js/rules.js';

const DAY = 24 * 3600_000, compare = comparer(similar, LIMITS.samePhoto);
const FIELDS = new Set(['name', 'line-1', 'line-2', 'line-3', 'need-label', 'need-amount']);

class Refuse extends Error { constructor(status, code, more = {}) { super(code); Object.assign(this, { status, code, more }); } }
const refuse = (status, code, more) => { throw new Refuse(status, code, more); };
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } });

const url64 = (u) => u.toBase64({ alphabet: 'base64url', omitPadding: true });
const random = (n) => url64(crypto.getRandomValues(new Uint8Array(n))), text = new TextEncoder();
const hash = async (s) => url64(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s))));

/* 한 번만 쓰는 값: 서버의 비밀로 서명해 내주고, 쓴 것은 nonces에 적는다. 비밀은 처음 켤 때 DB에 무작위로 만든다. */
const secrets = new WeakMap();
async function key(env) {
  if (!secrets.has(env.DB)) secrets.set(env.DB, (async () => {
    const read = () => env.DB.prepare("SELECT v FROM meta WHERE k = 'secret'").first('v');
    let v = await read();
    if (!v) { await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('secret', ?)").bind(random(32)).run(); v = await read(); }
    return crypto.subtle.importKey('raw', text.encode(v), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  })().catch((e) => { secrets.delete(env.DB); throw e; }));
  return secrets.get(env.DB);
}
const sign = async (env, use, head) => url64(new Uint8Array(await crypto.subtle.sign('HMAC', await key(env), text.encode(`${use}|${head}`))));
async function issue(env, use) { const head = `${(Date.now() + NONCE_LIFE).toString(36)}.${random(12)}`; return `${head}.${await sign(env, use, head)}`; }
async function checkNonce(env, use, nonce) {
  if (typeof nonce !== 'string' || nonce.length > 120) refuse(400, 'nonce');
  const parts = nonce.split('.'), [until, rand, mac] = parts, want = await sign(env, use, `${until}.${rand}`);
  if (parts.length !== 3 || mac !== want) refuse(400, 'nonce'); // 조각을 더 붙인 값은 nonces에 다른 줄로 적혀 다시 쓸 수 있게 된다
  if (parseInt(until, 36) < Date.now()) refuse(409, 'stale');
  return rand;
}
const useNonce = (env, nonce) => env.DB.prepare('INSERT INTO nonces (nonce, at) VALUES (?, ?)').bind(nonce, Date.now());
const wasUsed = (e) => /UNIQUE|constraint/i.test(String(e?.message)) && /nonces/.test(String(e?.message));

/* 하루 상한과 끄는 스위치 */
const CLOSED = "COALESCE((SELECT v FROM meta WHERE k = 'closed'), '')", GIFTS_OFF = `${CLOSED} NOT IN ('', 'make')`, today = (t) => new Date(t).toISOString().slice(0, 10);
/** 지금 새로 만들 수 있는가. 영상을 만들기 전에(nonce를 줄 때) 한 번, 받을 때 한 번 본다. */
const room = (env) => env.DB.prepare(`SELECT ${CLOSED} AS closed, (SELECT n >= ?2 OR bytes >= ?3 FROM days WHERE day = ?1) AS full`).bind(today(Date.now()), DAILY.campaigns, DAILY.bytes);
function mayCreate(r) {
  if (r.closed) refuse(503, 'make-closed'); if (r.full) refuse(503, 'today');
}
/** 오늘의 몫을 먼저 잡는다. 한 문장이라 동시에 와도 한도를 넘지 않는다. 받지 못하게 되면 돌려준다. */
const reserve = (env, day, bytes) => env.DB.prepare('INSERT INTO days (day, n, bytes) VALUES (?1, 1, ?2) ON CONFLICT (day) DO UPDATE SET n = n + 1, bytes = bytes + ?2 WHERE n < ?3 AND bytes + ?2 <= ?4 RETURNING n').bind(day, bytes, DAILY.campaigns, DAILY.bytes).first();
const giveBack = (env, day, bytes) => env.DB.prepare('UPDATE days SET n = n - 1, bytes = bytes - ? WHERE day = ?').bind(bytes, day).run();

/* 입력 확인 */
/** 글자로만 다룬다. 제어 문자(유니코드의 Cc 전부)와, 글의 방향을 뒤집어 다른 글처럼 보이게 하는 문자는 받지 않는다. */
function words(v, max, code) {
  if (typeof v !== 'string') refuse(400, code);
  const s = v.trim(); if (!s || s.length > max || /[\0-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/.test(s)) refuse(400, code);
  return s;
}
const between = (v, a, b) => typeof v === 'number' && v >= a && v <= b;

/** 본문을 max바이트까지만 읽는다. 길이를 알리지 않고 보내면(chunked) 읽으면서 세고 넘는 순간 멈춘다 */
async function body(req, max) {
  const told = req.headers.get('Content-Length');
  if (told != null) {
    if (!(Number(told) <= max)) { await req.body?.pipeTo(new WritableStream()).catch(() => {}); refuse(413, 'too-big'); } // 흘려 버린 뒤 답해야 연결이 끊기지 않고 이유가 전해진다
    const b = await req.arrayBuffer(); if (b.byteLength > max) refuse(413, 'too-big'); return b;
  }
  const parts = []; let n = 0;
  if (req.body) for (const r = req.body.getReader(); ;) { const { done, value } = await r.read(); if (done) break; n += value.byteLength; if (n > max) { r.cancel().catch(() => {}); refuse(413, 'too-big'); } parts.push(value); }
  const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.byteLength; } return all.buffer;
}
async function readJson(req) { const b = await body(req, 4096); try { const x = JSON.parse(new TextDecoder().decode(b)); if (x && typeof x === 'object') return x; } catch { /* 아래로 */ } return refuse(400, 'json'); }

/** 만들기 요청: [머리글 길이 uint32][머리글 JSON][사진들][임베딩 float32들] */
async function readCampaign(req, env) {
  const b = await body(req, MAX.body); if (b.byteLength < 8) refuse(400, 'format');
  const n = new DataView(b).getUint32(0, true); if (n > 20_000 || 4 + n > b.byteLength) refuse(400, 'format');
  let head; try { head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))); } catch { refuse(400, 'json'); }
  if (!head || typeof head !== 'object' || !Array.isArray(head.photos) || !Array.isArray(head.captions)) refuse(400, 'format');
  if (!head.photos.length || head.photos.length > MAX.photos) refuse(400, 'photos');
  let at = 4 + n; const from = at, shape = [];
  for (const p of head.photos) {
    if (!Number.isInteger(p?.size) || p.size <= 0 || at + p.size > b.byteLength) refuse(400, 'format');
    if (p.size > MAX.photo) refuse(413, 'photo-size');
    const photo = new Uint8Array(b, at, p.size), s = jpegSize(photo, compare.marks(photo)); if (!s) refuse(400, 'photo-type');
    if (!s.width || !s.height || Math.max(s.width, s.height) > MAX.side) refuse(413, 'photo-size');
    const f = p.focus; if (f != null && !(between(f.x, 0, 1) && between(f.y, 0, 1))) refuse(400, 'format');
    if (p.mode != null && !['pan', 'fill', 'whole'].includes(p.mode)) refuse(400, 'format');
    shape.push({ size: p.size, width: s.width, height: s.height, mode: p.mode ?? undefined, focus: f ? { x: f.x, y: f.y, auto: f.auto === true || undefined } : undefined }); at += p.size;
  }
  // 나머지는 임베딩이다. 점검하지 못한 사진과 앱의 예시 사진은 임베딩 없이 온다
  const jpegs = b.slice(from, at), vectors = split(new Uint8Array(b, at)); if (!vectors || vectors.length > shape.length) refuse(400, 'format');
  if (!compare.unit(vectors)) refuse(400, 'vector');
  const stats = {}; for (const [k, v] of Object.entries(head.stats ?? {})) if (FIELDS.has(k) && v && between(v.chars, 0, 1000) && between(v.ms, 0, DAY)) stats[k] = { chars: v.chars, ms: v.ms, pasted: v.pasted === true };
  const id = head.id, goal = head.need?.cents; if (typeof id !== 'string' || !/^[a-z0-9]{8}$/.test(id)) refuse(400, 'id');
  if (!Number.isInteger(goal) || amountProblem(goal)) refuse(400, 'amount');
  if (head.captions.length > 3) refuse(400, 'caption');
  if (typeof head.owner !== 'string' || !/^[a-z0-9]{24,64}$/.test(head.owner)) refuse(400, 'owner');
  if (typeof head.device !== 'string' || !/^[a-z0-9]{8,32}$/.test(head.device)) refuse(400, 'device');
  return { id, goal, jpegs, shape, vectors, stats, name: words(head.name, MAX.name, 'name'), captions: head.captions.map((c) => words(c, MAX.line, 'caption')), need: words(head.need.label, MAX.label, 'label'), shelter: head.shelter ?? 'demo', shelterKey: head.shelterKey, nonce: head.nonce, ownerHash: await hash(head.owner), device: await sign(env, 'device', head.device) };
}

/* 저장과 읽기 */
/** trash에 적힌 사진을 KV에서 지우고 그 줄을 없앤다. 지우지 못한 것은 줄이 남아 매시간 예약이 다시 지운다. 모두 지웠으면 true */
async function sweep(env, files) {
  const gone = (await Promise.allSettled(files.map((f) => env.PHOTOS.delete(f).then(() => f)))).filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (gone.length) await env.DB.prepare('DELETE FROM trash WHERE file IN (SELECT value FROM json_each(?))').bind(JSON.stringify(gone)).run().catch(() => {}); // 줄만 남으면 다음 시간에 한 번 더 지울 뿐이다
  return gone.length === files.length;
}
const toss = (env, file, id) => env.DB.prepare('INSERT OR IGNORE INTO trash (file, campaign, at) VALUES (?, ?, ?)').bind(file, id, Date.now());
/** 이미 받은 요청이 다시 왔을 때 처음의 답을 돌려준다(응답을 잃은 화면이 다시 보낸다) */
async function already(env, c) {
  const r = await env.DB.prepare('SELECT created, checks, expires FROM campaigns WHERE id = ? AND owner_hash = ?').bind(c.id, c.ownerHash).first();
  refuse(409, 'used', r ? { at: r.created, expires: r.expires, ...told(JSON.parse(r.checks)) } : {});
}

async function create(req, env, ctx) {
  const c = await readCampaign(req, env), now = Date.now(), day = today(now), bytes = c.jpegs.byteLength;
  await checkNonce(env, 'new', c.nonce);
  // 읽기는 한 번에 묶는다. 따로 오갈 때마다 CPU가 든다. guard의 입력: 하루 안의 등록(건수, 기기, 보호소)과 최근 등록(사진, 입력 시간)
  const vectors = c.vectors.length ? 'vectors' : "'' AS vectors"; // 견줄 사진이 없으면(예시 사진) 읽지 않는다. 한 건에 9KB를 읽고 푼다
  const [used, open, known, before, lately, recent, example] = await env.DB.batch([
    env.DB.prepare('SELECT 1 FROM nonces WHERE nonce = ?').bind(c.nonce), room(env),
    env.DB.prepare('SELECT id, name, status, key_hash FROM shelters WHERE id = ?').bind(String(c.shelter)),
    env.DB.prepare('SELECT owner_hash, received FROM campaigns WHERE id = ?').bind(c.id),
    env.DB.prepare('SELECT created, campaign, shelter, device FROM registers WHERE created > ? AND campaign <> ? ORDER BY created DESC LIMIT 500').bind(now - DAY, c.id),
    env.DB.prepare(`SELECT created, campaign, stats, ${vectors} FROM registers WHERE campaign <> ? ORDER BY created DESC LIMIT ?`).bind(c.id, RECENT),
    env.DB.prepare(`SELECT created, campaign, stats, ${vectors} FROM registers WHERE created = 0 AND campaign = 'kopi'`)]);
  if (used.results.length) await already(env, c); // 닫혔거나 꽉 찬 뒤에도 앞서 받은 것은 알려 준다
  mayCreate(open.results[0]);
  const shelter = known.results[0], old = before.results[0]; if (!shelter || (shelter.key_hash && shelter.key_hash !== await hash(String(c.shelterKey ?? '')))) refuse(403, 'shelter');
  if (old && (old.owner_hash !== c.ownerHash || old.received > 0)) refuse(409, 'taken'); // 바꿀 수 없는 번호면 KV에 쓰기 전에 돌려보낸다. 동시에 온 것은 아래의 삽입이 막는다
  if (recent.meta.size_after > MAX.dbBytes) refuse(507, 'full');
  const who = shelter.id === 'demo' ? `demo/${c.device}` : shelter.id; // demo는 모두가 함께 쓰므로 기기마다 따로 센다
  const rows = new Map(); const add = (r) => rows.set(r.campaign, { ...rows.get(r.campaign), ...r }); for (const r of [lately, recent, example]) r.results.forEach(add);
  const events = [...rows.values()].sort((a, b) => a.created - b.created).map((r) => ({ event: 'register', server_time: r.created, device_key: r.device ?? null, shelter_id: r.shelter ?? null, input_stats: r.stats ? JSON.parse(r.stats) : null, nonce: null }));
  events.push({ event: 'register', server_time: now, device_key: c.device, shelter_id: who, photo_embedding: c.vectors, input_stats: c.stats, nonce: null });
  const olds = [...rows.values()].map((r) => r.vectors && small(Uint8Array.fromBase64(r.vectors))).filter(Boolean), found = signals(events, compare.like(c.vectors, olds)), { reasons } = guard(events, found), { like, photos } = found, checks = { like, reasons };
  if (like && !reasons.some(isLike)) reasons.push(likeText(like, photos)); // 2b: 한 장이라도 닮으면 알린다
  // demo의 사진은 KV가 기한에 맞춰 스스로 지운다. 실제 보호소의 사진은 첫 후원이 기한을 풀 수 있어(give) 청소가 지운다
  const demo = shelter.id === 'demo', expires = !demo && shelter.status === 'verified' ? null : now + KEEP_DAYS * DAY, file = `${c.id}-${random(12)}`;
  // KV에 쓴 뒤에는 받지 못하게 되어도 몫을 돌려주지 않는다. 그래서 만들기의 KV 쓰기는 하루 DAILY.campaigns번을 넘지 못한다
  if (!await reserve(env, day, bytes)) refuse(503, 'today'); let done;
  try { await env.PHOTOS.put(file, c.jpegs, !demo ? {} : { expirationTtl: KEEP_DAYS * 24 * 3600 }); } catch (e) { await giveBack(env, day, bytes); throw e; }
  try {
    done = await env.DB.batch([useNonce(env, c.nonce),
      // 만든 사람이 고쳐 다시 만든 것은 후원이 없을 때만 바꾼다. 남의 것이거나 후원이 있으면 아래 삽입이 실패해 모두 되돌아간다
      env.DB.prepare('INSERT INTO trash (file, campaign, at) SELECT photos, id, ?3 FROM campaigns WHERE id = ?1 AND owner_hash = ?2 AND received = 0').bind(c.id, c.ownerHash, now), // 옛 사진
      env.DB.prepare('DELETE FROM campaigns WHERE id = ? AND owner_hash = ? AND received = 0 RETURNING photos').bind(c.id, c.ownerHash),
      env.DB.prepare('INSERT INTO campaigns (id, created, expires, shelter, name, captions, need, goal, match_limit, photos, shape, checks, owner_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(c.id, now, expires, shelter.id, c.name, JSON.stringify(c.captions), c.need, c.goal, matchLimit(c.goal), file, JSON.stringify(c.shape), JSON.stringify(checks), c.ownerHash),
      ...['registers', 'pins'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE campaign = ?`).bind(c.id)), // 읽은 뒤에 같은 번호로 또 만들어졌을 수 있어 늘 지우고 넣는다. 새로 올린 사진은 14일짜리다. 고정도 함께 풀린다
      env.DB.prepare('INSERT INTO registers (created, campaign, shelter, device, stats, vectors) VALUES (?, ?, ?, ?, ?, ?)').bind(now, c.id, who, c.device, JSON.stringify(c.stats), shrink(c.vectors).toBase64())]);
  } catch (e) {
    ctx.waitUntil(toss(env, file, c.id).run().catch(() => {}).then(() => sweep(env, [file])));
    if (wasUsed(e)) await already(env, c);
    if (/UNIQUE|constraint/i.test(String(e?.message))) refuse(409, 'taken');
    throw e;
  }
  const gone = done[2].results[0]?.photos; if (gone) ctx.waitUntil(sweep(env, [gone]));
  return json({ id: c.id, at: now, expires, ...told(checks) }, 201);
}
/** 만든 사람에게 주는 확인 결과. 만들기의 답으로 한 번만 나간다. similar는 남에게도 보이는 것 */
const told = ({ like, reasons }) => ({ reasons, similar: like > 0 });

const LIVE = '(c.expires IS NULL OR c.expires > ?)', JOIN = `SELECT c.*, s.name AS shelter_name, s.status AS status, ${GIFTS_OFF} AS paused, EXISTS (SELECT 1 FROM pins WHERE campaign = c.id) AS pinned FROM campaigns c JOIN shelters s ON s.id = c.shelter`;
const shown = (r) => ({ id: r.id, at: r.created, expires: r.expires, shelter: { id: r.shelter, name: r.shelter_name }, open: r.status === 'verified', paused: !!r.paused, pinned: !!r.pinned, name: r.name, captions: JSON.parse(r.captions), need: { label: r.need, cents: r.goal }, match: { sponsor: SPONSOR, limit: r.match_limit }, photos: JSON.parse(r.shape), file: r.photos, similar: JSON.parse(r.checks).like > 0 }); // 입력 속도, 간격, 기기에 관한 사유는 넣지 않는다
const giftOf = (g) => ({ id: g.id, campaign: g.campaign, at: g.at, cents: g.cents, method: g.method, fee: g.fee, net: g.net, match: g.match, simulated: true });

async function one(env, id) {
  const [c, g] = await env.DB.batch([env.DB.prepare(`${JOIN} WHERE c.id = ? AND ${LIVE}`).bind(id, Date.now()), env.DB.prepare('SELECT * FROM gifts WHERE campaign = ? ORDER BY at, id LIMIT 1100').bind(id)]);
  if (!c.results.length) refuse(404, 'gone');
  return json({ campaign: shown(c.results[0]), gifts: g.results.map(giftOf), nonce: await issue(env, `gift/${id}`) });
}
/** 공개 목록: 사람이 확인한 실제 보호소의 캠페인만. demo로 만든 것은 링크를 아는 사람에게만 보인다. */
async function list(env) {
  const r = await env.DB.prepare(`${JOIN} WHERE s.status = 'verified' AND s.id <> 'demo' AND c.received < c.goal AND NOT (${GIFTS_OFF}) AND ${LIVE} ORDER BY c.created DESC LIMIT 6`).bind(Date.now()).all();
  return json({ campaigns: r.results.map(shown) });
}

/** 후원. 금액만 받고 수수료, 매칭, 남은 금액은 여기서 계산한다. 매칭 식은 money.js의 matchOf와 같고, 한 거래 안에서 지금의 합계로 계산해 동시에 와도 한도를 넘지 않는다. 후원 자체도 money.js의 maxGift까지만 받는다: RM10 이하이거나, 1센 덜 냈을 때의 순액(?8)이 남은 금액보다 작아야 한다. 넘으면 적지 않고 지금의 한도를 알려 준다. 실제 보호소의 캠페인은 첫 후원부터 기한이 없다(장부가 남는다). */
async function give(req, env, id) {
  const { cents, method, nonce } = await readJson(req);
  if (!Number.isInteger(cents) || amountProblem(cents)) refuse(400, 'amount');
  if (!Object.hasOwn(METHODS, method)) refuse(400, 'method');
  const gift = (await checkNonce(env, `gift/${id}`, nonce)).replace(/[^a-zA-Z0-9]/g, '0'), fee = feeOf(cents, method), net = cents - fee, now = Date.now(), find = () => env.DB.prepare('SELECT * FROM gifts WHERE campaign = ? AND id = ?').bind(id, gift).first();
  let done;
  try {
    done = await env.DB.batch([useNonce(env, nonce),
      env.DB.prepare(`INSERT INTO gifts (campaign, id, at, cents, method, fee, net, match) SELECT c.id, ?1, ?2, ?3, ?4, ?5, ?6, MAX(0, MIN(?3, c.match_limit - c.matched, c.goal - c.received - ?6))
        FROM campaigns c JOIN shelters s ON s.id = c.shelter WHERE c.id = ?7 AND s.status = 'verified' AND c.received < c.goal AND (?3 <= ?9 OR ?8 < c.goal - c.received) AND (c.expires IS NULL OR c.expires > ?2) AND NOT (${GIFTS_OFF})`).bind(gift, now, cents, method, fee, net, id, netOf(cents - 1, method), MIN_CENTS),
      env.DB.prepare("UPDATE campaigns SET matched = matched + g.match, received = received + g.net + g.match, expires = CASE WHEN shelter = 'demo' THEN expires END FROM (SELECT net, match FROM gifts WHERE campaign = ?1 AND id = ?2) AS g WHERE id = ?1").bind(id, gift),
      env.DB.prepare('SELECT * FROM gifts WHERE campaign = ? AND id = ?').bind(id, gift)]);
  } catch (e) { if (wasUsed(e)) refuse(409, 'used', { gift: await find().then((g) => g && giftOf(g)) }); throw e; }
  const row = done[3].results[0]; if (row) return json({ gift: giftOf(row) }, 201);
  const c = await env.DB.prepare(`${JOIN} WHERE c.id = ? AND ${LIVE}`).bind(id, now).first(); // 왜 안 됐는지
  if (!c) refuse(404, 'gone'); if (c.paused) refuse(503, 'gifts-closed'); if (c.status !== 'verified') refuse(403, 'unverified');
  const left = c.goal - c.received; return left <= 0 ? refuse(409, 'done') : refuse(409, 'too-much', { left, method, max: maxGift(left, method) });
}

/** 지우기. 실제 보호소의 장부는 후원이 한 건이라도 있으면 지울 수 없다. 확인과 삭제가 한 거래라, 후원과 동시에 와도 후원이 있는 장부는 남는다.
 *  지울 수 있으면 먼저 사진을 trash에 적고, 딸린 표는 이 요청이 적은 그 줄이 있을 때만 지운다. 없는 번호나 틀린 열쇠로는 아무 줄도 지워지지 않는다. */
async function remove(req, env, id) {
  const owner = await hash((req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')), now = Date.now();
  const [, gone, left] = await env.DB.batch([
    env.DB.prepare("INSERT INTO trash (file, campaign, at) SELECT photos, id, ?3 FROM campaigns WHERE id = ?1 AND owner_hash = ?2 AND (shelter = 'demo' OR NOT EXISTS (SELECT 1 FROM gifts WHERE campaign = ?1))").bind(id, owner, now),
    env.DB.prepare('DELETE FROM campaigns WHERE id = ?1 AND photos IN (SELECT file FROM trash WHERE campaign = ?1 AND at = ?2) RETURNING photos').bind(id, now),
    env.DB.prepare('SELECT 1 FROM campaigns WHERE id = ? AND owner_hash = ?').bind(id, owner),
    ...['gifts', 'registers', 'reports', 'pins'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE campaign = ?1 AND EXISTS (SELECT 1 FROM trash WHERE campaign = ?1 AND at = ?2) AND NOT EXISTS (SELECT 1 FROM campaigns WHERE id = ?1)`).bind(id, now))]);
  if (left.results.length) refuse(409, 'has-gifts');
  if (!gone.results.length) refuse(404, 'gone'); // 열쇠가 틀린 것과 없는 것을 구별해 주지 않는다
  return json({ deleted: true, photos: await sweep(env, [gone.results[0].photos]) ? 'gone' : 'later' });
}
/** 신고. 캠페인 번호, 이유, 시각만 적는다. 한 페이지의 같은 이유는 FEW.reports건까지만 적고 그 뒤에도 같은 답을 준다. 몇 건이 와도 페이지는 그대로다(신고로 남의 페이지를 내리지 못하게). */
async function report(req, env, id) {
  const { reason } = await readJson(req), now = Date.now(); if (typeof reason !== 'string' || !Object.hasOwn(REPORTS, reason)) refuse(400, 'reason');
  const [, c] = await env.DB.batch([env.DB.prepare(`INSERT OR IGNORE INTO reports (campaign, at, reason) SELECT c.id, ?2, ?3 FROM campaigns c WHERE c.id = ?1 AND (c.expires IS NULL OR c.expires > ?2) AND (SELECT COUNT(*) FROM reports WHERE campaign = ?1 AND reason = ?3) < ?4`).bind(id, now, reason, FEW.reports),
    env.DB.prepare(`SELECT 1 FROM campaigns c WHERE c.id = ? AND ${LIVE}`).bind(id, now)]);
  if (!c.results.length) refuse(404, 'gone');
  return json({ reported: true }, 201);
}
/** 새 보호소는 늘 unverified로 시작한다. 확인은 사람이 DB에서 한다(docs/HOSTING.md). 하루(UTC) FEW.shelters곳까지 받고, 확인되지 않은 채 14일이 지나고 페이지가 없으면 청소가 지운다. */
async function shelter(req, env) {
  mayCreate(await room(env).first());
  const { name } = await readJson(req), id = `s${random(9).toLowerCase().replace(/[^a-z0-9]/g, '0')}`, secret = random(24), now = Date.now();
  const made = await env.DB.prepare("INSERT INTO shelters (id, name, status, key_hash, created) SELECT ?1, ?2, 'unverified', ?3, ?4 WHERE (SELECT COUNT(*) FROM shelters WHERE created >= ?5) < ?6 RETURNING id").bind(id, words(name, MAX.shelter, 'name'), await hash(secret), now, now - now % DAY, FEW.shelters).first();
  if (!made) refuse(503, 'today');
  return json({ id, key: secret, status: 'unverified' }, 201);
}
async function photos(env, file) {
  const s = await env.PHOTOS.get(file, 'stream'); if (!s) refuse(404, 'gone');
  return new Response(s, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } });
}

/** 요청 수 제한. 열쇠는 IP이고 저장하지 않는다. 플랫폼이 장소마다 대략 센다. */
async function limit(req, bucket) { if (bucket && !(await bucket.limit({ key: req.headers.get('CF-Connecting-IP') ?? 'none' })).success) refuse(429, 'slow-down'); }

/* 미리보기 잠금: LOCK이 'off'가 아니면 비밀번호를 넣은 브라우저에만 화면, 모델, API를 연다. 이때는 정적 파일도 Worker를 거친다(server/deploy.mjs가 run_worker_first와 함께 켜고 끈다).
   비밀번호는 Worker의 비밀 PREVIEW_PASSWORD에만 있다. 없으면 아무도 못 연다. */
const LOCKED = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
const door = (status, note) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preview</title><style>body{font:18px/1.5 system-ui,sans-serif;color:#14213D;max-width:22rem;margin:18vh auto;padding:0 20px}input,button{font:inherit;box-sizing:border-box;width:100%;min-height:48px;margin-top:8px;padding:0 12px}button{background:#1F3FD6;color:#fff;border:0;font-weight:700}</style><h1>Preview</h1><p>This demo isn’t open yet.</p><form method="post"><label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label><button>Open</button></form><p role="alert">${note}</p></html>`, { status, headers: LOCKED });
/** 통과하면 null. 폼의 action이 비어 있어 주소의 #/c/…가 그대로 남는다(QR로 열어도 그 화면으로 간다). */
async function gate(req, env, url) {
  if (!env.PREVIEW_PASSWORD) return door(503, 'No password has been set.');
  const pass = await hash(`preview|${env.PREVIEW_PASSWORD}`), cookie = /(?:^|;\s*)preview=([\w-]+)/.exec(req.headers.get('Cookie') ?? '')?.[1];
  if (cookie === pass) return null;
  if (req.method !== 'POST' || url.pathname.startsWith('/api/')) return url.pathname.startsWith('/api/') ? json({ error: 'locked' }, 401) : door(401, '');
  await limit(req, env.WRITES); let form; try { form = await body(req, 2000); } catch (e) { if (e instanceof Refuse) return door(413, ''); throw e; }
  const sent = new URLSearchParams(new TextDecoder().decode(form).slice(0, 500)).get('password') ?? '';
  if (await hash(`preview|${sent}`) !== pass) return door(401, 'That isn’t the password.');
  return new Response(null, { status: 303, headers: { Location: url.pathname.replace(/^[/\\]+/, '/'), 'Cache-Control': 'no-store', 'Set-Cookie': `preview=${pass}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax` } });
}
/** 잠근 동안의 정적 파일. _headers는 Worker가 낸 답에 붙지 않으므로 여기서 붙인다. */
async function asset(req, env) {
  const r = await env.ASSETS.fetch(req), out = new Response(r.body, r); for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
  out.headers.set('Cache-Control', 'private, no-cache'); return out;
}

const ROUTES = [
  ['POST', /^\/api\/nonce$/, async (req, env) => { await limit(req, env.WRITES); mayCreate(await room(env).first()); return json({ nonce: await issue(env, 'new') }); }],
  ['GET', /^\/api\/campaigns$/, async (req, env) => { await limit(req, env.READS); return list(env); }],
  ['POST', /^\/api\/campaigns$/, async (req, env, ctx) => { await limit(req, env.WRITES); return create(req, env, ctx); }],
  ['GET', /^\/api\/campaigns\/([a-z0-9]{1,20})$/, async (req, env, ctx, id) => { await limit(req, env.READS); return one(env, id); }],
  ['DELETE', /^\/api\/campaigns\/([a-z0-9]{1,20})$/, async (req, env, ctx, id) => { await limit(req, env.WRITES); return remove(req, env, id); }],
  ['POST', /^\/api\/campaigns\/([a-z0-9]{1,20})\/gifts$/, async (req, env, ctx, id) => { await limit(req, env.GIFTS); return give(req, env, id); }],
  ['POST', /^\/api\/campaigns\/([a-z0-9]{1,20})\/reports$/, async (req, env, ctx, id) => { await limit(req, env.WRITES); return report(req, env, id); }],
  ['GET', /^\/api\/photos\/([\w-]{10,40})$/, async (req, env, ctx, file) => { await limit(req, env.READS); return photos(env, file); }],
  ['POST', /^\/api\/shelters$/, async (req, env) => { await limit(req, env.WRITES); return shelter(req, env); }],
];

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), { pathname } = url;
    try {
      if (env.LOCK !== 'off') { const stop = await gate(req, env, url); if (stop) return stop; if (!pathname.startsWith('/api/')) return await asset(req, env); }
      const hits = ROUTES.map(([m, r, f]) => [m, pathname.match(r), f]).filter(([, x]) => x), hit = hits.find(([m]) => m === req.method);
      if (!hit) refuse(hits.length ? 405 : 404, hits.length ? 'method' : 'not-found');
      return await hit[2](req, env, ctx, ...hit[1].slice(1));
    } catch (e) {
      if (e instanceof Refuse) return json({ error: e.code, ...e.more }, e.status);
      console.error(String(e?.message ?? e)); // 요청 내용이나 IP는 남기지 않는다
      return json({ error: 'busy' }, 503);
    }
  },
  /** 매시간: 고정한 페이지(pins)의 모의 후원을 0으로 되돌린다. 실제 보호소의 장부는 고정돼 있어도 건드리지 않는다. 앞서 지우지 못한 사진(trash)도 다시 지운다.
   *  하루 한 번: 기한이 지난 캠페인과 거기 딸린 것, 쓴 값, 하루 지난 등록의 기기 표시, 14일이 지나도록 확인되지 않고 페이지도 없는 보호소를 지운다. demo의 사진은 KV가 스스로 지운다. 두 예약은 따로 불린다(19:00 UTC에는 둘 다). */
  async scheduled(event, env) {
    if (event.cron !== CRON.daily) {
      const pinned = "(SELECT p.campaign FROM pins p JOIN campaigns c ON c.id = p.campaign WHERE c.shelter = 'demo')";
      await env.DB.batch([env.DB.prepare(`DELETE FROM gifts WHERE campaign IN ${pinned}`), env.DB.prepare(`UPDATE campaigns SET received = 0, matched = 0 WHERE received > 0 AND id IN ${pinned}`)]);
      await sweep(env, (await env.DB.prepare('SELECT file FROM trash ORDER BY at LIMIT 100').all()).results.map((r) => r.file)); return;
    }
    const now = Date.now(), old = '(SELECT id FROM campaigns WHERE expires IS NOT NULL AND expires <= ?)';
    const files = await env.DB.prepare("SELECT photos FROM campaigns WHERE expires IS NOT NULL AND expires <= ? AND shelter <> 'demo'").bind(now).all();
    await Promise.all(files.results.map((r) => env.PHOTOS.delete(r.photos))); // 먼저 지운다. 여기서 멈추면 줄이 남아 내일 다시 한다
    await env.DB.batch([...['gifts', 'registers', 'reports', 'pins'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE campaign IN ${old}`).bind(now)), env.DB.prepare('DELETE FROM campaigns WHERE expires IS NOT NULL AND expires <= ?').bind(now), env.DB.prepare('DELETE FROM nonces WHERE at < ?').bind(now - 2 * NONCE_LIFE), env.DB.prepare('DELETE FROM days WHERE day < ?').bind(today(now - 30 * DAY)),
      env.DB.prepare("UPDATE registers SET device = '', shelter = CASE WHEN shelter LIKE 'demo/%' THEN 'demo' ELSE shelter END WHERE created < ? AND device <> ''").bind(now - DAY),
      env.DB.prepare("DELETE FROM shelters WHERE status = 'unverified' AND id <> 'demo' AND created < ? AND id NOT IN (SELECT shelter FROM campaigns)").bind(now - KEEP_DAYS * DAY)]);
  },
};
