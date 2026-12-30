// 배포, 확인, 열기, 되돌리기, 내리기. 순서와 사람이 직접 할 일은 docs/DEPLOY.md.
// Cloudflare를 바꾸는 명령은 --go를 붙이기 전에는 실행할 명령만 보여 준다. dry-run과 verify는 --go 없이 돈다(dry-run은 로그인도 하지 않는다).
// 사용: node app/server/deploy.mjs dry-run | create | schema | up locked | password | verify <주소> locked | up open | verify <주소> open | rollback [버전] | down   [--go]
import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ARTIFACTS, ESBUILD, WORKERD } from '../paths.mjs';
import { build, leaks } from './build.mjs';
import { LIMITS, schema } from './local.mjs';
import { CRON } from '../www/js/rules.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(ARTIFACTS, 'app', 'deploy'), IDS = path.join(OUT, 'ids.json'), KV = 'fifteen-photos';
export const NAME = 'fifteen', CONFIG = path.join(OUT, 'wrangler.json');
const NONE = { d1: '00000000-0000-0000-0000-000000000000', kv: '0'.repeat(32) }; // 아직 만들지 않은 때의 자리(dry-run과 로컬 시험)
export const ids = () => (existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : null);

/** 설정 하나를 만든다. 잠금은 이 값 하나로 켜고 끈다: Worker의 LOCK과, 정적 파일도 Worker를 먼저 거치게 하는 run_worker_first가 늘 함께 바뀐다. */
export function config(locked, id = ids() ?? NONE, dist = path.join(OUT, 'dist')) {
  return {
    name: NAME, main: path.join(HERE, 'worker.js'), compatibility_date: '2026-12-01', workers_dev: true, preview_urls: false, send_metrics: false,
    vars: { LOCK: locked ? 'on' : 'off' },
    assets: { directory: dist, binding: 'ASSETS', run_worker_first: locked },
    d1_databases: [{ binding: 'DB', database_name: NAME, database_id: id.d1 }], kv_namespaces: [{ binding: 'PHOTOS', id: id.kv }],
    ratelimits: Object.entries(LIMITS).map(([name, simple], i) => ({ name, namespace_id: String(i + 1), simple })),
    triggers: { crons: Object.values(CRON) }, observability: { enabled: false }, // 방문 기록을 남기지 않는다
  };
}
export const writeConfig = (locked, file = CONFIG, ...more) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(config(locked, ...more), null, 2)); return file; };

/** 미리보기 비밀번호가 있는 유일한 파일. 저장소 밖(산출물 폴더)이고, 값은 어디에도 찍지 않는다. */
export const SECRET = path.join(OUT, 'preview-password.txt');

const BIN = process.env.WRANGLER_BIN ?? path.join(HERE, '..', '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js'); // 시험은 가짜 wrangler를 준다
/** 사용량 통계는 보내지 않는다. 실행 파일은 따로 받아 둔 것이 있으면 그것을 쓴다. */
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_SANITIZE: 'true', WRANGLER_LOG_PATH: path.join(OUT, 'logs'), ...(existsSync(ESBUILD) ? { ESBUILD_BINARY_PATH: ESBUILD } : {}), ...(existsSync(path.join(WORKERD, 'bin', 'workerd.exe')) ? { MINIFLARE_WORKERD_PATH: path.join(WORKERD, 'bin', 'workerd.exe') } : {}) };
/** 오류 글에 섞여 나오는 계정, DB, KV의 번호를 가린다. 화면과 예약의 알림에 남지 않게 한다 */
export const masked = (t) => t.replace(/\b[0-9a-f]{32}\b|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<번호>');
/** wrangler를 셸 없이 부르고 표준 출력을 돌려준다. secret은 표준 입력으로만 넘기고(인자와 환경 변수에는 넣지 않는다), 로그 파일을 남기지 않으며, 오류 글에 섞여 나오면 가린다. */
export function wrangler(args, { secret, raw } = {}) { // raw: 사진처럼 글자가 아닌 출력을 바이트 그대로 받는다
  const env = { ...ENV, CI: '1', ...(secret ? { WRANGLER_WRITE_LOGS: 'false' } : {}) }, hide = (t) => (secret ? `${t ?? ''}`.replaceAll(secret, '***') : `${t ?? ''}`);
  try { const out = execFileSync(process.execPath, [BIN, ...args], { env, encoding: raw ? 'buffer' : 'utf8', maxBuffer: 1 << 26, ...(secret ? { input: secret } : {}), stdio: [secret ? 'pipe' : 'ignore', 'pipe', 'pipe'] }); return raw ? out : hide(out); } catch (e) { throw new Error(`wrangler ${args.slice(0, 3).join(' ')}\n${masked(hide(e.stdout) + hide(e.stderr))}`); }
}

/** 배포한 Worker의 요청 기록을 흘려 받는다(live_cpu.mjs). 방문자의 주소와 머리글이 함께 오므로 그대로 저장하지 않는다. */
export const tail = () => spawn(process.execPath, [BIN, 'tail', NAME, '--format', 'json', '--config', writeConfig(false, path.join(OUT, 'wrangler-ops.json'))], { env: { ...ENV, CI: '1', WRANGLER_WRITE_LOGS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

/** 올리지 않고 묶어 보기만 한다. 잠근 모양과 연 모양을 모두 본다. */
function dryRun() {
  const { dist, files } = build(), out = {};
  for (const locked of [true, false]) {
    const dir = path.join(OUT, `bundle-${locked ? 'locked' : 'open'}`), file = writeConfig(locked, path.join(OUT, `wrangler-${locked ? 'locked' : 'open'}.json`)), text = wrangler(['deploy', '--dry-run', '--outdir', dir, '--config', file]);
    out[locked ? 'locked' : 'open'] = { worker_bytes: readdirSync(dir).filter((f) => f.endsWith('.js')).reduce((a, f) => a + statSync(path.join(dir, f)).size, 0), lines: text.split('\n').map((l) => l.trim()).filter((l) => /^env\.|Total Upload|--dry-run/.test(l)) };
  }
  return { files: files.length, bytes: files.reduce((a, f) => a + f[1], 0), local_paths_in: leaks(dist, files), ...out };
}

/** 코드가 쓰는 표가 배포한 DB에 모두 있는가. 없는 채로 올리면 모든 화면이 멈춘다 */
function tables() {
  const want = schema().flatMap((s) => s.match(/^CREATE TABLE IF NOT EXISTS (\w+)/)?.[1] ?? []), s = wrangler(['d1', 'execute', NAME, '--remote', '--yes', '--json', '--command', "SELECT name FROM sqlite_master WHERE type = 'table'", '--config', writeConfig(true, path.join(OUT, 'wrangler-ops.json'))]), have = JSON.parse(s.slice(s.indexOf('[')))[0].results.map((r) => r.name), none = want.filter((t) => !have.includes(t));
  if (none.length) throw new Error(`DB에 없는 표: ${none.join(', ')}. 먼저 schema --go를 돌린다(있는 표와 자료는 그대로다)`);
}

/** 이미 있으면 새로 만들지 않고 번호만 읽는다. */
function create() {
  const d1 = () => JSON.parse(wrangler(['d1', 'list', '--json'])).find((x) => x.name === NAME)?.uuid, kv = () => { const s = wrangler(['kv', 'namespace', 'list']); return JSON.parse(s.slice(s.indexOf('['))).find((x) => x.title === KV)?.id; };
  if (!d1()) wrangler(['d1', 'create', NAME, '--location', 'apac']); if (!kv()) wrangler(['kv', 'namespace', 'create', KV]);
  const id = { d1: d1(), kv: kv() }; if (!id.d1 || !id.kv) throw new Error('만든 자리의 번호를 읽지 못했다'); writeFileSync(IDS, JSON.stringify(id)); return id;
}

/** 주소를 읽기만 해서 잠겼는지, 열렸는지 본다. 만들기나 후원은 하지 않는다. password를 주면 잠긴 화면에 넣어 본다. */
export async function verify(url, want, { password, get = fetch, settle = 0 } = {}) {
  // 배포 직후에는 앞 판의 답이 몇 초 섞인다. 두 번 잇달아 통과할 때까지 settle초 안에서 다시 보고, 마지막에 본 것으로 판정한다
  for (const end = Date.now() + settle * 1000; settle;) { const a = await verify(url, want, { password, get }); await new Promise((ok) => setTimeout(ok, 2000)); const b = await verify(url, want, { password, get }); if ((a.ok && b.ok) || Date.now() > end) return b; }
  const base = url.replace(/\/$/, ''), at = async (p, o = {}) => { const r = await get(base + p, { redirect: 'manual', ...o }), b = Buffer.from(await r.arrayBuffer()); return { status: r.status, h: r.headers, size: b.length, text: b.subarray(0, 4000).toString() }; }, checks = [];
  const check = (name, ok, got) => checks.push({ name, ok: !!ok, got }), files = ['/', '/js/main.js', '/model/model.onnx', '/samples/kopi-embeddings.json'];
  if (want === 'locked') {
    for (const p of files) { const r = await at(p); check(`${p}: 비밀번호 없이는 401`, r.status === 401 && r.size < 3000, `${r.status}, ${r.size}바이트`); }
    const api = await at('/api/campaigns'); check('/api/campaigns: 401 locked', api.status === 401 && /"locked"/.test(api.text), api.status);
    const no = await at('/', { method: 'POST', body: new URLSearchParams({ password: 'not-the-password' }) }); check('틀린 비밀번호: 401', no.status === 401, no.status);
    if (password) {
      const yes = await at('/', { method: 'POST', body: new URLSearchParams({ password }) }), cookie = yes.h.get('set-cookie') ?? ''; check('맞는 비밀번호: 303과 HttpOnly·Secure 쿠키', yes.status === 303 && /HttpOnly; Secure/.test(cookie), yes.status);
      for (const p of [...files, '/api/campaigns']) { const r = await at(p, { headers: { Cookie: cookie.split(';')[0] } }); check(`${p}: 쿠키가 있으면 200`, r.status === 200, r.status); }
    }
  } else {
    for (const p of files) { const r = await at(p); check(`${p}: 200, 막는 머리글(CSP, nosniff, noindex)`, r.status === 200 && r.h.get('content-security-policy') && r.h.get('x-content-type-options') === 'nosniff' && /noindex/.test(r.h.get('x-robots-tag') ?? ''), r.status); }
    const m = await at('/model/model.onnx'); check('모델은 하루 캐시', /max-age=86400/.test(m.h.get('cache-control') ?? ''), m.h.get('cache-control'));
    const api = await at('/api/campaigns'); check('/api/campaigns: 200, 저장하지 않음', api.status === 200 && api.h.get('cache-control') === 'no-store', api.status);
    const none = await at('/api/campaigns/zzzzzzzz'); check('없는 캠페인: 404', none.status === 404, none.status);
    // .dev는 최상위 이름 전체가 브라우저의 HSTS 목록에 들어 있어, 서버가 http에 200을 주어도 브라우저는 https로만 연다(Chrome으로 확인, 2026-12-29)
    if (base.startsWith('https:')) { const own = new URL(base).hostname.endsWith('.dev'), r = own ? null : await get(base.replace('https:', 'http:'), { redirect: 'manual' }).catch(() => null); check('http로 열어도 https가 된다', !r || (r.status >= 300 && r.status < 400 && /^https:/.test(r.headers.get('location') ?? '')), own ? '.dev라서 브라우저가 https로 바꾼다' : r?.status ?? '닫힘'); }
  }
  return { url: base, want, ok: checks.every((c) => c.ok), checks };
}

/** 무작위 비밀번호(24자, 약 138비트)를 만들어 넣는다. 사람이 정하거나 볼 일이 없다. 넣는 데 성공했을 때만 앞의 파일을 바꾼다. */
function password() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', value = Array.from({ length: 24 }, () => chars[randomInt(chars.length)]).join(''), next = `${SECRET}.new`;
  const config = writeConfig(true); writeFileSync(next, `${value}\n`, { mode: 0o600 });
  try { wrangler(['secret', 'put', 'PREVIEW_PASSWORD', '--config', config], { secret: value }); renameSync(next, SECRET); } finally { rmSync(next, { force: true }); }
  return { password: 'set', file: SECRET };
}
const saved = () => process.env.PREVIEW_PASSWORD ?? (existsSync(SECRET) ? readFileSync(SECRET, 'utf8').trim() : undefined);

const COMMANDS = {
  create: { show: () => [`d1 create ${NAME} --location apac`, `kv namespace create ${KV}`, '(이미 있으면 번호만 읽는다)'], run: create },
  schema: { need: true, show: () => [`d1 execute ${NAME} --remote --yes --file ${path.join(OUT, 'schema.sql')} --config ${CONFIG}`], run: () => { build(); wrangler(['d1', 'execute', NAME, '--remote', '--yes', '--file', path.join(OUT, 'schema.sql'), '--config', writeConfig(true)]); return { schema: 'ok' }; } },
  up: { need: true, show: (mode) => [`deploy --config ${CONFIG}   (LOCK=${mode === 'open' ? 'off' : 'on'}, run_worker_first=${mode !== 'open'})`], run: (mode) => { if (!['locked', 'open'].includes(mode)) throw new Error('up locked 또는 up open'); const b = build(), bad = leaks(b.dist, b.files); if (bad.length) throw new Error(`이 PC의 경로가 든 파일이 있어 올리지 않는다: ${bad.join(', ')} (docs/DEPLOY.md '모델 파일')`); tables(); return { up: mode, text: wrangler(['deploy', '--config', writeConfig(mode === 'locked')]).trim().split('\n').slice(-8) }; } },
  password: { need: true, show: () => [`secret put PREVIEW_PASSWORD --config ${CONFIG}   (새 무작위 비밀번호를 표준 입력으로 넘기고 ${SECRET}에만 적는다. 앞의 비밀번호와 쿠키는 듣지 않게 된다)`], run: password },
  rollback: { need: true, show: (v = '') => [`rollback ${v} --yes --config ${CONFIG}   (코드와 설정만 되돌아간다. D1과 KV는 그대로다)`], run: (v) => ({ rollback: wrangler(['rollback', ...(v ? [v] : []), '--yes', '--config', writeConfig(true)]).trim().split('\n').slice(-6) }) },
  // Worker를 먼저 지워 주소를 닫고, 저장한 것을 지운다. 되돌릴 수 없다
  down: { need: true, show: () => [`delete ${NAME} --force`, `d1 delete ${NAME} --skip-confirmation`, `kv namespace delete --namespace-id ${ids()?.kv ?? '<번호>'} --skip-confirmation`, '(되돌릴 수 없다)'], run: () => { const f = writeConfig(true), { kv } = ids(); wrangler(['delete', NAME, '--force', '--config', f]); wrangler(['d1', 'delete', NAME, '--skip-confirmation', '--config', f]); wrangler(['kv', 'namespace', 'delete', '--namespace-id', kv, '--skip-confirmation', '--config', f]); return { down: true }; } },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const go = process.argv.includes('--go'), [cmd, ...rest] = process.argv.slice(2).filter((a) => a !== '--go'), c = Object.hasOwn(COMMANDS, cmd ?? '') ? COMMANDS[cmd] : null; let out;
  if (cmd === 'dry-run') out = dryRun();
  else if (cmd === 'verify') { out = await verify(rest[0], rest[1], { password: saved(), settle: 30 }); if (!out.ok) process.exitCode = 1; }
  else if (!c) { console.error('사용: deploy.mjs dry-run | create | schema | up locked|open | password | verify <주소> locked|open | rollback [버전] | down   [--go]'); process.exit(2); }
  else if (!go) out = { would_run: c.show(...rest).map((s) => (s.startsWith('(') ? s : `wrangler ${s}`)), note: '아무것도 바꾸지 않았다. 실행하려면 --go를 붙인다.' };
  else if (c.need && !ids()) { console.error('먼저 create --go로 자리를 만든다'); process.exit(2); }
  else out = c.run(...rest);
  console.log(JSON.stringify(out, null, 2));
}
