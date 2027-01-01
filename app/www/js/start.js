import { h } from './dom.js';
import { store } from './store.js';
import { seed } from './seed.js';
import { reelOf, reelView } from './view.js';

export async function startPage() {
  const [example, mine, pets] = await Promise.all([seed.campaign(), store.mine(), store.pets()]);
  const intro = h('section', { class: 'pitch' },
    h('h1', {}, 'Fifteen seconds that ask for one thing'),
    h('p', { class: 'lead' }, 'Add shelter photos. Get a vertical video with one need, one price and an online giving page. No real money moves in this demo.'));
  const make = h('a', { class: 'button big', href: '#/make/photos' }, 'Make a reel');
  const pet = h('section', { class: 'second' },
    h('h2', {}, 'Have a pet of your own?'),
    h('p', {}, 'Their photos stay on this device. The reel ends with a shelter animal who still needs help.'),
    h('p', {}, h('a', { class: 'button plain', href: '#/pet/photos' }, 'Make my pet’s reel')));
  const recent = mine.length + pets.length > 0 && h('section', { class: 'mine' }, h('h2', {}, 'Made in this browser'),
    h('ul', {}, mine.map((c) => h('li', {}, h('a', { href: `#/c/${c.id}` }, c.name), ` ${c.need.label}`)),
      pets.map((p) => h('li', {}, h('a', { href: `#/p/${p.id}` }, p.name), ' My pet’s reel'))));
  const finished = h('figure', { class: 'example' }, reelView(example, await reelOf(example), 'Example reel for Kopi, a made-up shelter dog'),
    h('figcaption', {}, 'A finished example. Gifts to Kopi stay only in this browser. ', h('a', { href: `#/c/${example.id}` }, 'Open Kopi’s giving page')));
  const route = h('ol', { class: 'home-route', 'aria-label': 'Making a reel' },
    ['Add photos', 'Choose the cover and tell the story', 'Get your reel and giving page'].map((step) => h('li', {}, step)));
  intro.append(make, route);
  return h('div', { class: 'page start' }, intro, finished, pet, recent);
}
