/** h('button', { class: 'x', onclick: f }, '글자', 다른요소) */
export function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string' && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return e;
}
export const $ = (s, root = document) => root.querySelector(s);

let box;
/** 화면 읽기 프로그램에 알린다 */
export function say(text) { box ??= $('#live'); box.textContent = ''; setTimeout(() => { box.textContent = text; }, 30); }

export const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reel';
export const missing = (text) => h('section', { class: 'page narrow' }, h('h1', {}, 'Nothing here'), h('p', {}, text), h('p', {}, h('a', { class: 'button', href: '#/' }, 'Go to the start')));
export const unreachable = (text, again) => h('section', { class: 'page narrow' }, h('h1', {}, 'This page didn’t open'), h('p', {}, text), h('p', { class: 'actions' }, h('button', { type: 'button', class: 'button', onclick: again }, 'Try again'), h('a', { class: 'button plain', href: '#/' }, 'Go to the start')), h('p', {}, h('a', { href: '#/c/kopi' }, 'See our example, Kopi, instead')));
