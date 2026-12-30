// 휴대폰 측정 스크립트를 가짜 adb로 돌려 안내, 명령 순서, 정리, 저장 내용을 본다. 실제 휴대폰 시험이 아니다.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CHROME } from '../paths.mjs';

const run = promisify(execFile), dir = await mkdtemp(path.join(os.tmpdir(), 'fake-adb-')), fake = path.join(dir, 'adb.mjs'), log = path.join(dir, 'log.txt'), out = path.join(dir, 'out.json');
await writeFile(fake, `import { appendFileSync } from 'node:fs'; import { spawn } from 'node:child_process';
const a = process.argv.slice(2), s = a.join(' '); appendFileSync(${JSON.stringify(log)}, s + '\\n');
if (s === 'devices') console.log('List of devices attached\\n' + (process.env.FAKE ?? '').split(',').filter(Boolean).map((x, i) => 'SECRETSERIAL' + i + '\\t' + x).join('\\n'));
if (s.includes('dumpsys power')) console.log('mWakefulness=Awake'); if (s.includes('pm path')) console.log('package:/x'); if (s.includes('ro.product.model')) console.log('Test Phone'); if (s.includes('version.release')) console.log('16');
if (s.includes('am start')) spawn(process.execPath, [${JSON.stringify(path.join(dir, 'chrome.mjs'))}, s.match(/'(http[^']+)'/)[1]], { detached: true, stdio: 'ignore', windowsHide: true, cwd: ${JSON.stringify(process.cwd())} }).unref();`);
await writeFile(path.join(dir, 'chrome.mjs'), `import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const { default: p } = await import(pathToFileURL(createRequire(process.cwd() + '/x.js').resolve('puppeteer-core'))); const b = await p.launch({ ...${JSON.stringify(CHROME)}, headless: true });
try { const g = await b.newPage(); if (process.env.FAKE_NO_1080) await g.evaluateOnNewDocument(() => { const W = Worker; self.Worker = class extends W { constructor(u, o) { const s = new URL(u, location.href).href; super(s.includes('reel-worker') ? URL.createObjectURL(new Blob(['const early = []; self.onmessage = (e) => early.push(e); const ask = VideoEncoder.isConfigSupported.bind(VideoEncoder); VideoEncoder.isConfigSupported = async (c) => (c.width >= 1080 ? { supported: false, config: c } : ask(c)); await import(' + JSON.stringify(s) + '); early.forEach((e) => self.onmessage(e));'], { type: 'text/javascript' })) : u, o); } }; }); await g.goto(process.argv[2]); await g.waitForFunction(() => /Done|reach/.test(document.querySelector('#now').textContent), { timeout: 60000 }); } finally { await b.close(); }`);
const go = async (states, env = {}) => { await writeFile(log, ''); const r = await run(process.execPath, ['app/bench/phone.mjs', '--repeat', '1', '--full', '1', '--port', '0', '--out', out], { env: { ...process.env, FAKE: states, ...env, ADB_TEST: JSON.stringify([process.execPath, fake]) }, windowsHide: true }).then((x) => ({ ...x, code: 0 }), (e) => e); return { ...r, calls: (await readFile(log, 'utf8')).trim().split('\n') }; };
try {
  for (const [states, want] of [['', /휴대폰이 보이지 않습니다/], ['unauthorized', /허용/], ['device,device', /2대/], ['offline', /준비되지 않았습니다/]]) { const r = await go(states); assert.equal(r.code, 1); assert.match(r.stderr, want); assert.doesNotMatch(r.stderr, /SECRET/); assert.ok(!r.calls.some((c) => /reverse|am start/.test(c))); }
  const r = await go('device'); assert.equal(r.code, 0, r.stderr);
  const at = (re) => r.calls.findIndex((c) => re.test(c)), port = r.calls[at(/^reverse tcp/)].match(/tcp:(\d+)/)[1];
  assert.ok(at(/^devices/) < at(/^reverse tcp/) && at(/^reverse tcp/) < at(/am start/) && at(/am start/) < at(new RegExp(`^reverse --remove tcp:${port}$`)));
  assert.ok(!r.calls.some((c) => /install|settings|svc|push|input/.test(c)), '설치나 설정 변경이 없다');
  const saved = await readFile(out, 'utf8'), j = JSON.parse(saved); assert.doesNotMatch(saved, /SECRET/); assert.deepEqual([j.device.model, j.device.android, j.photos.length, j.reel_ms.length], ['Test Phone', '16', 5, 1]);
  assert.equal(j.full.length, 1); assert.ok(j.full[0].bytes > 1e6 || j.full[0].error, '1080 영상은 값이나 이유가 남는다'); assert.equal(j.partial, undefined);
  // 1080 영상을 못 만들어도 나머지는 남는다
  const bad = await go('device', { FAKE_NO_1080: '1' }), k = JSON.parse(await readFile(out, 'utf8')); assert.equal(bad.code, 0, bad.stderr); assert.match(k.full[0].error, /unsupported|H\.264/); assert.equal(k.summary.full_1080.ms, null); assert.equal(k.reel_ms.length, 1);
  console.log(r.calls.join('\n')); console.log('통과(가짜 adb)');
} catch (e) { console.error(e); process.exitCode = 1; } finally { await rm(dir, { recursive: true, force: true }); }
