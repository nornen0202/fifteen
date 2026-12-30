// 여러 화면이 함께 쓰는 조각
import { day, h } from './dom.js';
import { isLike } from './guard.js';
import { ledger, rm } from './money.js';
import { qrMatrix } from './qr.js';
import { makeCard, makeVideo, player, preview } from './render.js';
import { store } from './store.js';

export const linkOf = (id) => `${location.origin}${location.pathname}#/c/${id}`;

/** 저장된 캠페인 → 영상 그리기에 쓰는 모양 */
export async function reelOf(c) {
  const photos = await Promise.all(c.photos.map(drawable));
  return { name: c.name, shelter: c.shelter.name, captions: c.captions, need: { label: c.need.label, amount: rm(c.need.cents) }, qr: qrMatrix(linkOf(c.id)), photos };
}

/** 영상과 카드를 QR이 있는 것이나 없는 것으로 다시 만든다. 열리지 않는 QR을 남기지 않으려고 올리기에 실패한 뒤와, 나중에 올린 뒤에 부른다. 영상을 못 만들면 카드만 남는다. */
export async function remake(c, online) {
  const reel = await reelOf(c); if (!online) reel.qr = null;
  if (c.video) c.video = await makeVideo(reel, () => {}).promise.catch(() => null);
  return { reel, card: await makeCard(reel).catch(() => null) };
}

const drawable = async (p) => { const image = await preview(p.blob); return { image, width: image.width, height: image.height, blob: p.blob, focus: p.focus, mode: p.mode }; };
/** 반려동물 영상이 도울 캠페인의 지금 모습(열려 있는 캠페인만) */
export async function helpOf(c) {
  const book = ledger(c.need.cents, await store.gifts(c.id), c.match?.limit);
  return { id: c.id, name: c.name, shelter: c.shelter.name, label: c.need.label, left: book.left, done: book.done, photo: await drawable(c.photos[0]) };
}
/** 반려동물 영상. ending이 'name'이면 이름만 있는 끝 화면, 'help'면 보호 동물 장면 */
export const petReel = (p, help, ending) => ({
  name: p.name, captions: p.captions, photos: p.photos, shelter: help.shelter, sub: ending === 'name' ? '' : `helping ${help.name}`, need: { label: help.label, amount: rm(help.left) }, qr: qrMatrix(linkOf(help.id)),
  ending: ending === 'name' ? { only: 'name' } : { photo: help.photo, name: help.name, tag: `${p.name} wants to help ${help.name}`, note: `Still needed on ${day(Date.now())}` },
});
export const petReelOf = async (p, help, ending) => petReel({ ...p, photos: await Promise.all(p.photos.map(drawable)) }, help, ending);

/** 영상 파일이 있으면 재생하고, 없으면 같은 그림을 그 자리에서 그린다. 누르면 멈추고 다시 돈다. */
export function reelView(c, reel, label = `${c.name}’s 15-second reel`) {
  let el, paused;
  if (c.video) {
    el = h('video', { src: URL.createObjectURL(c.video), muted: true, loop: true, playsInline: true, preload: 'auto', 'aria-label': label });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el.autoplay = true;
    paused = () => el.paused;
  } else {
    el = h('canvas', { width: 540, height: 960, role: 'img', 'aria-label': label });
    const p = player(el, reel); el.play = p.play; el.pause = p.pause; paused = () => !p.playing;
  }
  const b = h('button', { class: 'pause', type: 'button', onclick: async () => { paused() ? await el.play() : el.pause(); draw(); } }), draw = () => { b.setAttribute('aria-label', paused() ? 'Play' : 'Pause'); b.classList.toggle('off', paused()); };
  el.addEventListener?.('play', draw); el.addEventListener?.('pause', draw);
  setTimeout(draw, 100); draw();
  return h('div', { class: 'reel' }, el, b);
}

/** 자동 확인에 걸린 것. 만든 사람에게만 보인다: 무엇이 걸렸고 무엇을 하면 되는지. 닮은 사진은 어느 것인지 아는 이 브라우저의 말을 먼저 쓴다. */
export function noticed(c) {
  const twins = c.review ?? [], reasons = (c.checks ?? []).filter((r) => !(twins.length && isLike(r)));
  if (twins.length) reasons.unshift(`A photo here looks like one on ${twins.map((r) => `${r.name}’s`).join(' and ')} page. If it’s the same animal, you can leave it. If the photo isn’t yours, replace it.`);
  return reasons.length > 0 && h('div', { class: 'note' }, h('p', {}, h('strong', {}, 'Our automatic check noticed something. '), 'It doesn’t block your page.'), reasons.map((r) => h('p', {}, r)),
    h('p', { class: 'small' }, c.similar ? 'Visitors see only one sentence, saying that a photo looks similar to one on another page.' : 'Visitors don’t see this.'));
}
/** 누구에게나 보이는 것은 닮은 사진이 있다는 한 문장뿐이다. 까닭을 단정하지 않는다. */
export const similarNote = (c) => c.similar && h('p', { class: 'note' }, 'A photo here looks similar to one on another page, which can happen when the same animal has more than one page.');
