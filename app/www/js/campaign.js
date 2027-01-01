// 후원 화면과 공개 장부
import { $, day, download, h, missing, say, slug } from './dom.js';
import { METHODS, SPONSOR, amountProblem, feeOf, ledger, matchOf, maxGift, netOf, parseCents, rm, tooMuch } from './money.js';
import { REPORTS } from './rules.js';
import { seed } from './seed.js';
import { store } from './store.js';
import { noticed, reelOf, reelView, remake, similarNote } from './view.js';

const notFound = () => missing(`This page isn’t online. We delete pages made with the demo shelter after ${store.keepDays} days, and the person who made one can delete it sooner. We can also take a page down.`);
const reload = async () => { const { show } = await import('./main.js'); return show(); };

/** 페이지는 지웠지만 사진이 아직 남았을 때. 지운 페이지의 후원 양식을 그대로 두지 않도록 화면을 바꾼다. */
function photosLeft(name) {
  const title = h('h1', { tabIndex: -1 }, `${name}’s page is deleted`);
  $('#main').replaceChildren(h('section', { class: 'page narrow' }, title, h('p', {}, 'We couldn’t delete the photos just now, so our server will try again within the hour.'), h('p', {}, h('a', { class: 'button', href: '#/' }, 'Go to the start'))));
  document.title = `${title.textContent} | Fifteen`; scrollTo(0, 0); title.focus({ preventScroll: true });
}
/** 지우기. 두 번 눌러야 지운다. */
function remover(c, first, ask, sure) {
  const box = h('div', { class: 'remove' }), error = h('p', { class: 'error', role: 'alert', hidden: true });
  const start = () => { box.replaceChildren(h('button', { type: 'button', class: 'button plain', onclick: confirm }, first)); };
  const confirm = () => {
    const yes = h('button', { type: 'button', class: 'button', onclick: async () => { yes.disabled = true; try { const photos = await store.remove(c.id); if (photos === 'later') return photosLeft(c.name); location.hash = '#/'; say(`${c.name}’s page is deleted.`); } catch (e) { yes.disabled = false; error.textContent = e.message; error.hidden = false; } } }, sure);
    box.replaceChildren(h('p', {}, ask), error, h('p', { class: 'actions' }, yes, h('button', { type: 'button', class: 'button plain', onclick: () => { start(); $('button', box).focus(); } }, 'Keep it'))); yes.focus();
  };
  start(); return box;
}
/** 실제 보호소의 장부는 후원이 온 뒤로 지울 수 없다. 서버가 거절하는 것이 규칙이고 여기는 미리 말해 준다. */
const manage = (c, gifts) => c.mine && h('section', { class: 'yours' }, h('h2', {}, 'You made this page'), noticed(c),
  h('p', {}, c.shelter.id === 'demo' ? `We delete it on ${day(c.expires)}. You can delete it now if you’d rather.` : gifts ? 'It has gifts, so its ledger stays public and the page can’t be deleted.' : `${c.expires ? `We delete it on ${day(c.expires)} unless a gift arrives. ` : ''}You can delete it until the first gift arrives. After that, its ledger stays public.`),
  (c.shelter.id === 'demo' || !gifts) && remover(c, 'Delete this page', `This deletes ${c.name}’s photos, story and ledger for everyone, and the copy saved in this browser. Copies people already downloaded stay with them.`, 'Delete for good'));

/** 내가 만들었지만 지금 열려 있지 않은 캠페인: 올리지 못함, 닿지 못함, 끝남. 영상은 여기서 내려받을 수 있다. */
const AWAY = {
  unsent: ['isn’t online yet', 'We couldn’t put this page online, so we left out the QR code. Try putting the page online again.'],
  offline: ['can’t be reached', ''],
  ended: ['is closed', 'It isn’t online any more, so its QR code opens nothing. The copy in this browser is still here.'],
};
function awayPage(c) {
  const [title, message] = AWAY[c.state], note = h('p', { class: 'note', role: 'alert', hidden: true });
  const text = c.state === 'unsent' && c.video ? 'We couldn’t put it online when you made the reel, so the reel has no QR code yet. When the page goes online, we make the reel again with the code.' : message;
  const send = h('button', { type: 'button', class: 'button big', onclick: async () => { send.disabled = true; note.hidden = true; try { await store.register(c); send.textContent = 'Adding the QR code'; await store.saveCampaign(c); await remake(c, true); await store.saveCampaign(c); await reload(); say('The giving page is online.'); } catch (e) { send.disabled = false; send.textContent = 'Put the giving page online'; note.textContent = e.message; note.hidden = false; } } }, 'Put the giving page online');
  return h('div', { class: 'page narrow' }, h('h1', {}, `${c.name}’s page ${title}`), h('p', {}, text || c.trouble),
    c.state === 'unsent' && [h('p', {}, `Once it’s online, anyone with the link can see the photos, the name and the story for ${store.keepDays} days.`), note],
    h('div', { class: 'actions' }, c.state === 'unsent' ? send : c.state === 'offline' ? h('button', { type: 'button', class: 'button big', onclick: reload }, 'Try again') : h('a', { class: 'button', href: '#/make/photos' }, 'Make a new reel'), c.video && h('button', { type: 'button', class: 'button plain', onclick: () => download(c.video, `${slug(c.name)}-reel.mp4`) }, 'Download video')),
    c.state !== 'offline' && remover(c, 'Delete my copy', 'This deletes the copy saved in this browser.', 'Delete for good'));
}
/** 신고. 이유만 고른다. 데모에는 늘 지켜보는 사람이 없으므로 곧 처리된다고 말하지 않는다. */
function reporter(c) {
  const error = h('p', { class: 'error', role: 'alert', hidden: true }), fail = (t) => { error.textContent = t; error.hidden = false; }, send = h('button', { type: 'submit', class: 'button plain' }, 'Send report');
  const form = h('form', { noValidate: true, onsubmit: async (e) => {
    e.preventDefault(); const reason = new FormData(form).get('reason'); if (!reason) return fail('Choose a reason first.');
    send.disabled = true; try { await store.report(c.id, reason); } catch (err) { send.disabled = false; if (!err.code) throw err; return fail(err.message); }
    const done = h('p', { tabIndex: -1 }, 'Your report is saved. The page stays up for now, because reports alone don’t take a page down.'); box.replaceChildren(done); done.focus();
  } }, h('fieldset', {}, h('legend', {}, 'What’s wrong with it?'), h('div', { class: 'choices' }, Object.entries(REPORTS).map(([k, t]) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'reason', value: k, onchange: () => { error.hidden = true; } }), h('span', {}, t))))),
    h('p', { class: 'small' }, 'We save the page, the reason and the time, and nothing about you.'), error, send);
  const box = h('div', { class: 'report' }, h('details', {}, h('summary', {}, 'Report this page'), form)); return box;
}
/** 영상 속 QR이 여는 페이지(server/ops.mjs의 pin). 장부가 매시간 비워지는 까닭과 사진의 저작자를 알린다 */
const pinnedNote = (c) => c.pinned && h('p', { class: 'note' }, 'This page is from our demo video. Gifts reset every hour. ', h('span', { class: 'credit-link' }, h('a', { href: '#/how/credits' }, 'See who took the photos'), '.'));
const simulated = () => h('p', { class: 'simulated', role: 'note' }, 'Simulated payment. No money moves.');
const bar = (l, goal) => h('div', { class: 'bar', role: 'img', 'aria-label': `${rm(l.received)} of ${rm(goal)} received` }, h('span', { style: `width:${Math.min(100, l.received / goal * 100)}%` }));

const sponsorOf = (c) => c.match?.sponsor.name ?? SPONSOR.name;
/** 후원사가 하는 일과 남은 한도. 재촉하지 않고 사실만 적는다. */
const matchLine = (c, l) => (l.matchLeft ? `${sponsorOf(c)} adds RM1 for every RM1 you give. It has ${rm(l.matchLeft)} of ${rm(l.limit)} left for ${c.name}.` : `${sponsorOf(c)}’s ${rm(l.limit)} for ${c.name} is used up, so gifts are no longer matched.`);

let refused = null; // 방금 한도를 넘어 거절된 후원 { id, cents, method, text }. 새 장부로 화면을 다시 그린 뒤 이유와 새 한도를 보여 준다
export async function givePage(id, query) {
  const again = refused?.id === id ? refused : null; refused = null;
  const c = await store.campaign(id);
  if (!c) return notFound();
  if (c.state !== 'live') return awayPage(c);
  const goal = c.need.cents, gifts = await store.gifts(id), l = ledger(goal, gifts, c.match?.limit), asked = query?.get('pet') ? await store.pet(query.get('pet')) : null, pet = asked?.full && !await store.giftFor(asked.id) ? asked : null;
  const error = h('p', { class: 'error', id: 'amount-error', hidden: true }), other = h('input', { type: 'text', inputMode: 'decimal', id: 'other-amount', autocomplete: 'off', 'aria-describedby': 'amount-most amount-error', placeholder: 'RM' }), most = h('p', { class: 'small', id: 'amount-most', hidden: true });
  const otherBox = h('label', { class: 'field other', hidden: true, for: 'other-amount' }, 'Your amount in ringgit', other), sum = h('dl', { class: 'sum' });
  const choice = (name, value, text, checked, note) => h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked }), h('span', {}, text, note && h('small', {}, note)));
  const failed = h('p', { class: 'error', role: 'alert', hidden: true });
  const form = h('form', { class: 'give', noValidate: true },
    h('fieldset', {}, h('legend', {}, 'Amount'), h('div', { class: 'choices four' }, choice('amount', '1000', 'RM10'), choice('amount', '2500', 'RM25', !again), choice('amount', '5000', 'RM50'), choice('amount', 'other', 'Other', !!again)), otherBox, most, error),
    h('fieldset', {}, h('legend', {}, 'Pay with'), h('div', { class: 'choices' }, Object.entries(METHODS).map(([k, m], i) => choice('method', k, m.label, again ? k === again.method : i === 0, m.note)))),
    h('p', { class: 'small match' }, matchLine(c, l)), sum,
    h('details', {}, h('summary', {}, 'About the fees and the match'), h('p', {}, 'The fees are the public rates of Billplz, a Malaysian payment provider, as of 28 December 2026: 1.5% for e-wallets and QR, and a flat RM1.25 for FPX. We have no contract with it, and a shelter’s own rates may differ.'),
      h('p', {}, `${sponsorOf(c)} is made up. It matches what you give before the fee, up to half of the request, and never more than what’s still needed. We assume its payments carry no fee.`)),
    failed, h('button', { class: 'button big', type: 'submit' }));
  const cents = () => { const v = new FormData(form).get('amount'); return v === 'other' ? parseCents(other.value) : Number(v); }, method = () => new FormData(form).get('method');
  const problem = (a) => amountProblem(a) ?? (a > maxGift(l.left, method()) ? tooMuch(l.left, method()) : null);
  const draw = () => {
    // 지금 받을 수 있는 한도를 넘는 금액은 고를 수 없게 하고, 직접 입력 칸에는 한도를 미리 적는다. 한도는 결제 방법에 따라 다르다
    const max = maxGift(l.left, method()), fixed = [...form.querySelectorAll('[name=amount]:not([value=other])')]; for (const r of fixed) r.closest('label').hidden = Number(r.value) > max;
    if (fixed.some((r) => r.checked && Number(r.value) > max)) fixed.findLast((r) => Number(r.value) <= max).checked = true;
    const isOther = new FormData(form).get('amount') === 'other', a = cents(), bad = problem(a), over = isOther && !amountProblem(a) && !!bad;
    otherBox.hidden = most.hidden = !isOther; most.textContent = `Up to ${rm(max)}${netOf(max, method()) >= l.left ? `. After the fee, that covers the ${rm(l.left)} still needed` : ''}.`;
    if (over) { error.textContent = bad; error.hidden = false; other.setAttribute('aria-invalid', 'true'); }
    if (!bad) { error.hidden = true; other.removeAttribute('aria-invalid'); }
    const fee = bad ? 0 : feeOf(a, method()), match = bad ? 0 : matchOf(l, a, method()), row = (k, note, v, cls) => h('div', { class: cls }, h('dt', {}, k, h('small', {}, note)), h('dd', {}, bad ? '–' : v));
    sum.replaceChildren(row('You give', `for ${c.name}’s ${c.need.label.toLowerCase()}`, rm(a ?? 0, true)), row('Payment fee', 'kept by the payment provider', `−${rm(fee, true)}`), row(`${sponsorOf(c)} adds`, l.matchLeft && !match && !bad ? 'nothing, your gift covers what’s left' : l.matchLeft ? 'to match your gift' : 'nothing, the match is used up', `+${rm(match, true)}`), row(`${c.shelter.name} receives`, 'paid to the shelter directly', rm((a ?? 0) - fee + match, true), 'net'));
    $('button[type=submit]', form).textContent = bad ? 'Give' : `Give ${rm(a)}`;
  };
  form.addEventListener('input', draw);
  form.addEventListener('change', (e) => { if (e.target.value === 'other') other.focus(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = cents(), bad = problem(a);
    if (bad) { error.textContent = bad; error.hidden = false; other.setAttribute('aria-invalid', 'true'); other.focus(); say(bad); return; }
    const button = $('button[type=submit]', form); button.disabled = true;
    let done; try { done = await store.give(id, a, method(), pet?.id); } catch (err) {
      if (!err.code) throw err;
      if (err.code === 'too-much') { refused = { id, cents: a, method: method(), text: err.message }; await reload(); return say(err.message); } // 그 사이 다른 후원이 왔다. 장부, 매칭, 한도를 모두 새로 그린다
      if (err.code === 'done' || err.code === 'gone' || err.code === 'unverified' || err.code === 'gifts-closed') { await reload(); return say(err.message); }
      button.disabled = false; failed.textContent = err.message; failed.hidden = false; return;
    }
    const { gift, saved } = done; justGave = { id: gift.id, saved, pet }; location.hash = `#/c/${id}/ledger`;
  });
  if (again) { other.value = String(maxGift(l.left, again.method) / 100); failed.textContent = `We didn’t record your ${rm(again.cents)} gift. ${again.text}`; failed.hidden = false; }
  draw();
  const request = h('div', { class: 'request' },
    h('h1', {}, `Help ${c.name}`),
    h('p', { class: 'need' }, c.need.label),
    h('p', { class: 'price', style: `--n:${rm(goal).length}` }, h('span', { class: 'mark-money' }, rm(goal)), h('span', { class: 'goal-label' }, ' requested')),
    bar(l, goal), h('p', { class: 'received' }, h('strong', {}, rm(l.received)), ' received, ', h('strong', {}, rm(l.left)), ' to go'));
  const destination = h('div', { class: 'destination' },
    h('p', { class: 'route-of-money' }, h('strong', {}, `Recipient: ${c.shelter.name}`), 'The shelter takes payment directly. Fifteen takes no share and never holds the money.'),
    h('p', { class: 'book-link' }, h('a', { href: `#/c/${id}/ledger` }, 'See the public ledger')));
  const film = reelView(c, c.video ? null : await reelOf(c));
  const notes = [pinnedNote(c), similarNote(c), pet && !l.done && h('p', { class: 'note' }, `Any gift from RM10 opens the full version of ${pet.name}’s reel. It goes to ${c.name}’s shelter, less the payment fee.`)];
  const payment = l.done ? h('div', { class: 'give done' }, h('h2', {}, 'This need is paid for'), h('p', {}, `${c.shelter.name} has received ${rm(l.received)} for ${c.name}. The ledger shows every gift.`), h('a', { class: 'button', href: `#/c/${id}/ledger` }, 'Open the ledger'), c.pinned && h('p', {}, h('a', { href: `#/c/${seed.id}` }, 'Try giving on our example, Kopi')))
      : c.paused ? h('div', { class: 'give done' }, h('h2', {}, 'Gifts are switched off for now'), h('p', {}, 'The ledger is still open. You can try the whole giving flow on our example, Kopi.'), h('a', { class: 'button', href: `#/c/${seed.id}` }, 'Try it with Kopi'))
      : !c.open ? h('div', { class: 'give done' }, h('h2', {}, 'Gifts aren’t open yet'), h('p', {}, `We haven’t confirmed ${c.shelter.name} yet. Until a person has checked that it’s a real shelter, this page can’t take gifts and isn’t listed anywhere.`)) : form;
  return h('div', {}, simulated(), h('div', { class: 'page give-page' },
    h('section', { class: 'ask' }, request, destination),
    h('div', { class: 'payment-panel' }, notes, payment),
    h('div', { class: 'campaign-film' }, film),
    manage(c, gifts.length), !c.mine && !c.example && reporter(c)));
}

/** 좁은 화면의 장부: 후원과 매칭을 한 묶음으로, 최근 것부터 세 건. 나머지는 접는다. 값은 모두 ledger()가 계산한 것이다. */
function slips(c, l, goal, newId) {
  const line = (k, v, cls) => h('div', { class: cls }, h('dt', {}, k), h('dd', {}, v));
  const slip = (g) => h('li', { class: g.id === newId ? 'new' : '' }, h('p', { class: 'when' }, h('b', {}, 'Simulated gift'), h('span', {}, day(g.at))), h('dl', {}, line('Gift', rm(g.cents, true)), line(`Fee, ${METHODS[g.method].label}`, `−${rm(g.fee, true)}`), line(`Match from ${sponsorOf(c)}`, `+${rm(g.match, true)}`), line(`${c.shelter.name} received`, rm(g.shelter, true), 'net'), line('To go', rm(g.left, true))));
  const all = [...l.groups].reverse(), rest = all.slice(3);
  return h('div', { class: 'slips' }, h('p', { class: 'when asked' }, h('b', {}, `Request: ${c.need.label}, ${rm(goal)}`), h('span', {}, day(c.at))),
    all.length > 0 && h('ol', {}, all.slice(0, 3).map(slip)), rest.length > 0 && h('details', {}, h('summary', {}, `Show all ${all.length} gifts`), h('ol', {}, rest.map(slip))));
}

let justGave = null;
export async function ledgerPage(id) {
  const c = await store.campaign(id, { bare: true });
  if (!c) return notFound();
  if (c.state !== 'live') return awayPage(c);
  const goal = c.need.cents, l = ledger(goal, await store.gifts(id), c.match?.limit), new_ = justGave && l.rows.find((r) => r.id === justGave.id), lost = new_ && !justGave.saved, pet = new_ && justGave.pet, match = new_?.match ?? 0;
  justGave = null;
  if (new_) say(`Your simulated ${rm(new_.cents)} gift is in the ledger.`);
  return h('div', {}, simulated(), h('div', { class: 'page ledger-page' },
    h('h1', {}, `${c.name}’s ledger`),
    new_ && h('p', { class: 'thanks' }, `Your simulated ${rm(new_.cents)} gift is in the ledger. ${match ? `${sponsorOf(c)} added ${rm(match)}. ` : ''}${c.shelter.name} would receive ${rm(new_.net + match, true)}.`),
    pet && h('p', {}, h('a', { class: 'button big', href: `#/p/${pet.id}` }, `Open ${pet.name}’s full version`)),
    pinnedNote(c),
    lost && h('p', { class: 'note' }, 'This browser is out of storage, so this entry disappears when you close the tab.'),
    h('p', { class: 'balance' }, h('span', { class: 'mark-money' }, rm(l.received)), ` received of ${rm(goal)} for ${c.need.label.toLowerCase()}. `, l.done ? `This need is paid for.${l.received > goal ? ` That’s ${rm(l.received - goal)} more than the request, because the smallest gift is RM10.` : ''}` : `${rm(l.left)} to go.`),
    h('p', {}, l.matched ? `${rm(l.received - l.matched)} came from gifts and ${rm(l.matched)} from ${sponsorOf(c)}. ` : '', l.done ? '' : l.matchLeft ? `${sponsorOf(c)} can still match ${rm(l.matchLeft)}.` : `${sponsorOf(c)}’s ${rm(l.limit)} is used up.`),
    slips(c, l, goal, new_?.id),
    h('table', { class: 'book' }, h('caption', { class: 'sr' }, `Requests and simulated gifts for ${c.name}`),
      h('thead', {}, h('tr', {}, ['Date', 'Entry', 'Gift', 'Fee', 'Received', 'To go'].map((t, i) => h('th', { scope: 'col', class: i > 1 ? 'n' : '' }, t)))),
      h('tbody', {}, h('tr', {}, h('td', {}, day(c.at)), h('td', {}, `Request: ${c.need.label}`), h('td', { class: 'n' }), h('td', { class: 'n' }), h('td', { class: 'n' }), h('td', { class: 'n' }, rm(goal, true))),
        l.rows.map((r) => h('tr', { class: new_ && r.id.replace('-match', '') === new_.id ? 'new' : '' }, h('td', {}, day(r.at)), h('td', {}, r.kind === 'match' ? 'Simulated match' : 'Simulated gift', h('small', {}, r.kind === 'match' ? sponsorOf(c) : METHODS[r.method].label)), h('td', { class: 'n' }, rm(r.cents, true)), h('td', { class: 'n' }, rm(r.fee, true)), h('td', { class: 'n' }, rm(r.net, true)), h('td', { class: 'n' }, rm(r.left, true)))))),
    h('p', { class: 'small' }, 'Entries are recorded automatically when a simulated gift is made.'),
    h('p', { class: 'actions' }, !l.done && c.open && !c.paused && h('a', { class: 'button', href: `#/c/${id}` }, `Give to ${c.name}`), h('a', { class: 'button plain', href: '#/make/photos' }, 'Make a reel'))));
}
