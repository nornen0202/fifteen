// 내 반려동물의 영상. 무료판은 보호 동물 장면으로 끝나고, 그 동물에게 RM10 이상 (모의) 후원하면 전체판이 열린다.
// 전체판은 후원하기 전에 먼저 만든다. 만들지 못하는 기기에서 돈을 받는 일이 없게 하려는 것이다.
import { $, download, h, missing, say, slug } from './dom.js';
import { rm } from './money.js';
import { makeVideo } from './render.js';
import { store } from './store.js';
import { helpOf, petReelOf, reelView } from './view.js';

const SIZE = { 1.5: '1080 × 1920', 1: '720 × 1280' }, endingText = (p, help, e) => (e === 'name' ? `${p.name}’s name` : `${help.name}, as now`);

export async function petPage(id) {
  const p = await store.pet(id);
  if (!p) return missing('We can’t find this reel. It’s saved only in the browser that made it, so open the link there.');
  const c = await store.campaign(p.helps).catch(() => ({ state: 'offline' })), help = c?.state === 'live' && c.open ? await helpOf(c) : null, gift = await store.giftFor(id), name = slug(p.name), again = h('a', { href: `#/pet/story?from=${id}` }, p.video ? 'Edit this reel' : 'Edit the story');
  const box = h('section', { class: 'full' }), why = (text) => h('p', { class: 'note' }, text);
  let choice = p.full?.ending ?? 'name', job = null;

  const make = async () => {
    const meter = h('progress', { max: 1, value: 0, 'aria-label': 'Making the full version' }), text = h('p', { role: 'status' }, '0%'), now = await helpOf(c);
    const cancel = h('button', { type: 'button', class: 'button plain', onclick: () => job?.cancel() }, 'Cancel');
    box.replaceChildren(h('h2', {}, 'Making the full version'), meter, text, h('p', {}, gift ? 'Keep this tab open.' : 'We make it first, so you give only once it works. Keep this tab open.'), cancel); cancel.focus();
    const run = (scale) => { job = makeVideo(reel, (v, retry) => { if (!box.isConnected) return job.cancel(); meter.value = v; text.textContent = `${retry ? 'Starting the video again. ' : ''}${Math.round(v * 100)}%`; }, scale); return job.promise; };
    let scale = p.small ? 1 : 1.5, video = null, reel = await petReelOf(p, now, choice);
    try {
      try { video = await run(scale); } catch (e) {
        if (e.code === 'cancelled' || scale === 1) throw e;
        console.warn('1080', e.message); p.small = true; scale = 1; // 이 기기는 큰 영상을 못 만든다. 끝 화면만 바꾼 720 판을 준다
        if (choice === 'help') { await store.savePet(p); draw(); return say('This device can’t make a 1080 × 1920 video.'); }
        video = await run(1);
      }
    } catch (e) { if (e.code !== 'cancelled') { console.warn(e.message); p.failed = true; } draw(); return say(e.code === 'cancelled' ? 'Cancelled.' : 'The full version couldn’t be made.'); }
    p.full = { video, ending: choice, scale }; p.failed = false; await store.savePet(p); draw(); say('The full version is ready.'); $('h2', box).tabIndex = -1; $('h2', box).focus();
  };

  const choose = (verb) => [
    p.small && why(`This device can’t make a 1080 × 1920 video. Your full version will be 720 × 1280 and end with ${p.name}’s name.`),
    !p.small && h('fieldset', {}, h('legend', {}, 'How should it end?'), h('div', { class: 'choices' }, ['name', 'help'].map((e) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'ending', value: e, checked: choice === e, onchange: () => { choice = e; } }), h('span', {}, endingText(p, help, e)))))),
    h('p', {}, h('button', { type: 'button', class: 'button', onclick: make }, verb))];

  function draw() {
    if (p.small) choice = 'name';
    const f = p.full, terms = help && `Give RM10 or more to ${help.name} and the full version is yours: ${p.small ? '720 × 1280' : '1080 × 1920'}, with the ending you choose. Your gift goes to ${help.shelter}. Fifteen takes no share.`;
    let body;
    if (!p.video) body = [h('h2', {}, 'No full version on this browser'), h('p', {}, 'There’s no video to unlock with a gift. You can still give.'), help && h('p', {}, h('a', { class: 'button plain', href: `#/c/${help.id}` }, `See ${help.name}’s giving page`))];
    else if (gift) body = [h('h2', {}, 'The full version is yours'), h('p', {}, `Your simulated ${rm(gift.cents)} gift opened it. `, h('a', { href: `#/c/${gift.campaign}/ledger` }, 'See it in the ledger')),
      f?.video ? h('p', {}, h('button', { type: 'button', class: 'button big', onclick: () => download(f.video, `${name}-full.mp4`) }, `Download ${SIZE[f.scale]} video`)) : why('The full version isn’t saved in this browser. Make it again. It’s already paid for.'),
      p.failed && why('That didn’t work, which can happen when a device is low on memory. Close other apps, then try again.'), help && h('details', { open: !f?.video }, h('summary', {}, f?.video ? 'Change the ending' : 'Choose the ending'), choose(f?.video ? 'Make it again' : 'Make the full version'))];
    else if (!help || help.done) body = [h('h2', {}, 'The full version'), h('p', {}, help ? `${help.name}’s need is paid for, so there’s nothing left to give here.` : c?.state === 'offline' ? 'We can’t reach the page this reel helps right now. Check your connection, then reload.' : 'The page this reel helps isn’t online any more.'), h('p', {}, h('a', { class: 'button', href: `#/pet/story?from=${id}` }, 'Choose another animal'))];
    else if (p.failed) body = [h('h2', {}, 'No full version on this device'), why('We tried to make it and couldn’t, so we won’t ask for a gift in return for it. The reel you have still works.'), h('p', {}, h('a', { class: 'button plain', href: `#/c/${help.id}` }, `See ${help.name}’s giving page`))];
    else if (f?.video) body = [h('h2', {}, 'The full version is ready'), h('p', {}, `${SIZE[f.scale]}, ending with ${f.ending === 'name' ? `${p.name}’s name` : help.name}. Give RM10 or more to ${help.name} to download it. Your gift goes to ${help.shelter}. Fifteen takes no share.`),
      h('p', {}, h('a', { class: 'button big', href: `#/c/${help.id}?pet=${id}` }, `Give to ${help.name}`)), h('p', { class: 'small' }, 'Simulated payment. No money moves.'), !p.small && h('details', {}, h('summary', {}, 'Change the ending'), choose('Make it again'))];
    else body = [h('h2', {}, 'The full version'), h('p', {}, terms), choose('Make the full version'), h('p', { class: 'small' }, 'We make it before you give, so you know it works on this device. Simulated payment. No money moves.')];
    box.replaceChildren(...body.flat().filter(Boolean));
  }
  draw();

  const reel = p.video || !help ? null : await petReelOf(p, help, 'help');
  return h('div', { class: 'page make' }, h('h1', {}, p.video ? `${p.name}’s reel is ready` : p.card ? `${p.name}’s card is ready` : 'No download is ready'), h('div', { class: 'desk ready share-desk pet-desk' },
    p.video ? reelView(p, reel) : p.card ? h('img', { class: 'card', src: URL.createObjectURL(p.card), alt: `Card for ${p.name}, asking for help for ${help?.name ?? 'a shelter animal'}, with a QR code` }) : reel ? reelView(p, reel) : h('p', {}, 'There’s no video in this browser.'),
    h('div', { class: 'share-sheet' }, p.why && why(p.why), help && h('p', {}, `${p.card ? 'The card shows' : 'It ends with'} ${help.name}, who needs `, h('span', { class: 'mark-money' }, rm(help.left)), ` more for ${help.label.toLowerCase()}, and a QR code to their giving page.`),
      h('div', { class: 'actions' }, p.video && h('button', { type: 'button', class: 'button', onclick: () => download(p.video, `${name}-reel.mp4`) }, 'Download video'), p.card && h('button', { type: 'button', class: 'button', onclick: () => download(p.card, `${name}-card.png`) }, 'Download card')),
      h('p', { class: 'actions' }, again)), box));
}
