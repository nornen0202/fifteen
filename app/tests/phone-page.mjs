// USB로 연결한 안드로이드 Chrome에서 우리가 만든 탭 하나만 다룬다. 다른 탭의 목록, 주소, 제목은 읽지 않는다:
// 브라우저 웹소켓에서 Target.createTarget으로 탭을 만들고 그 ID에만 붙는다(Target.getTargets, setDiscoverTargets, /json을 부르지 않는다).
// 탭은 새 Chrome 창에 만든다. 그냥 만들면 다른 앱이 띄운 Custom Tab(뒤에 멈춰 있다)에 들어가 그려지지 않을 수 있다.
// 화면 전체 캡처(screencap, screenrecord, scrcpy)도 쓰지 않는다. 캡처는 DevTools가 주는 이 탭의 페이지 내용뿐이다.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const run = promisify(execFile), sleep = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const adb = async (...a) => { try { return (await run('adb', a, { windowsHide: true })).stdout.trim(); } catch (e) { throw new Error(`adb ${a[0]} 실패: ${String(e.stderr ?? e.message).split('\n')[0].replace(/device '[^']*'/, 'device')}`); } };

/** 떠 있는 Chrome 창의 작업 번호. 제목과 주소가 든 줄은 버리고 이름과 번호만 남긴다 */
const windows = async () => [...new Set([...(await adb('shell', 'dumpsys', 'activity', 'activities')).matchAll(/com\.android\.chrome\/[\w.]*(?:ChromeTabbedActivity\d*|chrome\.Main) t(\d+)/g)].map((m) => m[1]))];

const inFront = async () => /topResumedActivity.*com\.android\.chrome/.test(await adb('shell', 'dumpsys', 'activity', 'activities'));
const chrome = () => adb('shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', 'com.android.chrome/com.google.android.apps.chrome.Main');

/** port: 휴대폰의 localhost에서 이 PC의 서버로 이을 포트. 공개한 주소를 열 때는 비운다. forward: DevTools로 이을 이 PC의 포트 */
export async function phone({ port, forward = 9333 }) {
  const state = (await adb('devices')).split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(/\s+/)[1]); // 일련번호는 버린다
  if (state.length !== 1 || state[0] !== 'device') throw new Error(`휴대폰이 준비되지 않았다: ${state.join() || '없음'}`);
  const power = await adb('shell', 'dumpsys', 'power'); if (!/mWakefulness=Awake/.test(power)) throw new Error('휴대폰 화면이 꺼져 있다');
  // Chrome이 뒤에 있으면 탭이 그려지지 않는다. 누가 쓰는 중이면 끼어들지 않는다
  if (!await inFront()) { const idle = Number(/lastUserActivityTime=\d+ \((\d+) ms ago/.exec(power)?.[1] ?? 0); if (idle < 60_000) throw new Error('다른 앱을 쓰는 중이다(마지막으로 만진 지 1분이 안 됨)'); await chrome(); await sleep(2); }
  if (port) await adb('reverse', `tcp:${port}`, `tcp:${port}`); await adb('forward', `tcp:${forward}`, 'localabstract:chrome_devtools_remote');
  const ws = new WebSocket(`ws://127.0.0.1:${forward}/devtools/browser`, { perMessageDeflate: false, maxPayload: 1 << 28 }), waiting = new Map(), pages = new Map(), left = new Set(); let id = 0, own_ = false;
  const unmap = async () => { if (port) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {}); await adb('forward', '--remove', `tcp:${forward}`).catch(() => {}); };
  try { await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); }); } catch (e) { await unmap(); throw e; }
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(new Error(`${w.method}: ${m.error.message}`)); else w?.ok(m.result); } else pages.get(m.sessionId)?.emit(m.method, m.params); });
  ws.on('close', () => { for (const w of waiting.values()) w.no(new Error('휴대폰과의 연결이 끊겼다')); waiting.clear(); });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const n = ++id; waiting.set(n, { ok, no, method }); ws.send(JSON.stringify({ id: n, method, params, sessionId }), (e) => e && no(e)); });
  return { send, close: async () => { for (const targetId of left) await send('Target.closeTarget', { targetId }).catch(() => {}); ws.close(); if (own_) await chrome().catch(() => {}); /* 우리 창이 닫히면 원래의 Chrome 창이 뒤로 밀린다. 처음처럼 앞에 둔다 */ await unmap(); },
    open: async (url) => {
      const before = await windows(), { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }); left.add(targetId); await sleep(1);
      const own = (await windows()).filter((t) => !before.includes(t)); if (own.length === 1) { own_ = true; await adb('shell', 'wm', 'shell', 'splitscreen', 'exitSplitScreen', own[0]); } // 새 창은 화면을 반으로 나눠 뜬다. 우리 창만 전체 화면으로
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), on = [];
      const cdp = (m, p) => send(m, p, sessionId), page = pageOf(cdp, on); page.close = async () => { pages.delete(sessionId); await send('Target.closeTarget', { targetId }); left.delete(targetId); };
      pages.set(sessionId, { emit: (m, p) => { for (const [k, f] of on) if (k === m) f(p); }, close: page.close });
      page.on('Runtime.exceptionThrown', (p) => page.errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
      page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') page.errors.push(p.args.map((a) => a.value ?? a.description).join(' ')); });
      page.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') page.errors.push(entry.text); });
      for (const d of ['Page', 'Runtime', 'Log']) await cdp(`${d}.enable`);
      await cdp('Page.navigate', { url }); await page.waitForFunction(() => document.querySelector('h1'));
      if (!await page.evaluate(() => new Promise((ok) => { setTimeout(() => ok(false), 4000); requestAnimationFrame(() => requestAnimationFrame(() => ok(true))); }))) throw new Error('탭이 화면에 그려지지 않는다(Chrome이 뒤에 있음)');
      return page;
    } };
}
/** puppeteer의 Page에서 시험이 쓰는 만큼만 흉내 낸다. kit.mjs의 layout, contrast, h1을 그대로 쓸 수 있다 */
export function pageOf(cdp, on) {
  const page = {
    cdp, errors: [], on: (m, f) => on.push([m, f]), off: (f) => { const i = on.findIndex((x) => x[1] === f); if (i >= 0) on.splice(i, 1); },
    evaluate: async (f, ...args) => { let timer; const r = await Promise.race([cdp('Runtime.evaluate', { expression: `(${f})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true }), new Promise((_, no) => { timer = setTimeout(() => no(new Error('연결은 있으나 30초 동안 답이 없다(탭이 가려졌을 수 있음)')), 30_000); })]).finally(() => clearTimeout(timer)); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; },
    waitForFunction: async (f, { timeout = 30000 } = {}, ...args) => { const end = Date.now() + timeout; for (;;) { if (await page.evaluate(`async (...a) => !!(await (${f})(...a))`, ...args).catch((e) => { if (/연결/.test(e.message)) throw e; })) return; if (Date.now() > end) throw new Error(`기다리다 끝남: ${String(f).slice(0, 120)}`); await sleep(0.03); } },
    /** 선택자나 보이는 이름으로 찾은 요소의 화면 안 자리 */
    box: async (s) => { await page.waitForFunction(find, {}, s); return page.evaluate(`(s) => { const r = (${find})(s).getBoundingClientRect(), v = visualViewport; return { x: r.left + r.width / 2 - v.offsetLeft, y: r.top + r.height / 2 - v.offsetTop, width: r.width, height: r.height, view: v.height }; }`, s); },
    /** 키보드가 오르내리며 화면이 움직이는 동안에는 자리가 바뀐다. 네 번 잇달아 같을 때까지 기다린 자리 */
    still: async (s) => { let last, same = 0; for (let i = 0; i < 60; i++) { const b = await page.box(s), k = JSON.stringify(b); same = k === last ? same + 1 : 0; if (same >= 3) return b; last = k; await sleep(0.06); } throw new Error(`자리가 멈추지 않는다: ${s}`); },
    touch: (type, x, y) => cdp('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }),
    tapAt: async (x, y) => { await page.touch('touchStart', x, y); await sleep(0.05); await page.touch('touchEnd'); },
    text: () => page.evaluate(() => document.querySelector('main').innerText),
  };
  return page;
}
export function find(s) {
  if (/^[.#]|\[/.test(s)) return document.querySelector(s);
  return [...document.querySelectorAll('a, button, label, summary')].find((e) => (e.getAttribute('aria-label') ?? e.innerText).trim() === s && e.getClientRects().length) ?? null;
}
