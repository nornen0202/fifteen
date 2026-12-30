// 주소(#/…)에 맞는 화면을 그린다
import { $, missing, unreachable } from './dom.js';
import { store } from './store.js';
import { startPage } from './start.js';

const routes = [
  [/^$/, async () => startPage()],
  [/^make(?:\/(photos|cover|story|reel))?$/, async (step, query) => (await import('./make.js')).makePage('shelter', step ?? 'photos', query)],
  [/^pet(?:\/(photos|cover|story|reel))?$/, async (step, query) => (await import('./make.js')).makePage('pet', step ?? 'photos', query)],
  [/^p\/([a-z0-9]+)$/, async (id) => (await import('./pet.js')).petPage(id)],
  [/^c\/([a-z0-9]+)$/, async (id, query) => (await import('./campaign.js')).givePage(id, query)],
  [/^c\/([a-z0-9]+)\/ledger$/, async (id) => (await import('./campaign.js')).ledgerPage(id)],
  [/^how(?:\/(credits))?$/, async (part) => (await import('./how.js')).howPage(part)],
];
let turn = 0, first = true;

export async function show() {
  const mine = ++turn, [path, query] = location.hash.replace(/^#\/?/, '').split('?'), hit = routes.map(([r, f]) => [path.match(r), f]).find(([m]) => m);
  if (location.hash && !location.hash.startsWith('#/')) return; // 건너뛰기 링크
  let page;
  try { page = hit ? await hit[1](...hit[0].slice(1), new URLSearchParams(query)) : missing('This page doesn’t exist.'); } catch (e) {
    if (!e.code) console.error(e);
    page = unreachable(e.code ? e.message : 'Part of the page couldn’t be loaded. Check your connection, then try again.', () => show());
  }
  if (mine !== turn || !page) return;
  const main = $('#main'), title = $('h1', page)?.textContent;
  main.replaceChildren(page);
  document.title = title ? `${title} | Fifteen` : 'Fifteen';
  const part = $('[data-start]', page); // 화면 중간의 제목으로 바로 갈 때(#/how/credits)
  if (!first || part) { scrollTo(0, 0); const t = part ?? $('h1', page); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); part?.scrollIntoView(); } }
  first = false;
  store.log('open', { page: path.replace(/^(c|p)\/[a-z0-9]+/, '$1') || 'start' });
}

addEventListener('hashchange', show);
show();
