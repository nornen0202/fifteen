// 시험용 서버와 headless Chrome. 창을 띄우지 않고, 끝나면 켠 것만 끈다.
import puppeteer from 'puppeteer-core';
import { CHROME } from '../paths.mjs';
import { startServer } from '../serve.mjs';
import { startWorker } from '../server/local.mjs';

const FREE = { WRITES: { limit: 1e6, period: 60 }, GIFTS: { limit: 1e6, period: 60 } }; // 시험은 요청 수 제한에 걸리지 않게. 제한은 server.test.mjs가 따로 본다

/** chrome: 이미 켠 브라우저에 다른 서버만 더할 때. share: 다른 launch()의 서버를 함께 쓰는 두 번째 브라우저. dist: 배포 묶음을 정적 파일까지 workerd로 준다 */
export async function launch({ extra = [], args = [], onSent, share, dist = false, entry, port = 0, lock, chrome } = {}) {
  let worker = share?.worker, server, url = share?.url; const pack = dist && !share ? (await import('../server/build.mjs')).buildApart() : null;
  if (!share) {
    worker = await startWorker({ limits: FREE, entry, lock, assets: pack?.dist });
    if (dist) url = (await worker.mf.ready).origin; else { server = await startServer({ port, extra, onSent, worker }); url = `http://localhost:${server.address().port}`; }
  }
  const browser = chrome ?? await puppeteer.launch({ ...CHROME, headless: true, args: ['--no-first-run', ...args] });
  return { url, browser, worker, close: async () => { if (!chrome) await browser.close(); if (share) return; await worker.stop(); pack?.drop(); server?.closeAllConnections(); server?.close(); } };
}
