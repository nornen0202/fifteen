import { h } from './dom.js';
import { rm } from './money.js';
import { DAILY, PIN_UNTIL } from './rules.js';
import { credits } from './seed.js';
import { store } from './store.js';

const pct = (x) => `${+(x * 100).toFixed(1)}%`, exact = (ringgit) => rm(Math.round(ringgit * 100), true);
/** 비용과 모금의 가정 계산. 값은 src/phase4/economics.py가 economics.json에 쓴다. 못 읽으면 이 절만 뺀다. */
const sums = async () => {
  const e = await (await fetch('/economics.json')).json(), u = e.users, n = e.active_users.toLocaleString('en-MY'), cost = e.cost;
  return [h('h2', {}, 'What it could raise, and what it costs to run'),
    h('p', {}, `This isn’t a forecast. It’s a sum based on assumptions we chose, for a month with ${n} active users: ${u.visitors} visitors who open a link or QR code, ${u.pet_owners} pet owners and ${u.volunteers} shelter volunteers.`),
    h('table', { class: 'sums' }, h('thead', {}, h('tr', {}, ['Case', 'Gifts', 'Each', 'Shelters get'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, e.scenarios.map((s) => h('tr', {}, h('th', { scope: 'row' }, s.name, h('small', {}, `${pct(s.visitor_rate)} of visitors and ${pct(s.pet_rate)} of pet owners give`)), h('td', {}, String(s.gifts)), h('td', {}, rm(s.gift_rm * 100)), h('td', {}, exact(s.shelter_rm)))))),
    h('p', {}, 'The high case uses published rates for well-known US charities and for apps people had already installed. The other two use a half and a quarter of those rates. The gift sizes follow what one Malaysian fundraising platform says most donors give to medical campaigns. What shelters get is after payment fees. Sponsors aren’t counted, because we don’t have one.'),
    h('p', {}, `Running it for ${n} active users would cost $${cost.free_plan_usd} a month on Cloudflare’s free plan, which has room for about ${cost.free_plan_months} months of giving pages. The paid plan starts at $${cost.paid_plan_usd}, or about ${rm(cost.paid_plan_rm * 100)}. That wouldn’t come out of gifts. Photo checks and videos add nothing, because they run on people’s own devices.`)];
};

/** part: 'credits'면 사진 저작자 목록에서 시작한다 */
export async function howPage(part) {
  const c = await credits(), money = await sums().catch(() => []), row = (...cells) => h('tr', {}, h('th', { scope: 'row' }, cells[0]), cells.slice(1).map((t) => h('td', {}, t)));
  const photo = (p) => h('li', {}, h('a', { href: p.source, rel: 'noopener' }, p.title), ` by ${p.author}`);
  return h('article', { class: 'page narrow how' },
    h('h1', {}, 'How it works'),
    h('h2', {}, 'Photo checks run on your device'),
    h('p', {}, 'A small model (5.0 MB) runs in your browser. It suggests a cover, points out photos where it can’t find a cat or dog, and compares new photos with those in campaigns you made here and in our example. The first time, your browser also downloads the engine that runs the model, so making a first reel with the sample photos downloads about 10 MB in all.'),
    h('p', {}, 'It gives suggestions only. You choose the cover and the order, and a warning never blocks you.'),
    h('h2', {}, 'What we measured'),
    h('table', { class: 'facts' }, h('thead', {}, h('tr', {}, ['Check', 'Result', 'Our target', 'Met?'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {},
        row('Predicting a photo’s Pawpularity score', 'Error (RMSE) 18.40, range 17.54 to 19.27', '18.5 or lower', 'Yes, with no margin'),
        row('Putting two clearly different photos in the right order', '76.9% of pairs', '60% or higher', 'Yes'),
        row('Spotting photos without a cat or dog', '98.8% spotted across six kinds of photo, such as food, rooms and people. Other animals, such as rabbits and birds, are harder: 70.6%. Real pets wrongly flagged: 1.4% in one photo source, 5.4% in another', '90% or higher, and 5% or lower', 'No, so it only warns'),
        row('Spotting edited copies of a used photo', '99.6% spotted, 0.9% wrongly flagged', '90% or higher, and 5% or lower', 'Yes, for copies we made'))),
    h('p', {}, 'The 1.4% and the last row use photos that had earlier helped us compare models. All the other results come from photos we had set aside until the final tests.'),
    h('h2', {}, 'What we don’t know'),
    h('ul', {}, ['Whether a suggested cover brings more views, gifts or adoptions. We haven’t tested that with people.', 'Whether matching or pet reels bring in more gifts here. We haven’t tested that either.', 'How fast this runs on a cheaper phone. We timed one high-end phone: 34 ms to run the model on a photo, and 2.1 seconds to make a reel.', 'Whether it recognises the same animal in a newly taken photo.', 'How well it finds real screenshots of a used photo. At first it missed more than half of the ones we made. It now trims plain borders before comparing, and found 299 of 300, but those were development photos in one made-up screen layout.', 'Whether it stops automated sign-ups. A few plain rules leave a note for the person who made a page when, for example, a form is filled in within a second. The rules never block a page. They flagged most tricks we simulated, but none of the runs that used a new device for every made-up shelter. We have no real records to test on.'].map((t) => h('li', {}, t))),
    h('h2', {}, 'Who pays, and who gets the money'),
    h('ul', {}, ['A donor gives to one need for one animal. The payment goes to the shelter directly, less the payment provider’s fee. A gift can’t be bigger than what’s still needed plus the fee, except that RM10 is always accepted.', 'A sponsor adds RM1 for every RM1 a donor gives, before the fee. It adds up to half of the request, and never more than what’s still needed.', 'A pet owner can make a reel of their own pet for free. It ends with a shelter animal. A gift of RM10 or more to that animal opens a larger version and a choice of ending.', 'Fifteen takes no share and never holds the money.'].map((t) => h('li', {}, t))),
    money,
    h('h2', {}, 'What we store'),
    h('p', {}, 'Making a shelter reel puts a giving page online. For that we store the name, the lines, the need, smaller copies of the photos (1,080 pixels at most, without location or camera details) and the ledger. Anyone with the link can see them. We also store numbers that describe each photo and, for each field, how long it took to fill in, how many characters it had and whether it was pasted. We use these only to spot reused photos and automated sign-ups. The numbers aren’t shown to anyone. If a photo looks similar to one on another page, the giving page says so. Anything else the rules notice goes only to the person who made the page.'),
    h('ul', {}, [`A page made with the demo shelter closes after ${store.keepDays} days, and we delete it within a day of that. For up to 7 more days, we could still restore deleted text from the database’s history, but not the photos. The page from our demo video is the exception: it stays until ${new Date(PIN_UNTIL).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}, and its gifts reset every hour. You can delete yours sooner from its giving page, in the browser that made it. That browser holds the key, and we store only a scrambled copy of it.`, 'To have a page removed that you can’t delete yourself, open it, choose “Report this page” at the bottom and pick the last reason. A person decides, so it isn’t instant.', 'Once a confirmed shelter’s page has a gift, the person who made it can’t delete it, so the ledger stays public.', 'Anyone can report a giving page. We store the page, the reason and the time, and nothing about who reported it. Reports alone never take a page down.', 'Videos stay on your device. A visitor’s browser draws the reel again from the photos.', 'Pet photos and pet reels stay on your device.', 'A page for a new shelter isn’t listed and can’t take gifts until a person has confirmed the shelter. The demo shelter is already confirmed, so you can try everything.', 'We don’t ask donors for a name, email or card number, and we don’t store IP addresses. We use them only in the moment, to limit how many requests one address can send. A random number stands for the browser that made a page. We scramble it, and erase it within two days.', `This demo takes up to ${DAILY.campaigns} new pages a day, so we count the pages made each day and the size of their photos.`, 'We ask search engines not to list this site.', 'Gifts to Kopi, our example, stay in your own browser.'].map((t) => h('li', {}, t))),
    h('h2', {}, 'What is simulated'),
    h('p', {}, 'This is a contest demo. It isn’t connected to PetFinder.my. What’s simulated: every payment, gift, match and ledger entry. The shelter, the sponsor, the animals’ names and their stories are made up. Payment fees are the public rates of Billplz, a Malaysian payment provider, as of 28 December 2026, not rates we’ve agreed with anyone: 1.5% for e-wallets and QR, and RM1.25 for FPX. We assume none for the sponsor.'),

    h('h2', { 'data-start': part === 'credits' }, 'Photo credits'),
    h('p', {}, 'The photos below come from Open Images and are listed under ', h('a', { href: c.license_url, rel: 'noopener' }, c.license), '. Each set shows one real animal, photographed by one person. The names and stories here are made up. We compressed the photos, and reels crop them.'),
    h('h3', {}, 'Oyen'), h('ul', {}, c.oyen.map(photo)), h('h3', {}, 'Kopi'), h('ul', {}, c.kopi.map(photo)),
    h('h3', {}, 'Kelabu, the cat in our demo video'), h('ul', {}, c.kelabu.map(photo)));
}
