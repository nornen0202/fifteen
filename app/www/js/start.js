import { h } from './dom.js';
import { store } from './store.js';
import { seed } from './seed.js';
import { reelOf, reelView } from './view.js';

export async function startPage() {
  const [example, mine, pets] = await Promise.all([seed.campaign(), store.mine(), store.pets()]);
  return h('div', { class: 'page start' },
    h('section', { class: 'pitch' },
      h('h1', {}, 'Fifteen seconds that ask for one thing'),
      h('p', { class: 'lead' }, 'Add photos of a shelter animal. Get a short vertical video that ends with one need, one price and a link to give.'),
      h('p', {}, h('a', { class: 'button big', href: '#/make/photos' }, 'Make a reel')),
      h('div', { class: 'second' }, h('h2', {}, 'Have a pet of your own?'), h('p', {}, 'Make their reel, and end it with a shelter animal who still needs help.'), h('p', {}, h('a', { class: 'button plain', href: '#/pet/photos' }, 'Make my pet’s reel'))),
      mine.length + pets.length > 0 && h('div', { class: 'mine' }, h('h2', {}, 'Made in this browser'), h('ul', {}, mine.map((c) => h('li', {}, h('a', { href: `#/c/${c.id}` }, c.name), ` ${c.need.label}`)), pets.map((p) => h('li', {}, h('a', { href: `#/p/${p.id}` }, p.name), ' My pet’s reel'))))),
    h('figure', { class: 'example' }, reelView(example, await reelOf(example), 'Example reel for Kopi, a made-up shelter dog'),
      h('figcaption', {}, 'A finished example. ', h('a', { href: `#/c/${example.id}` }, 'Open Kopi’s giving page'))));
}
