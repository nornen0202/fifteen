// 서버 시험이 함께 쓰는 것: 요청 보내기, 겉모양만 갖춘 JPEG, 가짜 임베딩, 만들기 요청 한 건.
export const IP = '203.0.113.77', letters = 'abcdefghijkmnpqrstuvwxyz23456789', id = (n = 8) => Array.from({ length: n }, () => letters[Math.floor(Math.random() * 32)]).join('');
export const seg = (m, data) => [0xff, m, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
/** 겉모양만 갖춘 JPEG. 서버는 그림을 풀지 않는다(진짜 사진은 화면 시험이 올린다) */
export const jpeg = (width = 1080, height = 810, size = 500, extra = []) => { const head = [0xff, 0xd8, ...extra, ...seg(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0])], u = new Uint8Array(Math.max(size, head.length + 2)); u.set(head); u.set([0xff, 0xd9], u.length - 2); return u; };
export const vector = (seed) => { let s = seed * 2654435761 >>> 0; const v = Float32Array.from({ length: 1280 }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; }), n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)); return v.map((x) => x / n); };
let made = 0;

/** fresh: 만들기마다 하루 상한을 비운다(상한이 아닌 것을 보는 시험은 하루 100건을 넘긴다) */
export function client(w, { fresh = false } = {}) {
  const ask = async (path, { method = 'GET', body, headers = {}, on = w } = {}) => { const r = await on.mf.dispatchFetch(`http://x/api/${path}`, { method, body, headers: { 'CF-Connecting-IP': IP, ...headers } }), b = Buffer.from(await r.arrayBuffer()); let x = null; try { x = JSON.parse(b); } catch { /* 사진 */ } return { status: r.status, x, b, headers: r.headers }; };
  const post = (path, data) => ask(path, { method: 'POST', body: JSON.stringify(data) });
  async function draft(more = {}, { photos = [jpeg()], vectors = photos.map((_, i) => vector(++made * 100 + i)), shape = {} } = {}) {
    if (fresh) await w.db.prepare('DELETE FROM days').run();
    const c = { id: id(), nonce: (await ask('nonce', { method: 'POST' })).x.nonce, owner: id(32), device: id(16), name: 'Oyen', captions: ['Found behind a kopitiam'], need: { label: 'Vaccination', cents: 5000 }, stats: { name: { chars: 30, ms: 9000 + made * 7, pasted: false } }, photos: photos.map((p) => ({ size: p.length, mode: 'pan', focus: { x: 0.5, y: 0.4 }, ...shape })), ...more };
    const h = Buffer.from(JSON.stringify(c)), n = Buffer.alloc(4); n.writeUInt32LE(h.length);
    return { c, body: Buffer.concat([n, h, ...photos, ...vectors.map((v) => Buffer.from(v.buffer))]) };
  }
  const send = async (...a) => { const d = await draft(...a), r = await ask('campaigns', { method: 'POST', body: d.body }); return { ...r, c: d.c, body: d.body }; };
  const see = async (key) => (await ask(`campaigns/${key}`)).x;
  const give = async (key, cents, method = 'ewallet', nonce) => post(`campaigns/${key}/gifts`, { cents, method, nonce: nonce ?? (await see(key)).nonce });
  return { ask, post, draft, send, see, give };
}
