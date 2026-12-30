// 임베딩을 바이트로. 브라우저가 보내는 것은 float32이고, 서버에 저장하는 것은 int8이다(벡터마다 배율 float32 하나와 정수 1,280개).
// 무료 플랜의 CPU가 요청당 10ms라 저장을 줄이고, 견주기는 WebAssembly로 한다(JS의 반복문은 요청이 뜸할 때 느리다). 내적의 차이는 최대 0.0023이고, 문턱에서 0.003 넘게 떨어진 쌍의 판정은 바뀌지 않았다(results/raw/phase5_stored_vectors.json).
import { MAX, jpegSize } from '../www/js/rules.js';

const DIM = 1280, WIDE = DIM * 4, SMALL = 4 + DIM;

/** float32 바이트 → 길이 1,280의 임베딩들. 길이가 안 맞으면 null */
export function split(u) { if (u.byteLength % WIDE) return null; const f = u.byteOffset % 4 ? new Float32Array(u.slice().buffer) : new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); return Array.from({ length: f.length / DIM }, (_, i) => f.subarray(i * DIM, (i + 1) * DIM)); }

/** 임베딩들 → 저장할 바이트. 배율은 가장 큰 절댓값 / 127 */
export function shrink(vs) {
  const u = new Uint8Array(vs.length * SMALL);
  vs.forEach((v, i) => {
    let top = 0; for (let k = 0; k < DIM; k++) { const x = Math.abs(v[k]); if (x > top) top = x; }
    const head = new Float32Array(u.buffer, i * SMALL, 1), q = new Int8Array(u.buffer, i * SMALL + 4, DIM); head[0] = top / 127;
    const scale = head[0]; if (scale) for (let k = 0; k < DIM; k++) q[k] = Math.round(v[k] / scale);
  });
  return u;
}

/** 저장한 바이트 → int8 바이트. 줄이기 전에 저장한 float32 줄은 여기서 줄인다. 두 길이가 겹치려면 벡터가 1,280개여야 해서 길이만으로 갈린다. 모르는 길이면 null */
export function small(u) { if (!(u.byteLength % SMALL)) return u; const vs = split(u); return vs && shrink(vs); }

/** 사진 견주기와 표식 찾기. module은 similar.wat을 옮긴 WebAssembly다. 둘은 같은 메모리를 번갈아 쓴다: 부를 때마다 처음부터 다시 채운다. 한 사진이 앞선 사진들 가운데 하나라도 문턱 이상이면 닮은 것으로 세는 것은 guard.js와 같다. */
export function comparer(module, limit) {
  const x = new WebAssembly.Instance(module).exports, bytes = new Uint8Array(x.memory.buffer), floats = new Float32Array(x.memory.buffer), MOST = 8, OLD = MOST * WIDE;
  const put = (vs) => { if (vs.length > MOST) throw new Error('사진은 8장까지다'); vs.forEach((v, i) => floats.set(v, i * DIM)); };
  const all = {
    /** 사진 한 장(300KB 이하)에서 다음 표식을 찾는 함수. rules.js의 jpegSize에 넘긴다. 다음 사진을 넣으면 앞의 것은 쓰지 못한다 */
    marks(b) { bytes.set(b); return (i) => x.marker(i, b.length); },
    /** 모두 길이가 1인가 */
    unit(vs) { put(vs); return vs.every((_, i) => Math.abs(x.squares(i * WIDE) - 1) < 0.01); },
    /** vs 가운데 olds(저장한 바이트들)와 닮은 것의 수 */
    like(vs, olds) {
      put(vs); let hit = 0;
      for (const u of olds) for (let at = 0; at < u.byteLength; at += MOST * SMALL) { const part = u.subarray(at, at + MOST * SMALL); bytes.set(part, OLD); hit |= x.near(0, vs.length, OLD, part.byteLength / SMALL, limit); }
      return vs.filter((_, i) => hit >> i & 1).length;
    },
  };
  // 빈 사진을 한 번 훑어 둔다. 막 켠 서버의 첫 만들기가 코드를 옮기는 시간까지 쓰지 않게(results/raw/phase5_photo_scan.json)
  const blank = new Uint8Array(MAX.photo); blank.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 9, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]); blank.set([0xff, 0xd9], MAX.photo - 2); jpegSize(blank, all.marks(blank));
  return all;
}
