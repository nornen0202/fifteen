// 만들기 네 단계: 사진 → 표지와 순서 → 이야기와 요청 → 영상. 만드는 중인 내용은 이 탭의 메모리에만 있다.
import { $, day, download, h, say, slug } from './dom.js';
import { MAX_CENTS, NEEDS, SPONSOR, amountProblem, matchLimit, parseCents, rm } from './money.js';
import { readPhoto, warmUp } from './photos.js';
import { qrMatrix } from './qr.js';
import { W, H, defaultMode, fillRect, panRect, wholeRect } from './reel.js';
import { makeCard, makeVideo, player, preview } from './render.js';
import { FRAMING, SAMPLE, samplePhoto, seed } from './seed.js';
import { SHELTER, store } from './store.js';
import { helpOf, linkOf, noticed, petReel, reelView, remake } from './view.js';

const MAX_PHOTOS = 8, NAME_MAX = 24, LINE_MAX = 30, NEED_MAX = 28, SMALL = 400;
const STEPS = [['photos', 'Photos'], ['cover', 'Cover'], ['story', 'Story'], ['reel', 'Reel']];
const BASE = { shelter: 'make', pet: 'pet' };
const blank = (kind) => ({ kind, help: null, id: store.newId(), photos: [], problems: [], selected: 0, touched: false, suggested: null, name: '', lines: ['', '', ''], need: null, needLabel: '', amount: '', stats: {}, result: null });
// 보호 동물과 내 반려동물은 만드는 순서가 같고, 만들던 내용은 따로 둔다
const drafts = {}; let draft, lockP;
const reset = () => { draft = drafts[draft.kind] = blank(draft.kind); }, isPet = () => draft.kind === 'pet', here = (step) => `#/${BASE[draft.kind]}/${step}`;
const lock = () => (lockP ??= fetch('/model.lock.json').then((r) => r.json()).catch((e) => { lockP = null; throw e; }));

const go = (step) => { location.hash = here(step); };
const storyProblem = () => (!draft.name.trim() ? ['name', isPet() ? 'Add your pet’s name.' : 'Add the animal’s name.'] : isPet() ? (draft.help ? null : ['help', 'Choose who to help.']) : !draft.need ? ['need', 'Choose what the money is for.'] : draft.need === 'own' && !draft.needLabel.trim() ? ['need-label', 'Say what the money is for.']
  : amountProblem(parseCents(draft.amount)) ? ['need-amount', amountProblem(parseCents(draft.amount))] : null);

export async function makePage(kind, step, query) {
  draft = drafts[kind] ??= blank(kind);
  if (query?.get('from')) await resume(query.get('from'));
  if (step !== 'photos' && !draft.photos.length) step = 'photos';
  if (step === 'reel' && storyProblem()) step = 'story';
  const at = STEPS.findIndex(([k]) => k === step), open = [true, draft.photos.length > 0, draft.photos.length > 0, draft.photos.length > 0 && !storyProblem()];
  const steps = h('ol', { class: 'steps', 'aria-label': 'Steps' }, STEPS.map(([k, t], i) => h('li', {}, i !== at && open[i] ? h('a', { href: here(k) }, t) : h('span', { 'aria-current': i === at && 'step' }, t))));
  return h('div', { class: `page make make-${step}` }, steps, await { photos: photosStep, cover: coverStep, story: storyStep, reel: reelStep }[step]());
}

/* 1. 사진 */

const problems = () => draft.problems.length > 0 && h('ul', { class: 'problems' }, draft.problems.map((p) => h('li', {}, p)));
const filePicker = (text, cls = 'button big') => {
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'sr', onchange: () => { const f = [...input.files]; input.value = ''; if (f.length) add(f.map((blob) => ({ blob, name: blob.name, key: `${blob.name}/${blob.size}/${blob.lastModified}` }))); } });
  return h('label', { class: `${cls} file` }, text, input);
};
const useSamples = async () => {
  reset();
  try { await add(await Promise.all(SAMPLE.map(async (f) => ({ blob: await samplePhoto(f), name: f, key: f, sample: true, ...FRAMING[f] })))); } catch { draft.problems = ['The sample photos didn’t load. Check your connection, then try again.']; location.hash === here('photos') && refresh(); }
};

function photosStep() {
  warmUp().catch(() => {});
  return h('section', { class: 'photo-intake' }, h('h1', {}, isPet() ? 'Add photos of your pet' : 'Add photos of one animal'),
    h('p', { class: 'lead' }, 'Use 1 to 8 photos. Portrait photos fill the screen best.'), problems(),
    h('ul', { class: 'terms' }, ['This is a contest demo. It isn’t connected to PetFinder.my, and every payment is simulated.', ...(isPet() ? ['Your pet’s photos and reel stay on this device.'] : [`Your reel gets a giving page online. Anyone with the link can see its photos and words for ${store.keepDays} days, and then we delete it.`, 'Don’t add photos that show people.'])].map((t) => h('li', {}, t))),
    h('div', { class: 'actions intake-actions' }, filePicker('Choose photos'), h('button', { type: 'button', class: 'button big plain', onclick: useSamples }, 'Try with sample photos')),
    draft.photos.length > 0 && h('p', {}, h('a', { href: here('cover') }, `Back to your ${draft.photos.length === 1 ? 'photo' : `${draft.photos.length} photos`}`)),
    h('p', { class: 'small' }, 'Photo checks run on your device.'),
    h('div', { class: 'strip', 'aria-hidden': 'true' }, SAMPLE.map((f) => h('img', { src: `/samples/${f}`, alt: '' }))));
}
const refresh = async () => { const { show } = await import('./main.js'); return show(); };

/** 사진을 한 장씩 읽고 점검한다. 못 여는 파일은 그 파일만 빼고 이유를 남긴다. */
async function add(files) {
  const mine = draft, known = new Set(mine.photos.map((p) => p.key)), fresh = files.filter((f) => !known.has(f.key)), room = MAX_PHOTOS - mine.photos.length, take = fresh.slice(0, room);
  mine.problems = [];
  if (files.length > fresh.length) mine.problems.push('You’d already added some of these photos, so we skipped them.');
  if (fresh.length > room) mine.problems.push(`A reel holds ${MAX_PHOTOS} photos. We left out ${fresh.length - room}.`);
  const text = h('p', { role: 'status' }), meter = h('progress', { max: take.length, value: 0, 'aria-label': 'Checking photos' });
  $('#main').replaceChildren(h('div', { class: 'page make' }, h('section', { class: 'busy' }, h('h1', {}, 'Checking your photos'), meter, text)));
  const slow = setTimeout(() => { text.append(' The first check takes longer while the photo checker downloads.'); }, 2500);
  const others = [...(await store.mine()).filter((c) => c.id !== mine.id), await seed.campaign().catch(() => ({ photos: [] }))], limit = await lock().then((l) => l.duplicate.cos).catch(() => Infinity);
  let unchecked = false;
  for (const [i, f] of take.entries()) {
    text.textContent = `Photo ${i + 1} of ${take.length}`; meter.value = i;
    let r;
    try { r = await readPhoto(f.blob, { aim: !f.focus }); } catch (e) {
      mine.problems.push(e.code === 'decode' ? `“${f.name}” was left out. This browser can’t open it: the file may be damaged, or not a photo. Try a JPEG or PNG.` : `“${f.name}” was left out because reading it failed. Try adding it again.`);
      continue;
    }
    unchecked ||= !r.checked;
    mine.photos.push({ key: f.key, name: f.name, blob: r.display, image: await preview(r.display), width: r.width, height: r.height, mode: f.mode ?? defaultMode(r.width, r.height), focus: f.focus ?? r.focus, embedding: r.embedding, hash: r.hash, score: r.score, notPet: r.notPet, sample: !!f.sample, twin: f.sample ? null : twinOf([r.embedding, r.trimmed], others, limit) });
  }
  clearTimeout(slow);
  if (unchecked) mine.problems.push('Photo checks aren’t available in this browser right now. You can still choose the cover yourself.');
  if (mine !== draft) return;
  store.log('pick', { photo_hash: mine.photos.map((p) => p.hash), photo_embedding: mine.photos.map((p) => p.embedding) });
  suggest(); mine.result = null;
  if (!mine.photos.length) { say(mine.problems.join(' ')); return refresh(); }
  if (location.hash === here('cover')) refresh(); else go('cover');
}

/** 내가 만든 다른 캠페인이나 예시의 사진과 닮았는지. 남의 캠페인과는 올릴 때 서버가 견준다. 앱의 예시 사진은 누구나 쓰므로 뺀다. 원본과 여백을 자른 사본의 코사인 가운데 큰 값을 본다. */
function twinOf(mine, campaigns, limit) {
  let best = null;
  for (const e of mine) if (e) for (const c of campaigns) for (const p of c.photos) if (p.embedding) { let s = 0; for (let i = 0; i < e.length; i++) s += e[i] * p.embedding[i]; if (s >= limit && s > (best?.cos ?? 0)) best = { id: c.id, name: c.name, cos: s }; }
  return best && { id: best.id, name: best.name };
}

/** 모델 점수가 가장 높은 사진. 개·고양이를 못 찾은 사진은 빼고, 찾은 사진이 한 장도 없으면 추천하지 않는다. 순서를 손대지 않았으면 맨 앞으로 옮긴다. */
function suggest() {
  const all = draft.photos, able = all.filter((p) => p.score != null), seen = able.some((p) => !p.notPet), from = able.filter((p) => !p.notPet || p.kept);
  draft.suggested = all.length > 1 && able.length === all.length && seen ? from.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  if (draft.suggested && !draft.touched) draft.photos = [draft.suggested, ...all.filter((p) => p !== draft.suggested)];
  draft.selected = 0;
}

/* 2. 표지와 순서 */

function coverStep() {
  const root = h('section', { class: 'cover-editor' });
  const redraw = (focus) => { root.replaceChildren(...body()); if (focus) (root.querySelector(`[data-k="${focus}"]:not(:disabled)`) ?? root.querySelector('h1')).focus(); };
  const move = (from, to, focus) => { const [p] = draft.photos.splice(from, 1); draft.photos.splice(to, 0, p); draft.selected = to; draft.touched = true; draft.result = null; redraw(focus); say(to ? `Photo moved to place ${to + 1}` : 'This photo is now the cover'); };
  const remove = (i) => { draft.photos.splice(i, 1); draft.result = null; if (!draft.photos.length) return go('photos'); suggest(); redraw('pick-0'); say('Photo removed'); };

  const row = (p, i, all) => h('li', { class: i === draft.selected ? 'on' : '' },
    h('button', { type: 'button', class: 'pick', 'data-k': `pick-${i}`, 'aria-pressed': String(i === draft.selected), 'aria-label': `${i ? `Photo ${i + 1}` : 'Cover'}${p === draft.suggested ? ', suggested cover' : ''}`, onclick: () => { draft.selected = i; redraw(`pick-${i}`); } }, thumb(p),
      h('span', {}, h('strong', {}, i ? `Photo ${i + 1}` : 'Cover'), p === draft.suggested && h('em', { class: 'tag' }, 'Suggested cover'))),
    all.length > 1 && h('div', { class: 'order' },
      h('button', { type: 'button', class: 'icon', 'data-k': `up-${i}`, disabled: i === 0, 'aria-label': `Move photo ${i + 1} earlier`, onclick: () => move(i, i - 1, i - 1 ? `up-${i - 1}` : `down-${i - 1}`) }, '↑'),
      h('button', { type: 'button', class: 'icon', 'data-k': `down-${i}`, disabled: i === all.length - 1, 'aria-label': `Move photo ${i + 1} later`, onclick: () => move(i, i + 1, i + 1 < all.length - 1 ? `down-${i + 1}` : `up-${i + 1}`) }, '↓')),
    p.notPet && !p.kept && h('div', { class: 'note' }, h('p', {}, 'We couldn’t spot a cat or dog in this photo.'), h('p', { class: 'actions' }, h('button', { type: 'button', class: 'button small-b plain', onclick: () => remove(i) }, 'Remove photo'), h('button', { type: 'button', class: 'button small-b plain', onclick: () => { p.kept = true; suggest(); redraw('pick-0'); say('Photo kept'); } }, 'Keep it'))),
    p.twin && h('div', { class: 'note' }, h('p', {}, 'This looks like a photo in ', h('a', { href: `#/c/${p.twin.id}` }, `${p.twin.name}’s campaign`), isPet() ? '. Use only photos of your own pet.' : '. If it’s the same animal, you can continue. If it isn’t your photo, remove it. Visitors to your page may see that it looks similar.')),
    Math.min(p.width, p.height) < SMALL && h('p', { class: 'note' }, `This photo is small (${p.width} × ${p.height}), so it will look blurry.`));

  const body = () => {
    const i = draft.selected, p = draft.photos[i], one = draft.photos.length === 1;
    const mode = (value, text) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'mode', value, checked: p.mode === value, 'data-k': `mode-${value}`, onchange: () => { p.mode = value; draft.result = null; redraw(`mode-${value}`); } }), h('span', {}, text));
    return [h('h1', { tabIndex: -1 }, one ? 'Check the framing' : 'Choose the cover and order'),
      draft.suggested && h('p', { class: 'lead' }, 'We suggest a cover. The choice is yours.'), problems(),
      h('div', { class: 'desk' },
        h('div', { class: 'frame' }, cropper(p), h('div', {},
          h('fieldset', {}, h('legend', {}, i ? `How photo ${i + 1} appears` : 'How the cover appears'), h('div', { class: 'choices stack' }, p.width / p.height > 0.8 && mode('pan', 'Move across the photo'), mode('fill', 'Fill the screen'), mode('whole', 'Whole photo'))),
          p.mode !== 'whole' && h('p', { class: 'small', id: 'crop-help' }, 'Drag the picture to keep the animal in frame, or use the arrow keys.'),
          i > 0 && h('button', { type: 'button', class: 'button plain', 'data-k': 'cover', onclick: () => move(i, 0, 'pick-0') }, 'Make this the cover'),
          h('button', { type: 'button', class: 'button plain', onclick: () => remove(i) }, 'Remove photo'))),
        h('div', { class: 'next' }, h('a', { class: 'button big', href: here('story') }, isPet() ? 'Next: story and who to help' : 'Next: story and need')),
        h('div', { class: 'photo-order' }, h('ol', { class: 'photos' }, draft.photos.map(row)), draft.photos.length < MAX_PHOTOS && filePicker('Add more photos', 'button plain')))].filter(Boolean);
  };
  redraw();
  return root;
}

function thumb(p) {
  const c = h('canvas', { width: 144, height: 144, 'aria-hidden': 'true' });
  fillRect(c.getContext('2d'), p, p.focus, 1, 0, 0, 144, 144);
  return c;
}

/** 세로 화면 틀. 끌거나 화살표 키로 초점을 옮긴다. 옮기면 auto 표시가 사라지고 사람이 정한 값이 된다. */
function cropper(p) {
  const c = h('canvas', { width: 360, height: 640 }), g = c.getContext('2d'), whole = p.mode === 'whole', box = p.mode === 'pan' ? panRect(p) : [0, 0, W, H];
  const draw = () => { g.setTransform(0.5, 0, 0, 0.5, 0, 0); g.fillStyle = '#1F3FD6'; g.fillRect(0, 0, W, H); if (whole) fillRect(g, p, null, 1, ...wholeRect(p)); else fillRect(g, p, p.focus, 1.04, ...box); };
  draw();
  if (whole) { c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'The whole photo on a blue background'); return c; }
  Object.assign(c, { tabIndex: 0 }); c.className = 'drag';
  for (const [k, v] of Object.entries({ role: 'group', 'aria-roledescription': 'framing control', 'aria-label': 'Framing. Use the arrow keys to move the picture.', 'aria-describedby': 'crop-help' })) c.setAttribute(k, v);
  // 화면 밖을 가리키지 않도록 움직일 수 있는 범위 안에 둔다
  const s = Math.max(W / p.image.width, box[3] / p.image.height) * 1.04, rx = W / 2 / (p.image.width * s), ry = box[3] / 2 / (p.image.height * s), pin = (v, r) => Math.min(1 - r, Math.max(r, v));
  const nudge = (dx, dy) => { const f = p.focus ?? { x: 0.5, y: 0.42 }; p.focus = { x: pin(pin(f.x, rx) + dx, rx), y: pin(pin(f.y, ry) + dy, ry) }; draft.result = null; draw(); };
  let last = null;
  c.onpointerdown = (e) => { last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); };
  c.onpointermove = (e) => { if (!last) return; const k = W / c.clientWidth / s; nudge(-(e.clientX - last[0]) * k / p.image.width, -(e.clientY - last[1]) * k / p.image.height); last = [e.clientX, e.clientY]; };
  c.onpointerup = c.onpointercancel = () => { last = null; };
  c.onkeydown = (e) => { const d = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, -0.03], ArrowDown: [0, 0.03] }[e.key]; if (d) { e.preventDefault(); nudge(...d); } };
  return c;
}

/* 3. 이야기와 요청 */

const needOf = () => ({ label: draft.need === 'own' ? draft.needLabel.trim() : NEEDS.find((n) => n.id === draft.need)?.label ?? 'What it’s for', cents: parseCents(draft.amount) ?? 0 });
const NOBODY = { id: 'none', name: 'a shelter animal', shelter: SHELTER.name, label: 'What it’s for', left: 0 };
const reelNow = () => (isPet() ? petReel({ name: draft.name.trim() || 'Name', captions: draft.lines.map((l) => l.trim()).filter(Boolean), photos: draft.photos }, draft.help ?? { ...NOBODY, photo: draft.photos[0] }, 'help') : { name: draft.name.trim() || 'Name', shelter: SHELTER.name, captions: draft.lines.map((l) => l.trim()).filter(Boolean), need: { label: needOf().label, amount: rm(needOf().cents) }, qr: qrMatrix(linkOf(draft.id)), photos: draft.photos });

/** 저장한 반려동물 영상을 다시 고친다(새로 고친 뒤에도 사진과 문구를 살린다) */
async function resume(id) {
  const p = await store.pet(id);
  if (!p || draft.id === id) return;
  const photos = await Promise.all(p.photos.map(async (x, i) => { const image = await preview(x.blob); return { ...x, key: `${id}/${i}`, name: `Photo ${i + 1}`, image, width: image.width, height: image.height, score: null, twin: null }; }));
  const c = await store.campaign(p.helps).catch(() => null), help = c?.state === 'live' && c.open && await helpOf(c);
  draft = drafts.pet = { ...blank('pet'), id, help: help && !help.done ? help : null, name: p.name, lines: [0, 1, 2].map((i) => p.captions[i] ?? ''), photos, touched: true };
}

/** 칸마다 글자 수, 걸린 시간, 붙여넣기 여부만 센다. 내용은 남기지 않는다. */
function track(input, field) {
  let start = 0; const s = draft.stats[field] ??= { chars: 0, ms: 0, pasted: false };
  input.addEventListener('focus', () => { start = performance.now(); });
  input.addEventListener('paste', () => { s.pasted = true; });
  input.addEventListener('input', () => { s.chars = input.value.length; });
  input.addEventListener('blur', () => { if (start) s.ms += Math.round(performance.now() - start); start = 0; });
  return input;
}

/** 도울 보호 동물 고르기. 아직 돈이 필요한 캠페인만 보인다. */
async function helpField(changed) {
  const all = (await Promise.all((await store.campaigns()).map((c) => helpOf(c).catch(() => null)))).filter((x) => x && !x.done); // 사진이 깨진 캠페인 하나가 목록을 멈추지 않게
  if (draft.help) draft.help = all.find((x) => x.id === draft.help.id) ?? null;
  const pick = (x) => { const c = thumb(x.photo); return h('label', { class: 'choice who' }, h('input', { type: 'radio', name: 'help', value: x.id, checked: draft.help?.id === x.id, onchange: () => { draft.help = x; changed(); } }), h('span', {}, c, h('b', {}, x.name, h('small', {}, `${x.label}, ${rm(x.left)} to go`)))); };
  return h('fieldset', {}, h('legend', {}, 'Who should your reel help?'), h('p', { class: 'small' }, 'Your reel ends with this shelter animal and a QR code to their giving page.'),
    all.length ? h('div', { class: 'choices stack' }, all.map(pick)) : h('p', {}, 'Every animal here has what it needs. ', h('a', { href: '#/make/photos' }, 'Make a reel for a shelter animal'), ' first, then come back.'), h('p', { class: 'error', id: 'help-error', hidden: true }));
}

async function storyStep() {
  const canvas = h('canvas', { width: 360, height: 640, role: 'img', 'aria-label': 'Preview of the reel' });
  let view;
  const changed = () => { draft.result = null; view.update(reelNow()); };
  const field = (label, props, set, hint) => {
    const count = h('small', { class: 'count' }), input = track(h('input', { type: 'text', autocomplete: 'off', ...props }), props.id), tick = () => { if (props.maxlength) count.textContent = `${input.value.length}/${props.maxlength}`; };
    input.addEventListener('input', () => { set(input.value); tick(); clear(props.id); changed(); }); tick();
    return h('div', { class: 'field' }, h('label', { for: props.id }, label, hint && h('small', {}, hint)), input, count, h('p', { class: 'error', id: `${props.id}-error`, hidden: true }));
  };
  const clear = (id) => { const e = form.querySelector(`#${id}-error`); if (e) e.hidden = true; form.querySelector(`#${id}`)?.removeAttribute('aria-invalid'); };
  const own = h('div', { hidden: draft.need !== 'own' }, field('What is it for?', { id: 'need-label', maxlength: NEED_MAX, value: draft.needLabel, placeholder: 'Skin treatment' }, (v) => { draft.needLabel = v; }));
  const amount = field('Amount in ringgit', { id: 'need-amount', inputmode: 'decimal', value: draft.amount, placeholder: '50' }, (v) => { draft.amount = v; }, `RM10 to ${rm(MAX_CENTS)}. Check the price with your vet.`);
  amount.hidden = !draft.need;
  const need = (id, label, note) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'need', value: id, checked: draft.need === id, onchange: () => { const n = NEEDS.find((x) => x.id === id); draft.need = id; draft.amount = n ? String(n.cents / 100) : ''; $('input', amount).value = draft.amount; own.hidden = !!n; amount.hidden = false; clear('need'); clear('need-amount'); changed(); } }), h('span', {}, label, h('small', {}, note)));
  const form = h('form', { noValidate: true, onsubmit: (e) => {
    e.preventDefault();
    const bad = storyProblem();
    if (!bad) { store.log('type', { input_stats: structuredClone(draft.stats) }); return go('reel'); }
    const [id, text] = bad, err = form.querySelector(`#${id}-error`), input = form.querySelector(`#${id}`) ?? form.querySelector('[name=need], [name=help]');
    err.textContent = text; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', `${id}-error`); input.focus(); say(text);
  } },
  field(isPet() ? 'Your pet’s name' : 'Animal’s name', { id: 'name', maxlength: NAME_MAX, value: draft.name, placeholder: isPet() ? 'Milo' : 'Oyen' }, (v) => { draft.name = v; }),
  h('fieldset', {}, h('legend', {}, 'Up to three short lines'), h('p', { class: 'small' }, 'Each line appears on its own. Leave any of them empty.'),
    (isPet() ? ['Steals socks, never pairs', 'Runs the house by 6 a.m.', 'Was a stray once too'] : ['Found behind a kopitiam', 'Naps anywhere, purrs loudly', 'Ready for a quiet home']).map((ex, i) => field(`Line ${i + 1}`, { id: `line-${i + 1}`, maxlength: LINE_MAX, value: draft.lines[i], placeholder: ex }, (v) => { draft.lines[i] = v; }))),
  isPet() ? await helpField(() => { const e = form.querySelector('#help-error'); e.hidden = true; changed(); }) : h('fieldset', {}, h('legend', {}, 'What does the money pay for?'), h('div', { class: 'choices stack' }, NEEDS.map((n) => need(n.id, n.label, rm(n.cents))), need('own', 'Something else', 'You set the amount')), h('p', { class: 'error', id: 'need-error', hidden: true }), own, amount),
  isPet() ? h('p', { class: 'small' }, 'Your pet’s photos and reel stay on this device.') : h('p', { class: 'note' }, h('strong', {}, 'This also puts a giving page online. '), `Anyone with the link can see these photos, the name and the story. We delete the page on ${day(Date.now() + store.keepDays * 86_400_000)}, and you can delete it sooner. `, h('a', { href: '#/how' }, 'What we store')),
  h('div', { class: 'next' }, h('button', { type: 'submit', class: 'button big' }, 'Make the reel')));
  view = player(canvas, reelNow());
  return h('section', { class: 'story-workspace' }, h('h1', {}, isPet() ? 'Tell the story, choose who to help' : 'Tell the story, name the need'),
    h('div', { class: 'desk story' }, h('aside', { class: 'live' }, canvas, h('p', { class: 'small' }, 'Preview')), form));
}

/* 4. 영상 */

function reelStep() {
  const root = h('section');
  if (draft.result?.pet) location.replace(`#/p/${draft.id}`); else if (draft.result) finished(root, draft.result); else render(root);
  return root;
}

const WHY = {
  unsupported: 'This browser can’t make MP4 videos, so we made an image card with the same details. To get the video, try a recent version of Chrome.',
  encode: 'The video stopped before it was finished. Download the image card or try making the video again.',
};

async function render(root) {
  const mine = draft;
  // 이미 후원이 있는 화면은 바꿀 수 없다. QR에 주소가 들어가므로 영상을 만들기 전에 새 주소로 바꾼다
  if (mine.sent && (await store.gifts(mine.id).catch(() => [])).length) { mine.id = store.newId(); mine.sent = false; mine.moved = true; }
  let job = null, stopped = false; const reel = reelNow(), meter = h('progress', { max: 1, value: 0, 'aria-label': 'Making the reel' }), text = h('p', { role: 'status' }, '0%');
  const cancel = h('button', { type: 'button', class: 'button plain', onclick: () => { stopped = true; job?.cancel(); } }, 'Cancel'), still = h('canvas', { width: 360, height: 640, 'aria-hidden': 'true' });
  root.replaceChildren(h('h1', {}, `Making ${reel.name}’s reel`), h('div', { class: 'desk making' }, still, h('div', {}, meter, text, h('p', {}, 'This happens on your device. Keep this tab open.'), cancel)));
  const p = player(still, reel); p.pause();
  // 후원 화면을 올릴 수 없으면 QR 없이 만든다
  const closed = isPet() ? null : await store.ready().then(() => null, known); if (closed) { reel.qr = null; p.update(reel); }
  if (stopped) { if (root.isConnected) { go('story'); say('Cancelled. Nothing was saved.'); } return; }
  const t0 = performance.now(); job = makeVideo(reel, (v, retry) => { if (!root.isConnected && performance.now() - t0 > 1000) return job.cancel(); meter.value = v; text.textContent = `${retry ? 'Starting the video again. ' : ''}${Math.round(v * 100)}%`; if (matchMedia('(prefers-reduced-motion: no-preference)').matches) p.seek(Math.floor(v * 449)); });
  let video = null, why = null;
  try { video = await job.promise; } catch (e) {
    if (e.code === 'cancelled') { if (root.isConnected) { go('story'); say('Cancelled. Nothing was saved.'); } return; }
    if (e.code !== 'unsupported') console.warn(e);
    why = WHY[e.code] ?? WHY.encode;
  }
  const card = await makeCard(reel).catch(() => null), ms = Math.round(performance.now() - t0);
  if (!video && !card) why = 'We couldn’t make the video or the image card. Edit the story and try again.';
  if (mine.kind === 'pet') {
    await store.savePet({ id: mine.id, at: Date.now(), name: reel.name, captions: reel.captions, photos: mine.photos.map(({ blob, mode, focus }) => ({ blob, mode, focus })), helps: mine.help.id, video, card: video ? null : card, why, full: null });
    mine.result = { pet: true };
    if (mine === draft && root.isConnected) location.replace(`#/p/${mine.id}`);
    return;
  }
  const twins = [...new Map(mine.photos.filter((x) => x.twin).map((x) => [x.twin.id, x.twin])).values()];
  const campaign = { id: mine.id, at: Date.now(), shelter: SHELTER, name: reel.name, captions: reel.captions, need: needOf(), match: { sponsor: SPONSOR, limit: matchLimit(needOf().cents) }, photos: mine.photos.map(({ blob, mode, focus, embedding, hash, notPet, sample }) => ({ blob, mode, focus, embedding, hash, notPet, sample })), review: twins, checks: [], stats: structuredClone(mine.stats), sent: false, video };
  cancel.disabled = true; meter.removeAttribute('value'); mine.result = { campaign, reel, card, why, moved: mine.moved, ms, trouble: closed };
  if (closed) mine.result.saved = await store.saveCampaign(campaign);
  else {
    text.textContent = 'Putting the giving page online'; await putOnline(mine);
    if (mine.result.trouble) { text.textContent = 'The giving page didn’t go online. Removing the QR code'; await swap(mine); }
  }
  if (mine === draft && root.isConnected) { finished(root, mine.result); $('h1', root).tabIndex = -1; $('h1', root).focus(); }
}

const known = (e) => { if (!e.code) throw e; return e; };
/** 올렸는지에 맞춰 QR을 넣거나 뺀 영상으로 바꾼다 */
async function swap(mine) { const r = mine.result; Object.assign(r, await remake(r.campaign, !r.trouble)); r.saved = await store.saveCampaign(r.campaign); }
/** 올리고, 되든 안 되든 이 브라우저에 남긴다. 안 됐으면 이유를 result.trouble에 둔다. */
async function putOnline(mine) {
  const r = mine.result; r.trouble = null;
  try { await store.register(r.campaign); mine.sent = true; } catch (e) { if (!e.code) throw e; r.trouble = e; if (e.code === 'taken') mine.id = store.newId(); }
  r.saved = await store.saveCampaign(r.campaign);
}

const SAVED = {
  'no-video': () => 'This browser may be short on storage, so the video wasn’t saved. Download it now.',
  tab: (online, file) => `This browser may be out of storage, so your copy wasn’t saved. ${file ? 'Download it now. ' : ''}${online ? 'The giving page is online, but you can delete it yourself only until you close this tab.' : 'It’s gone when you close this tab.'}`,
};

function finished(root, { campaign: c, reel, card, why, saved, moved, trouble }) {
  const mine = draft, kind = c.video ? 'reel' : 'card';
  const name = slug(c.name), file = c.video ? new File([c.video], `${name}-reel.mp4`, { type: 'video/mp4' }) : card && new File([card], `${name}-card.png`, { type: 'image/png' }), url = linkOf(c.id);
  const share = file && navigator.canShare?.({ files: [file] }) && h('button', { type: 'button', class: 'button plain', onclick: () => navigator.share({ files: [file], title: `Help ${c.name}`, text: `${c.name} needs ${rm(c.need.cents)} for ${c.need.label.toLowerCase()}. Contest demo: payments are simulated and no money moves.${trouble ? '' : ' ' + url}` }).catch((e) => { if (e.name !== 'AbortError') say('Sharing didn’t work. Download the file instead.'); }) }, 'Share');
  root.replaceChildren(h('h1', {}, file ? `${c.name}’s ${kind} is ready` : 'No download is ready'),
    h('div', { class: 'desk ready share-desk' }, c.video ? reelView(c, reel) : card ? h('img', { class: 'card', src: URL.createObjectURL(card), alt: `Card asking for ${rm(c.need.cents)} for ${c.need.label}${trouble ? '' : ', with a QR code'}` }) : h('p', {}, trouble ? 'Your photos and story are still here.' : 'The giving page still works.'),
      h('div', { class: 'share-sheet' }, !c.video && h('p', { class: 'note' }, why ?? WHY.encode), SAVED[saved] && h('p', { class: 'note' }, SAVED[saved](c.sent, file)),
        file && h('p', {}, c.video ? 'The last three seconds show ' : 'The card shows ', h('span', { class: 'mark-money' }, rm(c.need.cents)), ` for ${c.need.label.toLowerCase()}${trouble ? '.' : ', with a QR code that opens the giving page.'}`),
        trouble && h('div', { class: 'note', id: 'not-online' }, h('p', {}, h('strong', {}, 'The giving page isn’t online yet. '), trouble.message), file && h('p', {}, trouble.code === 'taken' ? 'Try again to get a new giving page.' : `The ${kind} has no QR code for now. We’ll add one when the page goes online.`),
          h('p', {}, h('a', { href: `#/c/${seed.id}` }, 'Try giving on our example, Kopi'))),
        moved && !trouble && h('p', { class: 'small' }, 'Your earlier page already has gifts, so it stays as it is. We made a new giving page.'),
        h('p', {}, !trouble ? h('a', { class: 'button big', href: `#/c/${c.id}` }, 'Open the giving page') : trouble.code === 'taken' ? h('button', { type: 'button', class: 'button big', onclick: () => { mine.result = null; render(root); } }, 'Try again')
          : h('button', { type: 'button', class: 'button big', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Trying again'; await putOnline(mine); if (!mine.result.trouble) { e.target.textContent = 'Adding the QR code'; await swap(mine); } if (root.isConnected) { finished(root, mine.result); say(mine.result.trouble?.message ?? 'The giving page is online.'); } } }, 'Put the giving page online')),
        h('div', { class: 'actions' }, c.video && h('button', { type: 'button', class: 'button plain', onclick: () => download(c.video, `${name}-reel.mp4`) }, 'Download video'), card && h('button', { type: 'button', class: 'button plain', onclick: () => download(card, `${name}-card.png`) }, 'Download card'), share),
        noticed(c),
        !trouble && h('p', { class: 'small' }, `Anyone with the link can open the giving page until ${day(c.expires)}. You can delete it there sooner.`),
        h('p', { class: 'actions' }, h('a', { href: '#/make/story' }, 'Edit the story'), h('a', { href: '#/make/photos', onclick: reset }, 'Start another')))));
}
