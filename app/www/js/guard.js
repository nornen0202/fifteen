// 자동 등록으로 보이는 기록을 사람 확인으로 보내는 규칙. 순수 함수라 서버에서도 그대로 쓴다. 학습한 모델이 아니라 아래 문턱 몇 개다.
// 입력은 기록 이벤트 목록(server_time 순서). 맨 끝 등록을 그 앞의 기록에 비추어 본다. 칸은 docs/BOT-SCENARIOS.md, 근거와 한계는 results/phase3-bots.md.
// 결과는 ok, review(사유 목록), 그리고 이미 쓴 nonce일 때만 reject다. review는 아무것도 막지 않는다.
// 사유는 만든 사람에게만 보여 준다(무엇이 걸렸고 무엇을 하면 되는지). 사람으로 오탐을 잰 적이 없고, 규칙을 알려 주는 일이기도 해서 공개 응답에는 넣지 않는다.

export const LIMITS = {
  perHour: 20, // 한 보호소가 한 시간에 올린 등록이 이보다 많으면
  perDay: 30, // 하루에 이보다 많으면
  evenCount: 8, evenSpread: 0.05, // 연이은 간격 8개의 변동 계수(표준편차/평균)가 이보다 작으면
  samePhoto: 0.8275352716445923, sameShare: 0.8, // 사진의 이 비율 이상이 앞선 등록의 사진과 닮으면(문턱은 잠근 2b의 값)
  minChars: 20, msPerChar: 110, // 붙여넣지 않은 글자가 20자 이상인데 글자당 시간이 이보다 짧으면
  formMs: 2000, // 20자 이상인 양식 전체를 이보다 빨리 채웠으면
  shelters: 5, // 기기 하나가 하루에 이만큼 이상의 보호소로 등록하면
};
const HOUR = 3_600_000, DAY = 24 * HOUR;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const typing = (r) => JSON.stringify(Object.entries(r.input_stats ?? {}).filter(([, v]) => v.ms > 0).map(([k, v]) => [k, v.chars, v.ms]).sort());

/** 맨 끝 등록에서 읽은 신호. 재지 못한 것은 null. likes: 서버가 이미 센 닮은 사진의 수(server/vectors.js). 없으면 여기서 센다 */
export function signals(events, likes) {
  const all = events.filter((e) => e.event === 'register'), last = all.at(-1), before = all.slice(0, -1), now = last.server_time;
  const since = (rows, ms) => (now == null ? [] : rows.filter((r) => r.server_time != null && now - r.server_time < ms));
  const mine = before.filter((r) => r.shelter_id === last.shelter_id), times = now == null ? [] : [...mine.map((r) => r.server_time).filter((t) => t != null), now].slice(-LIMITS.evenCount - 1), gaps = times.slice(1).map((t, i) => t - times[i]);
  const mean = gaps.reduce((a, b) => a + b, 0) / (gaps.length || 1), spread = gaps.length < LIMITS.evenCount || !mean ? null : Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length) / mean;
  const photos = (last.photo_embedding ?? []).filter(Boolean), old = before.flatMap((r) => (r.photo_embedding ?? []).filter(Boolean)), like = likes ?? photos.filter((p) => old.some((q) => dot(p, q) >= LIMITS.samePhoto)).length;
  const fields = Object.values(last.input_stats ?? {}), sum = (rows, k) => rows.reduce((a, f) => a + f[k], 0), typed = fields.filter((f) => !f.pasted), t = typing(last);
  return {
    usedNonce: last.nonce != null && before.some((r) => r.nonce === last.nonce),
    hour: since(mine, HOUR).length + 1, day: since(mine, DAY).length + 1, spread,
    photos: photos.length, like,
    msPerChar: sum(typed, 'chars') >= LIMITS.minChars ? sum(typed, 'ms') / sum(typed, 'chars') : null,
    formMs: sum(fields, 'chars') >= LIMITS.minChars ? sum(fields, 'ms') : null,
    shelters: new Set([last, ...since(before.filter((r) => r.device_key === last.device_key), DAY)].map((r) => r.shelter_id)).size,
    sameTyping: t !== '[]' && sum(fields, 'chars') >= LIMITS.minChars && before.some((r) => typing(r) === t),
  };
}

/** 닮은 사진의 사유. 한 장이라도 닮으면 알리는 서버도 같은 문장을 쓴다. */
export const likeText = (like, photos) => `${like} of ${photos} ${photos === 1 ? 'photo looks' : 'photos look'} like photos on an earlier page. If it’s the same animal, you can leave it. If a photo isn’t yours, replace it.`;
export const isLike = (reason) => reason.includes('like photos on an earlier page');

/** s: 이미 계산한 signals(events)가 있으면 넘긴다 */
export function guard(events, s = signals(events)) {
  const L = LIMITS, reasons = [];
  if (s.usedNonce) return { result: 'reject', reasons: ['This registration was already received, so it wasn’t added again.'] };
  const say = (hit, text) => { if (hit) reasons.push(text); };
  if (s.hour > L.perHour) say(true, `You made ${s.hour} pages within an hour. Check for duplicates, and delete any you don’t need.`); else say(s.day > L.perDay, `You made ${s.day} pages within a day. Check for duplicates, and delete any you don’t need.`);
  say(s.spread != null && s.spread < L.evenSpread, 'Your last few pages came at almost equal intervals, as if a program made them. If you made them by hand, there’s nothing to do.');
  say(s.photos > 0 && s.like / s.photos >= L.sameShare, likeText(s.like, s.photos));
  if (s.formMs != null && s.formMs < L.formMs) say(true, `The form was filled in within ${(s.formMs / 1000).toFixed(1)} seconds. Check that the name, the lines and the need are right.`); else say(s.msPerChar != null && s.msPerChar < L.msPerChar, 'The text went in very quickly. Read it once more to check that it says what you mean.');
  say(s.shelters >= L.shelters, `This browser made pages for ${s.shelters} shelters within a day. Check that each page is under the right shelter.`);
  say(s.sameTyping, 'The form was filled in with exactly the same timing as before. Check that this isn’t a second copy of a page you already made.');
  return { result: reasons.length ? 'review' : 'ok', reasons };
}
