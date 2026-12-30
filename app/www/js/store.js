// 저장소. 화면은 이 파일의 store만 부르고, 무엇이 어디에 있는지는 모른다. 모양은 docs/APP.md에 있다.
// 서버: 캠페인의 글과 작은 사진, 후원과 장부, 등록 확인. 이 브라우저: 영상, 지우는 열쇠, 반려동물 영상, 기록, 예시(Kopi)의 후원.
import { call, pack, trouble } from './api.js';
import { METHODS, amountProblem, feeOf, ledger, matchOf, maxGift } from './money.js';
import { KEEP_DAYS } from './rules.js';
import { seed } from './seed.js';

export const SHELTER = { id: 'demo', name: 'Demo shelter' };
const NAME = 'fifteen', id = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const opened = performance.now();
let db;

const wait = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open() {
  return db ??= new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 2);
    r.onupgradeneeded = ({ oldVersion }) => { const d = r.result; d.createObjectStore('pets', { keyPath: 'id' }); if (oldVersion) return; d.createObjectStore('campaigns', { keyPath: 'id' }); d.createObjectStore('gifts', { keyPath: 'id' }).createIndex('campaign', 'campaign'); d.createObjectStore('events', { autoIncrement: true }); d.createObjectStore('nonces', { keyPath: 'nonce' }); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null; }; ok(r.result); }; r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked'));
  });
}
/** 쓰기는 거래가 끝까지 간 뒤에 성공으로 친다(저장 공간 부족은 끝에서야 드러날 수 있다) */
async function change(table, f) {
  const t = (await open()).transaction(table, 'readwrite'), done = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.error ?? new Error('aborted')); });
  const r = f(t.objectStore(table)); r.onerror = () => {}; await done;
}
const write = (table, value) => change(table, (s) => s.put(value));
// 일부 임시 저장소는 Blob만 거절한다. 그 경우에만 거래 밖에서 바이트로 바꿔 다시 쓴다.
async function writeMedia(table, value) {
  try { return await write(table, value); } catch (e) {
    if (e.name !== 'UnknownError' && e.name !== 'DataCloneError') throw e;
  }
  const packFile = async (b) => ({ bytes: await b.arrayBuffer(), type: b.type });
  const copy = { ...value, photos: [] };
  for (const p of value.photos) copy.photos.push({ ...p, blob: await packFile(p.blob) });
  if (value.video) copy.video = await packFile(value.video);
  if (value.card) copy.card = await packFile(value.card);
  if (value.full?.video) copy.full = { ...value.full, video: await packFile(value.full.video) };
  await write(table, copy);
}
function unpackMedia(c) {
  if (!c) return c;
  const file = (b) => b?.bytes instanceof ArrayBuffer ? new Blob([b.bytes], { type: b.type }) : b;
  for (const p of c.photos) p.blob = file(p.blob);
  if (c.video) c.video = file(c.video);
  if (c.card) c.card = file(c.card);
  if (c.full?.video) c.full.video = file(c.full.video);
  return c;
}
async function read(table, f) {
  const result = await wait(f((await open()).transaction(table).objectStore(table)));
  if (table !== 'campaigns' && table !== 'pets') return result;
  return Array.isArray(result) ? result.map(unpackMedia) : unpackMedia(result);
}

// 이 브라우저에 저장하지 못한 것. 탭을 닫으면 사라진다.
const memory = { campaigns: new Map(), gifts: [], pets: new Map() };

function deviceKey() {
  try { let k = localStorage.getItem('device_key'); if (!k) localStorage.setItem('device_key', k = id(16)); return k; } catch { return deviceKey.temp ??= id(16); }
}

/* 서버에 있는 캠페인. 한 화면이 캠페인과 후원을 따로 물어도 요청은 한 번만 가도록 잠깐 기억한다. */
const files = new Map(), seen = new Map(), owners = new Map(), nonces = new WeakMap(), tickets = new Map(); let spare = null; // tickets: 캠페인마다 아직 쓰지 않은 후원 nonce, spare: ready()가 미리 받아 둔 만들기 nonce
function look(key) {
  const old = seen.get(key); if (old && performance.now() - old.at < 5000) return old.answer;
  const answer = call(`campaigns/${key}`); seen.set(key, { at: performance.now(), answer }); answer.then((r) => { if (!tickets.has(key)) tickets.set(key, r.nonce); }, () => seen.delete(key));
  return answer;
}
const kept = async (key) => memory.campaigns.get(key) ?? await read('campaigns', (s) => s.get(key)).catch(() => undefined);
const keptAll = async () => { const saved = await read('campaigns', (s) => s.getAll()).catch(() => []); return [...memory.campaigns.values(), ...saved.filter((c) => !memory.campaigns.has(c.id))].sort((a, b) => b.at - a.at); };
/** 서버의 캠페인에 사진을 붙인다. 내가 만든 것이면 이 브라우저의 원본과 영상을 쓴다. bare면 사진을 받지 않는다. */
async function whole(c, mine, bare) {
  if (mine) return { ...c, state: 'live', mine: true, photos: mine.photos, review: mine.review, checks: mine.checks, video: mine.video };
  if (bare) return { ...c, state: 'live', mine: false, review: [], video: null, photos: [] };
  // 사진 묶음은 바뀌지 않는다(바꾸면 이름이 달라진다). 한 번 받은 것은 이 탭에서 다시 받지 않는다
  if (!files.has(c.file)) { const got = call(`photos/${c.file}`, { wait: 60_000 }); files.set(c.file, got); got.catch(() => files.delete(c.file)); }
  const all = await files.get(c.file); let at = 0;
  return { ...c, state: 'live', mine: false, review: [], video: null, photos: c.photos.map((p) => ({ mode: p.mode, focus: p.focus ?? null, blob: new Blob([all.slice(at, at += p.size)], { type: 'image/jpeg' }) })) };
}
const localGifts = async (campaign) => [...await read('gifts', (s) => s.index('campaign').getAll(campaign)).catch(() => []), ...memory.gifts.filter((g) => g.campaign === campaign)];

export const store = {
  newId: () => id(),
  keepDays: KEEP_DAYS,

  /** 이 브라우저에서 만든 것. 최신 것부터. 서버에 묻지 않는다. */
  mine: keptAll,
  /** 지금 도울 수 있는 캠페인: 내가 만든 것(최근 6개), 확인된 보호소의 공개 목록, 예시. 서버가 없으면 예시만 */
  async campaigns() {
    const mine = (await keptAll()).slice(0, 6), [own, open] = await Promise.all([Promise.all(mine.map((c) => this.campaign(c.id).catch(() => null))), call('campaigns').then((r) => r.campaigns).catch(() => [])]);
    const others = await Promise.all(open.filter((c) => !mine.some((m) => m.id === c.id)).map((c) => whole(c).catch(() => null)));
    return [...own.filter((c) => c?.state === 'live' && c.open && !c.paused), ...others.filter(Boolean), await seed.campaign()];
  },
  /**
   * 캠페인 하나. 없으면 null, 서버에 닿지 못하면 code가 있는 오류.
   * state: 'live'(열려 있음), 'ended'(기한이 지났거나 지운 내 것), 'unsent'(아직 올리지 못한 내 것), 'offline'(지금 서버에 닿지 못하는 내 것). 뒤 셋은 이 브라우저의 사본이다.
   * bare: 사진 없이 받는다. 사람이 사진만 내린 실제 보호소의 장부도 열린다.
   */
  async campaign(key, { bare = false } = {}) {
    if (key === seed.id) return { ...await seed.campaign(), state: 'live', open: true };
    const mine = await kept(key); if (mine && !mine.sent) return { ...mine, state: 'unsent', mine: true };
    try { return await whole((await look(key)).campaign, mine, bare); } catch (e) {
      if (e.code === 'gone') return mine ? { ...mine, state: 'ended', mine: true } : null;
      if (mine) return { ...mine, state: 'offline', mine: true, trouble: e.message };
      throw e;
    }
  },
  /** 지금 후원 화면을 새로 올릴 수 있는지 영상을 만들기 전에 묻는다. 안 되면 code가 있는 오류. 받은 값은 다음 register가 쓴다. */
  async ready() { spare = null; spare = { nonce: (await call('nonce', { method: 'POST', wait: 10_000 })).nonce, at: Date.now() }; },
  /** 서버에 올리고 자동 등록 확인을 받는다. 되면 캠페인에 at, expires, similar와 checks(만든 사람에게만 오는 사유)가 채워진다. 응답을 잃고 다시 보내도 두 번 만들어지지 않는다. */
  async register(c) {
    const owner = c.owner ?? owners.get(c.id) ?? (await kept(c.id))?.owner ?? id(32); owners.set(c.id, owner); c.owner = owner;
    const send = async () => {
      if (!nonces.has(c)) { const got = spare && Date.now() - spare.at < 3600_000 ? spare : await call('nonce', { method: 'POST' }); spare = null; nonces.set(c, got.nonce); }
      const nonce = nonces.get(c), body = await pack({ id: c.id, nonce, owner, device: deviceKey(), shelter: c.shelter.id, name: c.name, captions: c.captions, need: c.need, stats: c.stats }, c.photos);
      try { return { nonce, ...await call('campaigns', { method: 'POST', body, wait: 60_000 }) }; } catch (e) { if (e.code === 'used' && e.more.reasons) return { nonce, ...e.more }; if (e.code !== 'offline' && e.code !== 'busy') nonces.delete(c); throw e; }
    };
    const r = await send().catch((e) => { if (e.code === 'stale') return send(); throw e; });
    Object.assign(c, { sent: true, at: r.at, expires: r.expires, checks: r.reasons, similar: r.similar }); seen.delete(c.id);
    await this.log('register', { campaign: c.id, server_time: r.at, nonce: r.nonce, photo_hash: c.photos.map((p) => p.hash), photo_embedding: c.photos.map((p) => p.embedding), input_stats: c.stats });
    return c;
  },
  /** 영상과 지우는 열쇠를 이 브라우저에 남긴다. 'full': 모두, 'no-video': 공간이 모자라 영상은 빼고, 'tab': 저장하지 못해 이 탭에만 */
  async saveCampaign(c) {
    c.owner ??= owners.get(c.id) ?? (await kept(c.id))?.owner; // 다시 만들었지만 올리지 못했을 때도 앞서 올린 것의 지우는 열쇠를 잃지 않는다
    try { await writeMedia('campaigns', c); memory.campaigns.delete(c.id); return 'full'; } catch { /* 아래로 */ }
    if (c.video) try { await writeMedia('campaigns', { ...c, video: null }); memory.campaigns.set(c.id, c); return 'no-video'; } catch { /* 아래로 */ }
    memory.campaigns.set(c.id, c);
    return 'tab';
  },
  /** 내가 만든 캠페인을 서버와 이 브라우저에서 지운다. 서버에 닿지 못하거나 서버가 거절하면(실제 보호소의 장부에 후원이 있을 때) 아무것도 지우지 않고 오류를 낸다. 서버의 사진이 아직 남았으면(곧 다시 지운다) 'later'를 준다. */
  async remove(key) {
    const c = await kept(key); if (!c) return;
    const r = c.sent && await call(`campaigns/${key}`, { method: 'DELETE', key: c.owner }).catch((e) => { if (e.code !== 'gone') throw e; });
    seen.delete(key); memory.campaigns.delete(key); await change('campaigns', (s) => s.delete(key)).catch(() => {});
    return r?.photos;
  },

  /** 신고. 고른 이유만 보낸다. 페이지는 그대로 있다. */
  report: (campaign, reason) => call(`campaigns/${campaign}/reports`, { method: 'POST', data: { reason } }),

  gifts: async (campaign) => (campaign === seed.id ? [...seed.gifts, ...await localGifts(campaign)] : (await look(campaign)).gifts),
  /**
   * 모의 후원 한 건과 후원사 매칭. 카드 번호나 이름은 받지도 저장하지도 않는다. pet은 이 후원으로 여는 반려동물 영상의 id이고 이 브라우저에만 남긴다.
   * 수수료와 매칭은 서버가 계산하고, 지금 받을 수 있는 한도(maxGift)를 넘으면 적지 않고 거절한다(code: 'too-much'). 예시(Kopi)만 이 브라우저 안의 거래로 계산한다. saved가 false면 탭을 닫을 때 사라진다.
   */
  async give(campaign, cents, method, pet = null) {
    if (!METHODS[method] || amountProblem(cents)) throw new Error('invalid gift');
    if (campaign === seed.id) return this.giveExample(cents, method, pet);
    const forget = () => { seen.delete(campaign); tickets.delete(campaign); };
    const send = async () => { if (!tickets.has(campaign)) await look(campaign); return call(`campaigns/${campaign}/gifts`, { method: 'POST', data: { cents, method, nonce: tickets.get(campaign) } }); };
    const again = (e) => { if (e.code === 'used' && e.more.gift) return e.more; if (e.code !== 'stale' && e.code !== 'used') throw e; forget(); return send(); };
    // 닿지 못했으면 같은 nonce로 다시 보낸다. 서버가 이미 받았다면 그 후원을 그대로 돌려주므로 두 번 내지 않는다
    const { gift } = await send().catch(again).catch((e) => { if (e.code !== 'offline' && e.code !== 'busy') forget(); throw e; });
    forget();
    if (pet) { const g = { ...gift, pet }; await write('gifts', g).catch(() => memory.gifts.push(g)); }
    return { gift, saved: true };
  },
  async giveExample(cents, method, pet) {
    const campaign = seed.id, c = await seed.campaign(), fee = feeOf(cents, method), g = { id: id(12), campaign, at: Date.now(), cents, method, fee, net: cents - fee, match: 0, simulated: true, ...(pet ? { pet } : {}) };
    const settle = (saved) => {
      const book = ledger(c.need.cents, [...seed.gifts, ...saved, ...memory.gifts.filter((x) => x.campaign === campaign)], c.match.limit);
      if (book.done) throw trouble('done'); if (cents > maxGift(book.left, method)) throw trouble('too-much', { left: book.left, method });
      g.match = matchOf(book, cents, method); return g;
    };
    let refused;
    try {
      const t = (await open()).transaction('gifts', 'readwrite'), done = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.error ?? new Error('aborted')); }), s = t.objectStore('gifts');
      const all = s.index('campaign').getAll(campaign); all.onsuccess = () => { try { s.put(settle(all.result)).onerror = () => {}; } catch (e) { refused = e; t.abort(); } };
      await done; return { gift: g, saved: true };
    } catch { if (refused?.code) throw refused; settle(await read('gifts', (s) => s.index('campaign').getAll(campaign)).catch(() => [])); memory.gifts.push(g); return { gift: g, saved: false }; }
  },

  /** 반려동물 영상. 공간이 모자라면 큰 것부터 빼고 저장하고, 빠진 것은 이 탭에만 둔다. 서버에는 올리지 않는다. */
  async savePet(p) {
    for (const [name, x] of [['full', p], ['part', { ...p, full: null }], ['part', { ...p, full: null, video: null }]]) try { await writeMedia('pets', x); name === 'full' ? memory.pets.delete(p.id) : memory.pets.set(p.id, p); return name; } catch { /* 다음으로 */ }
    memory.pets.set(p.id, p); return 'tab';
  },
  pet: async (key) => memory.pets.get(key) ?? await read('pets', (s) => s.get(key)).catch(() => undefined) ?? null,
  async pets() {
    const saved = await read('pets', (s) => s.getAll()).catch(() => []);
    return [...memory.pets.values(), ...saved.filter((p) => !memory.pets.has(p.id))].sort((a, b) => b.at - a.at);
  },
  /** 이 영상을 위해 낸 후원. 있으면 전체판이 열린다. 브라우저 안의 표시라 우회할 수 있다(docs/APP.md). */
  async giftFor(pet) {
    const saved = await read('gifts', (s) => s.getAll()).catch(() => []);
    return [...saved, ...memory.gifts].find((g) => g.pet === pet) ?? null;
  },

  /** 기록. 이 브라우저에만 남는다. 글자 내용, 사진, 이름은 넣지 않는다. 저장하지 못해도 화면은 계속 간다. */
  async log(event, more = {}) {
    const row = { event, t_ms: Math.round(performance.now() - opened), server_time: null, device_key: deviceKey(), shelter_id: SHELTER.id, photo_hash: null, photo_embedding: null, input_stats: null, nonce: null, ...more };
    try { await write('events', row); } catch { /* 기록은 버려도 된다 */ }
  },
  events: () => read('events', (s) => s.getAll()),
};
