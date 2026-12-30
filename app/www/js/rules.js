// 서버가 받는 것의 한도와 사진 검사. 화면(보내기 전에 맞춘다)과 서버(다시 확인한다)가 같은 파일을 쓴다.
export const KEEP_DAYS = 14, NONCE_LIFE = 2 * 3600_000, PIN_UNTIL = '2027-04-30T23:59:59Z', RECENT = 20; // 닮은 사진은 최근 등록 20건과만 견준다. 무료 플랜의 CPU가 요청당 10ms라서다(results/raw/phase5_live_cpu.json)
/** 예약(UTC). 매시간 고정한 페이지의 모의 후원을 되돌리고, 하루 한 번 청소한다. Worker는 이 글자로 둘을 가른다 */
export const CRON = { hourly: '0 * * * *', daily: '0 19 * * *' };
export const MAX = { photos: 8, photo: 300_000, body: 2_500_000, side: 1080, name: 24, line: 30, label: 28, shelter: 60, dbBytes: 450_000_000 };

/** 하루(UTC)에 새로 받는 양: 건수와 사진 바이트 가운데 먼저 닿는 쪽. 사진은 길게는 16일치가 겹쳐 있으므로(14일 보관, 날짜 걸침, 청소 지연) 16 × 60MB = 960MB로 KV 무료 저장 1GB 안이다. 근거는 docs/HOSTING.md. */
export const DAILY = { campaigns: 100, bytes: 60_000_000 };

/** 보호소는 하루(UTC)에 새로 받는 수, 신고는 한 페이지의 같은 이유를 적는 수. 이만큼이면 사람이 알아차리기에 충분하고, 그 뒤에도 같은 답을 준다 */
export const FEW = { shelters: 20, reports: 20 };

/** 신고의 이유. 여기 있는 것만 받고 자유 입력은 받지 않는다. */
export const REPORTS = { photos: 'It uses someone else’s photos', untrue: 'The story or the request looks false', cruel: 'It shows something cruel or offensive', private: 'It shows someone’s private details', remove: 'I made it, or I’m shown in it, and I want it removed' };

/* 사진. 그림을 푸는 데 필요한 표식만 허용한다: 썸네일 없는 JFIF, Adobe(색 방식), 표(DQT, DHT, DRI), 크기(SOF0~2), 스캔(SOS). 나머지(EXIF, XMP, IPTC, 색 프로필, 주석, 끝 뒤에 붙은 것)는 bareJpeg가 빼고 jpegSize가 거절한다.
   압축된 그림 안에 숨긴 글까지는 모른다. 그림을 풀지는 않는다. */
const starts = (b, i, s) => { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return b[i + s.length] === 0 || s === 'Adobe'; };
/** 허용한 표식인가. b[i]는 0xff, n은 길이 칸의 값(그 두 바이트를 넣어 센다). 길이가 안의 내용과 어긋나면 남는 자리에 다른 글이 들어갈 수 있으므로 함께 본다 */
function allowed(b, i, n) {
  const m = b[i + 1], end = i + 2 + n; let at = i + 4;
  if (m === 0xe0) return n === 16 && starts(b, at, 'JFIF') && !b[at + 12] && !b[at + 13];
  if (m === 0xee) return n === 14 && starts(b, at, 'Adobe');
  if (m === 0xdb) { while (at < end) at += b[at] >> 4 ? 129 : 65; return at === end; }
  if (m === 0xc4) { while (at < end) { let codes = 0; for (let k = 1; k <= 16; k++) codes += b[at + k]; at += 17 + codes; } return at === end; }
  if (m === 0xdd) return n === 4;
  if (m >= 0xc0 && m <= 0xc2) return b[at] === 8 && b[at + 5] >= 1 && b[at + 5] <= 4 && n === 8 + 3 * b[at + 5];
  return m === 0xda && b[at] >= 1 && b[at] <= 4 && n === 6 + 2 * b[at];
}
/** 스캔(압축된 그림) 안에서 다음 표식의 자리. ff00과 재시작 표식(d0~d7)은 스캔의 일부다. 없으면 -1 */
function scanEnd(b, i) { for (; (i = b.indexOf(0xff, i)) >= 0; i += 2) { const m = b[i + 1]; if (m !== 0 && !(m >= 0xd0 && m <= 0xd7)) return i; } return -1; }

/** 사진의 크기. 허용한 표식만 있고 끝까지 온 JPEG이 아니면 null. next: 스캔 안에서 다음 표식을 찾는 함수(서버는 WebAssembly를 준다) */
export function jpegSize(b, next = (i) => scanEnd(b, i)) {
  if (b.length < 100 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let size = null, scans = 0;
  for (let i = 2, parts = 0; i >= 0 && i + 1 < b.length;) {
    if (b[i] !== 0xff) return null;
    if (++parts > 500) return null; // 정상 사진은 수십 개다. 잘게 쪼개 CPU를 쓰게 하지 못한다
    const m = b[i + 1]; if (m === 0xd9) return scans && i + 2 === b.length ? size : null;
    const n = b[i + 2] * 256 + b[i + 3]; if (!(n >= 2 && i + 2 + n <= b.length) || !allowed(b, i, n)) return null;
    if (m >= 0xc0 && m <= 0xc2) { if (size) return null; size = { height: b[i + 5] * 256 + b[i + 6], width: b[i + 7] * 256 + b[i + 8] }; }
    i += 2 + n; if (m === 0xda) { if (!size) return null; scans++; i = next(i); }
  }
  return null;
}
const JFIF = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), ADOBE = [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0];
/** 허용한 것만 남긴 JPEG. 브라우저에 따라 canvas가 만든 파일에도 EXIF나 색 프로필이 붙는다. JFIF의 썸네일은 빼고, 표식 앞의 채움(ff)과 끝 뒤에 붙은 것도 뺀다. 모르는 꼴이면 읽은 데까지만 두고, 받을지는 jpegSize가 정한다. */
export function bareJpeg(b) {
  const keep = [b.subarray(0, 2)];
  for (let i = 2; i >= 0 && i + 1 < b.length;) {
    if (b[i] !== 0xff || b[i + 1] === 0xff) { i++; continue; } // 채움
    const m = b[i + 1]; if (m === 0xd9) { keep.push(b.subarray(i, i + 2)); break; }
    const n = b[i + 2] * 256 + b[i + 3], end = i + 2 + n; if (!(n >= 2 && end <= b.length)) break;
    if (m === 0xe0) { if (starts(b, i + 4, 'JFIF')) keep.push(JFIF); } else if (m === 0xee) { if (n >= 14 && starts(b, i + 4, 'Adobe')) keep.push(new Uint8Array([...ADOBE, b[i + 15]])); } // 머리는 늘 같은 값으로 새로 쓰고, Adobe는 색 방식 한 바이트만 옮긴다
    else if (allowed(b, i, n)) keep.push(b.subarray(i, end));
    i = end; if (m === 0xda) { const next = scanEnd(b, end); keep.push(b.subarray(end, next < 0 ? b.length : next)); i = next; }
  }
  const out = new Uint8Array(keep.reduce((a, x) => a + x.length, 0)); let at = 0; for (const x of keep) { out.set(x, at); at += x.length; }
  return out;
}
