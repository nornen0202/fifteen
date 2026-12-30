// USB로 연결한 안드로이드 휴대폰에서 앱의 속도를 잰다. 공개 주소도, 앱 설치도, 휴대폰 설정 변경도 없다.
// 사용: node app/bench/phone.mjs            (휴대폰. 결과: results/raw/phase3_phone.json)
//       node app/bench/phone.mjs --desktop  (이 PC의 headless Chrome으로 같은 절차를 마른 실행)
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CHROME } from '../paths.mjs';
import { startServer } from '../serve.mjs';

const run = promisify(execFile), HERE = path.dirname(fileURLToPath(import.meta.url)), desktop = process.argv.includes('--desktop'), arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const REPEAT = Number(arg('--repeat', 5)), FULL = Number(arg('--full', 3)), OUT = arg('--out', desktop ? 'results/raw/phase3_phone_dryrun.json' : 'results/raw/phase3_phone.json'), LIMIT_MS = 10 * 60_000, FULL_MS = 5 * 60_000; // 앞의 측정과 1080 영상을 기다리는 시간
const LIMITS = { infer_1mp_ms: 300, reel_ms: 20_000 }; // 전에 정한 판정 기준
const [ADB, ...PRE] = process.env.ADB_TEST ? JSON.parse(process.env.ADB_TEST) : ['adb']; // 시험에서만 가짜 adb로 바꾼다
const adb = async (...a) => (await run(ADB, [...PRE, ...a], { windowsHide: true })).stdout.trim();
const listening = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false)); });
class Stop extends Error {}

/** 휴대폰이 하나만, 허용된 상태로 있는지. 일련번호는 읽어도 화면이나 파일에 남기지 않는다. */
async function findPhone() {
  let rows;
  try { rows = (await adb('devices')).split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(/\s+/)[1]); } catch (e) { throw new Stop(e.code === 'ENOENT' ? 'adb를 찾지 못했습니다. scrcpy 폴더가 PATH에 있는지 확인해 주세요.' : `adb가 실패했습니다: ${String(e.message).split('\n')[0]}`); }
  if (!rows.length) throw new Stop('휴대폰이 보이지 않습니다.\n1. 휴대폰 설정 > 개발자 옵션에서 "USB 디버깅"을 켜고, 데이터가 되는 USB 케이블로 이 PC에 연결해 주세요.\n2. 휴대폰에 "USB 디버깅을 허용하시겠습니까?"가 뜨면 "허용"을 누르고 화면을 켜 둔 채로 둡니다.\n3. 같은 명령을 다시 실행해 주세요: node app/bench/phone.mjs');
  if (rows.length > 1) throw new Stop(`기기가 ${rows.length}대 연결되어 있습니다. 잴 휴대폰 하나만 남기고 다시 실행해 주세요.`);
  if (rows[0] === 'unauthorized') throw new Stop('휴대폰 화면의 "USB 디버깅을 허용하시겠습니까?"에서 "허용"을 누른 뒤 다시 실행해 주세요.');
  if (rows[0] !== 'device') throw new Stop(`휴대폰이 준비되지 않았습니다(${rows[0]}). 케이블을 다시 꽂고 실행해 주세요.`);
  if (!/mWakefulness=Awake/.test(await adb('shell', 'dumpsys', 'power'))) throw new Stop('휴대폰 화면이 꺼져 있습니다. 화면을 켜고 잠금을 푼 뒤 다시 실행해 주세요.');
  if (!/package:/.test(await adb('shell', 'pm', 'path', 'com.android.chrome').catch(() => ''))) throw new Stop('이 휴대폰에서 Chrome을 찾지 못했습니다.');
}

const mid = (xs) => { const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
function summary(r) {
  const near = r.photos.filter((p) => p.pixels > 600_000 && p.pixels < 1_400_000), first = r.photos.filter((p) => p.file === r.photos[0].file);
  const infer = mid(near.map((p) => p.infer)), reel = mid(r.reel_ms);
  return { fetch_ms: mid(r.fetch_ms), ready_ms: mid(r.ready_ms), photo_total_ms: mid(near.map((p) => p.total)), infer_1mp_ms: infer, infer_1mp_first_after_ready_ms: mid(first.map((p) => p.infer)), infer_n: near.length, reel_ms: reel, reel_max_ms: Math.max(...r.reel_ms), full_1080: r.full ? { ms: r.full.some((x) => !x.error) ? mid(r.full.filter((x) => !x.error).map((x) => x.ms)) : null, failed: r.full.filter((x) => x.error).map((x) => x.error), note: '판정 기준이 없는 참고값' } : null, limits: LIMITS, pass: desktop ? '마른 실행이라 판정하지 않음' : { infer: infer <= LIMITS.infer_1mp_ms, reel: reel <= LIMITS.reel_ms } };
}

let server, browser, mapped = 0, ownAdb = false;
try {
  if (!desktop) { ownAdb = !await listening(5037); await findPhone(); }
  let got, gotFull; const first = new Promise((ok) => { got = ok; }), last = new Promise((ok) => { gotFull = ok; });
  server = await startServer({ port: Number(arg('--port', desktop ? 0 : 8781)), extra: [['/bench/', HERE]] });
  const serve = server.listeners('request')[0]; server.removeAllListeners('request');
  server.on('request', (req, res) => {
    if (req.method !== 'POST' || req.url !== '/bench/result') return serve(req, res);
    let t = ''; req.on('data', (d) => { t += d; if (t.length > 1e6) req.destroy(); }); req.on('end', () => { res.writeHead(204).end(); const r = JSON.parse(t); if (!r.partial) gotFull(r); got(r); });
  });
  const { port } = server.address(), url = `http://localhost:${port}/bench/?repeat=${REPEAT}&full=${FULL}`, device = { kind: desktop ? 'desktop dry run' : 'phone' };
  if (desktop) {
    const { default: puppeteer } = await import('puppeteer-core');
    browser = await puppeteer.launch({ ...CHROME, headless: true, args: ['--no-first-run'] });
    await (await browser.newPage()).goto(url);
  } else {
    device.model = await adb('shell', 'getprop', 'ro.product.model'); device.android = await adb('shell', 'getprop', 'ro.build.version.release');
    await adb('reverse', `tcp:${port}`, `tcp:${port}`); mapped = port;
    await adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, 'com.android.chrome');
    console.log(`${device.model}에서 Chrome을 열었습니다. 화면을 켜 둔 채 5분쯤 기다려 주세요.`);
  }
  const within = (p, ms, late) => { let timer; return Promise.race([p, new Promise((ok, no) => { timer = setTimeout(() => late(ok, no), ms); })]).finally(() => clearTimeout(timer)); };
  let r = await within(first, LIMIT_MS, (_, no) => no(new Stop('10분 안에 결과가 오지 않았습니다. 휴대폰의 Chrome 화면을 앞에 두고 다시 실행해 주세요.')));
  // 1080 영상을 만들다 탭이 죽거나 오류가 나도 앞의 측정은 그대로 쓴다
  if (r.partial) { const { partial, ...kept } = r, f = await within(last, FULL_MS, (ok) => ok({ error: '5분 안에 끝나지 않음(탭이 닫혔을 수 있음)' })); r = f.error ? { ...kept, full: [{ error: f.error }] } : f; }
  if (r.error) throw new Stop(`측정 화면에서 오류가 났습니다: ${r.error}`);
  const out = { at: new Date().toISOString().slice(0, 10), device, summary: summary(r), ...r };
  await writeFile(OUT, `${JSON.stringify(out, null, 1)}\n`);
  console.log(JSON.stringify({ ...device, chrome: r.chrome, encoder: r.encoder, ...out.summary }, null, 1));
  if (r.hidden.some(([, s]) => s === 'hidden')) console.log('주의: 재는 동안 화면이 가려졌거나 꺼졌습니다. 이 결과는 쓰지 말고 다시 재 주세요.');
  console.log(`저장: ${OUT}${desktop ? ' (마른 실행. 휴대폰 수치가 아님)' : ''}`);
} catch (e) { console.error(e instanceof Stop ? e.message : e); process.exitCode = 1; } finally {
  if (mapped) await adb('reverse', '--remove', `tcp:${mapped}`).catch(() => {});
  if (!desktop && ownAdb) await adb('kill-server').catch(() => {}); // 전부터 떠 있던 adb 서버는 다른 작업의 것일 수 있어 그대로 둔다
  await browser?.close(); if (server) { server.closeAllConnections(); server.close(); }
}
