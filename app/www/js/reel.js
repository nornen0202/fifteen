// 15초 영상의 화면. 프레임 번호만으로 그림이 정해지므로 미리 보기, 영상, 카드가 같은 코드를 쓴다.
export const W = 720, H = 1280, FPS = 30, FRAMES = 450, END = 96, STORY = FRAMES - END;
const INK = '#14213D', BLUE = '#1F3FD6', YELLOW = '#FFD02E', PAPER = '#FFFFFF';
const LEFT = 48, RIGHT = 612, SAFE = RIGHT - LEFT; // 오른쪽 108px은 세로 영상 앱의 단추 자리
const DISPLAY = 'Gabarito, "Hanken Grotesk", system-ui, sans-serif', TEXT = '"Hanken Grotesk", system-ui, sans-serif';
export const MODES = ['pan', 'fill', 'whole'];
export const defaultMode = (w, h) => (w / h <= 0.8 ? 'fill' : 'pan');
export const CENTER = { x: 0.5, y: 0.42 };
const MIN_SHOTS = 4, COVER_MAX = 72, SNAP = 9;

/** 사진 목록 → 장면 목록. 사진마다 한 장면이고, 네 장이 안 되면 초점을 더 가까이 본 장면으로 채운다. */
export function plan(reel) {
  let shots = reel.photos.map((p, i) => ({ i, kind: MODES.includes(p.mode) ? p.mode : defaultMode(p.width, p.height) })); // 정하지 않았거나 예전 이름이면 기본값
  for (let k = 0, n = shots.length; shots.length < MIN_SHOTS; k++) shots.push({ ...shots[k % n], again: 1 + Math.floor(k / n) });
  const weight = (k) => [1.15, 0.9, 1][k % 3], rest = shots.reduce((a, _, k) => a + (k ? weight(k) : 0), 0);
  const cover = Math.min(COVER_MAX, Math.round(STORY * 1.6 / (rest + 1.6))); // 표지가 길면 문구를 읽을 시간이 모자란다
  let from = 0, sum = 0;
  shots = shots.map((s, k) => {
    sum += k ? weight(k) : 0;
    const to = Math.round(cover + (STORY - cover) * sum / rest), shot = { ...s, from, len: to - from, move: k % 4, enter: k === 0 || s.again ? 'cut' : ['cut', 'push', 'cut', 'wipe'][s.i % 4] };
    from = to;
    return shot;
  });
  // 자막은 표지 장면 다음부터 고르게 나눈다. 장면이 바뀌는 때가 바로 옆(0.3초)이면 거기에 맞춘다
  const lines = reel.captions.filter(Boolean), start = shots[0].len, cuts = [...shots.slice(1).map((s) => s.from), STORY];
  const near = (t) => cuts.find((c) => Math.abs(c - t) <= SNAP) ?? Math.round(t);
  const at = lines.map((_, k) => (k ? near(start + (STORY - start) * k / lines.length) : start));
  return { shots, lines: lines.map((text, k) => ({ text, from: at[k], to: at[k + 1] ?? STORY })) };
}

const out = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 화면(x, y, w, h)을 사진으로 채운다. 초점이 가운데 오게 하되 빈 곳이 생기지 않게 한다. */
export function fillRect(g, p, focus, zoom, x, y, w, h) {
  const s = Math.max(w / p.width, h / p.height) * zoom, f = focus ?? CENTER, pw = p.width * s, ph = p.height * s;
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.drawImage(p.image, x + clamp(w / 2 - f.x * pw, w - pw, 0), y + clamp(h / 2 - f.y * ph, h - ph, 0), pw, ph);
  g.restore();
}

/** 사진 전체가 보이는 자리 */
export function wholeRect(p, low = false) {
  const s = Math.min(W / p.width, 860 / p.height), w = p.width * s, h = p.height * s;
  return [(W - w) / 2, Math.max(0, (low ? 560 : 470) - h / 2), w, h];
}

/** 가로 사진 위를 지나는 세로 창. 사진 폭의 절반쯤이 보이게 높이를 정하되 바탕이 화면의 5분의 1을 넘지 않게 한다. */
export const panRect = (p) => [0, 0, W, Math.round(clamp(W * p.height / p.width / 0.52, H * 0.8, H))];

/** 창을 초점에서 옆으로 밀어 둔 값(0이면 초점). 남은 자리가 넓은 쪽에서 창 폭 절반의 reach배만큼 들어와 장면의 3분의 2쯤에서 멈춘다. */
export function panFocus(p, zoom, t, reach) {
  const [, , w, h] = panRect(p), s = Math.max(w / p.width, h / p.height) * zoom, half = w / 2 / (p.width * s), f = p.focus ?? CENTER, x = clamp(f.x, half, 1 - half);
  const left = x - half, right = 1 - half - x, side = left > right ? -1 : 1, go = Math.min(Math.max(left, right), half * reach), k = Math.min(1, t / 0.66);
  return { x: x + side * go * (1 - k * k * (3 - 2 * k)), y: f.y };
}

function shotAt(g, reel, s, t) {
  const p = reel.photos[s.i], m = s.move;
  if (s.kind === 'whole') {
    g.fillStyle = BLUE; g.fillRect(0, 0, W, H);
    const [x, y, w, h] = wholeRect(p, (s.i + (s.again ?? 0)) % 2 === 1);
    fillRect(g, p, p.focus, s.again ? 1.14 - 0.06 * t : 1 + 0.03 * t, x, y, w, h);
  } else if (s.kind === 'pan' && !s.again) {
    const r = panRect(p), zoom = 1 + 0.04 * t;
    if (r[3] < H) { g.fillStyle = BLUE; g.fillRect(0, 0, W, H); }
    fillRect(g, p, panFocus(p, zoom, t, s.from && !p.focus?.auto ? 0.3 : 0.2), zoom, ...r) /* 첫 화면부터 동물의 대부분이 보이게 조금만 움직인다. 모델이 고른 초점은 0.2, 나머지는 0.3. 개발 사진 100장에서 정했다(results/phase5-framing.md) */;
  } else {
    const f = p.focus ?? CENTER, z = s.again ? 1.4 : 1, d = 0.05 * (t - 0.5);
    const zoom = [1.02 + 0.1 * t, 1.1, 1.14 - 0.1 * t, 1.08][m], shift = [[0, 0], [0, -d], [0, 0], [d, d]][m];
    fillRect(g, p, { x: f.x + shift[0], y: f.y + shift[1] }, zoom * z, 0, 0, W, H);
  }
}

const fit = (g, text, weight, max, min, width, family) => { let px = max; do g.font = `${weight} ${px}px ${family}`; while (g.measureText(text).width > width && (px -= 2) >= min); return px; };

/** 흰 이름표. 왼쪽 끝에서 펼쳐진다. */
function label(g, text, y, { max, min, weight = 700, padX = 22, padY = 0.32, open = 1, fill = PAPER, ink = INK }) {
  const px = fit(g, text, weight, max, min, SAFE - 2 * padX, DISPLAY), w = Math.min(SAFE, g.measureText(text).width + 2 * padX), h = Math.round(px * (1 + 2 * padY));
  g.save(); g.beginPath(); g.rect(LEFT, y, w * open, h); g.clip();
  g.fillStyle = fill; g.fillRect(LEFT, y, w, h);
  g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(text, LEFT + padX, y + h / 2 + px * 0.345, SAFE - 2 * padX);
  g.restore();
  return h;
}

function wrap(g, text, width) {
  const rows = []; let row = '';
  for (const word of text.split(/\s+/)) { const next = row ? `${row} ${word}` : word; if (row && g.measureText(next).width > width) { rows.push(row); row = word; } else row = next; }
  return [...rows, row];
}

/** 이름만 있는 끝 화면(반려동물 영상의 전체판) */
function drawName(g, reel, t) {
  const p = reel.photos[0];
  g.fillStyle = BLUE; g.fillRect(0, 0, W, H);
  fillRect(g, p, p.focus, 1 + 0.03 * t, 0, 0, W, 800);
  g.fillStyle = PAPER; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  const px = fit(g, reel.name, 900, 260, 60, SAFE, DISPLAY);
  g.save(); g.beginPath(); g.rect(0, 800, W * out(t * 6), 360); g.clip(); g.fillText(reel.name, LEFT, 940 + px * 0.345, SAFE); g.restore();
}

/**
 * 끝 화면: 표지, 금액, 쓰임, QR. card면 앱 단추에 가릴 일이 없으므로 사진을 더 크게 쓴다.
 * 반려동물 영상은 reel.ending = { photo, name, tag, note }로 도울 보호 동물의 사진과 이름을 준다.
 */
export function drawAsk(g, reel, t = 1, card = false) {
  if (reel.ending?.only === 'name') return drawName(g, reel, t);
  const PHOTO = card ? 650 : 460, end = reel.ending ?? {}, p = end.photo ?? reel.photos[0], need = reel.need;
  g.fillStyle = INK; g.fillRect(0, 0, W, H);
  fillRect(g, p, p.focus, 1, 0, 0, W, PHOTO);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  const k = out(t * 6);
  g.save(); g.beginPath(); g.rect(0, PHOTO, W * k, 170); g.clip();
  g.fillStyle = YELLOW; g.fillRect(0, PHOTO, W, 170);
  g.fillStyle = INK; const px = fit(g, need.amount, 900, 150, 80, 420, DISPLAY); g.fillText(need.amount, LEFT - 6, PHOTO + 85 + px * 0.345);
  if (end.tag) { const x = LEFT + 10 + g.measureText(need.amount).width; g.font = `700 40px ${DISPLAY}`; g.fillText('to go', x, PHOTO + 85 + px * 0.345); }
  g.restore();
  if (end.tag) label(g, end.tag, PHOTO - 92, { max: 44, min: 26, padY: 0.3 });
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = PAPER; g.font = `700 46px ${DISPLAY}`;
  const rows = wrap(g, `${need.label} for ${end.name ?? reel.name}`, SAFE + 40).slice(0, 2);
  rows.forEach((r, i) => g.fillText(r, LEFT, PHOTO + 234 + i * 54, SAFE + 40));
  const top0 = PHOTO + 268 + (rows.length - 1) * 54;
  if (!reel.qr) { // 후원 화면이 열려 있지 않으면 열리지 않는 QR을 넣지 않는다
    let y = top0 + 34; g.font = `450 32px ${TEXT}`; for (const r of wrap(g, `Goes straight to ${reel.shelter}.`, SAFE)) { g.fillText(r, LEFT, y, SAFE); y += 42; }
    g.fillStyle = YELLOW; g.font = `600 32px ${TEXT}`; g.fillText('Simulated payment. No money moves.', LEFT, y + 8, SAFE); return;
  }
  // 칸이 실제 픽셀에 딱 떨어져야 칸 사이에 회색 줄이 생기지 않는다
  const k1 = g.getTransform().a || 1, snap = (v) => Math.round(v * k1) / k1, n = reel.qr.length, cell = Math.max(1, Math.floor(264 * k1 / (n + 8))) / k1, size = cell * (n + 8);
  const left = snap(LEFT), top = snap(top0);
  g.fillStyle = PAPER; g.fillRect(left, top, size, size);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (reel.qr[r][c]) g.fillRect(left + (c + 4) * cell, top + (r + 4) * cell, cell, cell);
  const x = LEFT + size + 24, w = RIGHT + 48 - x;
  g.fillStyle = PAPER; g.font = `650 32px ${TEXT}`;
  let y = top + 34;
  for (const r of wrap(g, 'Scan to give', w)) { g.fillText(r, x, y, w); y += 40; }
  g.font = `450 27px ${TEXT}`;
  for (const r of wrap(g, `Goes straight to ${reel.shelter}.`, w)) { g.fillText(r, x, y + 8, w); y += 35; }
  g.fillStyle = YELLOW; g.font = `600 27px ${TEXT}`;
  for (const r of wrap(g, 'Simulated payment. No money moves.', w)) { g.fillText(r, x, y + 24, w); y += 35; }
  if (end.note) { g.fillStyle = PAPER; g.font = `450 25px ${TEXT}`; g.fillText(end.note, LEFT, top + size + 36, SAFE); }
}

export function drawFrame(g, reel, n, timeline = plan(reel)) {
  if (n >= STORY) return drawAsk(g, reel, (n - STORY + 1) / END);
  const { shots, lines } = timeline, k = shots.findLastIndex((s) => s.from <= n), s = shots[k], at = n - s.from, t = at / s.len;
  const e = s.enter === 'cut' ? 1 : out((at + 1) / 9), before = shots[k - 1];
  if (e < 1 && s.enter === 'push') {
    g.save(); g.translate(0, -H * e); shotAt(g, reel, before, 1); g.restore();
    g.save(); g.translate(0, H * (1 - e)); g.beginPath(); g.rect(0, 0, W, H); g.clip(); shotAt(g, reel, s, t); g.restore();
  } else if (e < 1) {
    shotAt(g, reel, before, 1);
    g.save(); g.beginPath(); g.rect(W * (1 - e), 0, W * e, H); g.clip(); shotAt(g, reel, s, t); g.restore();
  } else shotAt(g, reel, s, t);
  if (k === 0) {
    const y = 770, h = label(g, reel.name, y, { max: 168, min: 44, weight: 900, padX: 26, padY: 0.16 });
    const sub = reel.sub ?? `at ${reel.shelter}`;
    if (sub) label(g, sub, y + h, { max: 34, min: 24, weight: 600, padX: 26, padY: 0.4, fill: INK, ink: PAPER });
    return;
  }
  const line = lines.find((l) => n >= l.from && n < l.to);
  if (line) label(g, line.text, 860, { max: 62, min: 34, open: out((n - line.from + 1) / 7) });
}
