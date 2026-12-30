// 금액은 모두 센(정수)으로 다룬다.
export const MIN_CENTS = 1000, MAX_CENTS = 1_000_000;

// Billplz Basic의 공개 요율(https://main.billplz.com/pricing/, 2026-12-28 확인). 계약 요율이 아니다. src/phase4/assumptions.json과 같게
export const METHODS = {
  ewallet: { label: 'E-wallet', rate: 0.015, note: '1.5% fee' },
  qr: { label: 'DuitNow QR', rate: 0.015, note: '1.5% fee' },
  fpx: { label: 'FPX online banking', flat: 125, note: 'RM1.25 fee' },
};
export const feeOf = (cents, method) => { const m = METHODS[method]; return m.flat ?? Math.round(cents * m.rate); };

export const NEEDS = [
  { id: 'vaccination', label: 'Vaccination', cents: 5000 },
  { id: 'cat-neuter', label: 'Cat spay/neuter', cents: 12000 },
  { id: 'dog-neuter', label: 'Dog spay/neuter', cents: 18000 },
  { id: 'food', label: 'Food for a month', cents: 4300 },
];

/** 5000 → "RM50", 4925 → "RM49.25" */
export const rm = (cents, exact = false) => `RM${(cents / 100).toLocaleString('en-MY', { minimumFractionDigits: exact || cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** 입력칸의 글자를 센으로. 못 읽으면 null */
export function parseCents(text) {
  const t = String(text).trim().replace(/^rm\s*/i, '').replaceAll(',', '');
  return /^\d{1,7}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
}
/** 수수료를 뺀 값 */
export const netOf = (cents, method) => cents - feeOf(cents, method);
/**
 * 지금 받을 수 있는 가장 큰 후원. 수수료를 뺀 값이 남은 금액 이상이 되는 가장 작은 금액이고, RM10보다 작으면 RM10이다. 매칭은 넣지 않고 센다.
 * netOf는 금액이 커져도 줄지 않으므로 "cents가 한도 이하"는 "RM10 이하이거나 1센 덜 냈을 때 순액이 남은 금액보다 작다"와 같다. 서버의 SQL은 이 꼴로 확인한다.
 */
export function maxGift(left, method) {
  const m = METHODS[method]; let c = left + (m.flat ?? 0); if (!m.flat) { c = Math.ceil(left / (1 - m.rate)) + 2; while (c > left && netOf(c - 1, method) >= left) c--; }
  return Math.min(MAX_CENTS, Math.max(MIN_CENTS, c));
}
/** 한도를 넘었을 때의 안내 */
export const tooMuch = (left, method, max = maxGift(left, method)) => (netOf(max, method) > left ? `Only ${rm(left)} is still needed, so ${rm(max)} is the most you can give.` : `The most you can give now is ${rm(max)}. After the fee, that covers the ${rm(left)} still needed.`);
export const amountProblem = (cents) => (cents === null ? 'Enter an amount in ringgit, like 25 or 42.50.' : cents < MIN_CENTS ? `The smallest amount is ${rm(MIN_CENTS)}, because fees eat up smaller gifts.`
  : cents > MAX_CENTS ? `The largest amount is ${rm(MAX_CENTS)}.` : null);

// 후원사 1:1 매칭(모의). 배율은 고르지 않는다: 1:1보다 높여도 추가 효과가 없었다(docs/strategy.md).
export const SPONSOR = { id: 'demo-sponsor', name: 'Demo sponsor' };
/** 캠페인마다 후원사가 내는 한도: 요청 금액의 절반(센 단위 내림) */
export const matchLimit = (goal) => Math.floor(goal / 2);

/**
 * 장부. 후원 한 건은 한 줄이고, 매칭이 있으면 바로 아래에 별도 줄이 온다.
 * 보호소가 받은 금액(후원은 수수료를 뺀 값, 매칭은 수수료 0으로 가정)으로 센다.
 * groups는 같은 값을 후원마다 한 묶음(후원 + 매칭)으로 모은 것이다. 좁은 화면이 쓴다.
 */
export function ledger(goal, gifts, limit = matchLimit(goal)) {
  let received = 0, matched = 0;
  const rows = [], groups = [], add = (r) => { received += r.net; rows.push({ ...r, left: Math.max(0, goal - received) }); };
  for (const g of [...gifts].sort((a, b) => a.at - b.at)) {
    add({ ...g, kind: 'gift' });
    if (g.match) { matched += g.match; add({ id: `${g.id}-match`, at: g.at, kind: 'match', cents: g.match, fee: 0, net: g.match }); }
    groups.push({ id: g.id, at: g.at, method: g.method, cents: g.cents, fee: g.fee, match: g.match ?? 0, shelter: g.net + (g.match ?? 0), left: rows.at(-1).left });
  }
  return { rows, groups, received, matched, limit, matchLeft: Math.max(0, limit - matched), left: Math.max(0, goal - received), done: received >= goal };
}

/** 이 후원에 붙는 매칭. 후원자가 낸 금액(수수료 빼기 전)과 같되, 남은 한도와 이 후원 뒤에 남은 금액을 넘지 않는다. */
export const matchOf = (book, cents, method) => Math.min(cents, book.matchLeft, Math.max(0, book.left - (cents - feeOf(cents, method))));
