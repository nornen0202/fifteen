// 서버에 묻는 창구. store.js만 쓴다. 실패는 화면에 그대로 보여 줄 수 있는 영어 문장과 code를 가진 Error로 바꾼다.
import { tooMuch } from './money.js';
import { MAX, bareJpeg } from './rules.js';

const SAY = {
  offline: 'We can’t reach Fifteen right now. Check your connection, then try again.',
  busy: 'Fifteen isn’t responding right now. Try again in a minute.',
  'slow-down': 'That was a lot of requests in a short time. Wait a minute, then try again.',
  full: 'Fifteen has no room for new campaigns right now. Try again tomorrow.',
  today: 'This demo has taken all the new giving pages it can for today. It takes more after midnight UTC.', 'make-closed': 'New giving pages are switched off for now.', 'gifts-closed': 'Gifts are switched off for now.', locked: 'This preview is locked. Reload the page and enter the password.',
  gone: 'This campaign isn’t online any more.', done: 'This need was paid for a moment ago, so no more gifts are needed.', 'too-much': (m) => tooMuch(m.left, m.method), taken: 'The page for this reel already has gifts, so it can’t be replaced.',
  'has-gifts': 'This page has gifts now, so its ledger stays public and the page can’t be deleted.',
  unverified: 'This shelter hasn’t been confirmed yet, so it can’t receive gifts.', used: 'This was already sent.',
  'photo-size': 'One of the photos was too large to send.', 'photo-type': 'One of the photos couldn’t be sent.',
  name: 'The name has characters we can’t accept. Type it again instead of pasting it.', caption: 'One of the lines has characters we can’t accept. Type it again instead of pasting it.', label: 'The need has characters we can’t accept. Type it again instead of pasting it.',
};
const words = (code, more) => (typeof SAY[code] === 'function' ? SAY[code](more) : SAY[code]);
export const trouble = (code, more = {}) => Object.assign(new Error(words(code, more) ?? 'Fifteen couldn’t accept this. Reload the page, then try again.'), { code, more });

export async function call(path, { method = 'GET', data, body, key, wait = 15_000 } = {}) {
  let r;
  try { r = await fetch(`/api/${path}`, { method, body: body ?? (data && JSON.stringify(data)), headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(wait), cache: 'no-store' }); } catch { throw trouble('offline'); }
  if (r.ok && r.headers.get('Content-Type') === 'application/octet-stream') return r.arrayBuffer().catch(() => { throw trouble('offline'); });
  const x = await r.json().catch(() => null);
  if (r.ok && x) return x;
  throw x?.error ? trouble(x.error, x) : trouble(r.status === 429 ? 'slow-down' : 'busy'); // 우리 서버의 답이 아니면(한도 초과 화면 등) 잠시 뒤 다시
}

/** 올릴 사본: 긴 변 1,080px 이하, 300KB 이하의 JPEG. 다시 그리므로 원본의 위치 정보 같은 것은 남지 않는다. */
async function smaller(blob) {
  const b = await createImageBitmap(blob), s = Math.min(1, MAX.side / Math.max(b.width, b.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b.width * s)); c.height = Math.max(1, Math.round(b.height * s));
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close();
  for (const q of [0.82, 0.7, 0.55, 0.4, 0.25]) { const out = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)), u = out && bareJpeg(new Uint8Array(await out.arrayBuffer())); if (u && u.length <= MAX.photo) return u; }
  throw trouble('photo-size');
}
/** 만들기 요청의 몸통: [머리글 길이][머리글 JSON][사진들][임베딩들] */
export async function pack(head, photos) {
  const jpegs = []; for (const p of photos) jpegs.push(await smaller(p.blob));
  const vectors = photos.filter((p) => p.embedding && !p.sample).map((p) => p.embedding);
  const h = new TextEncoder().encode(JSON.stringify({ ...head, photos: photos.map((p, i) => ({ size: jpegs[i].length, mode: p.mode, focus: p.focus })) })), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, h.length, true);
  return new Blob([n, h, ...jpegs, ...vectors]);
}
