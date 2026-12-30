// 운영 명령. 결과는 JSON 하나로 낸다. 자세한 순서는 docs/HOSTING.md '신고와 내리기'.
//   status                       읽기만 한다: 신고(개인 정보와 삭제 요청이 먼저), 오늘 만든 건수, 저장량 추정, 스위치. attention이 true면 사람이 볼 신고가 있다
//   close make | close all | open   끄는 스위치. 다시 배포하지 않아도 바로 듣는다
//   takedown <번호> [--dry-run]     캠페인을 내린다. --dry-run이면 무엇을 지울지만 보여 준다
//   clear <번호>                    문제가 없던 신고를 정리한다
//   pin <번호> [--until 날짜]        영상 속 QR이 여는 페이지를 2027-04-30까지 둔다. 모의 후원은 매시간 0으로 되돌아간다
// --local <폴더>면 Cloudflare 대신 이 PC의 저장 폴더를 본다(시험용). 없으면 배포한 곳을 본다(wrangler 로그인이 필요하다).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DAILY, KEEP_DAYS, PIN_UNTIL } from '../www/js/rules.js';
import { CONFIG, NAME, ids, wrangler, writeConfig } from './deploy.mjs';

const KV_FREE = 1e9, D1_FREE = 500e6, DAY = 86_400_000;

/** SQL을 돌려 문장마다의 결과를 받는다. kv…는 캠페인 하나의 사진 묶음을 읽고, 기한(초)과 함께 다시 넣고, 기한을 묻고, 지운다. */
export function place(folder) {
  const where = folder ? ['--local', '--persist-to', folder] : ['--remote'], file = folder ? writeConfig(false, path.join(folder, 'wrangler.json')) : writeConfig(true, path.join(path.dirname(CONFIG), 'wrangler-ops.json')); // 읽고 쓰는 자리의 번호만 쓴다. 이 설정으로 올리지 않는다
  const at = ['--binding', 'PHOTOS', ...where, '--config', file];
  return {
    sql: (q) => { const s = wrangler(['d1', 'execute', NAME, ...where, '--yes', '--json', '--command', q, '--config', file]); return JSON.parse(s.slice(s.indexOf('['))); },
    kvGet: (key) => wrangler(['kv', 'key', 'get', key, ...at], { raw: true }),
    kvPut: (key, bytes, expiration) => { const dir = mkdtempSync(path.join(os.tmpdir(), 'fifteen-pin-')), f = path.join(dir, 'photos'); try { writeFileSync(f, bytes); wrangler(['kv', 'key', 'put', key, '--path', f, '--expiration', String(expiration), ...at]); } finally { rmSync(dir, { recursive: true, force: true }); } },
    kvExpires: (key) => { const s = wrangler(['kv', 'key', 'list', '--prefix', key, ...at]); return JSON.parse(s.slice(s.indexOf('['))).find((x) => x.name === key)?.expiration ?? null; },
    kvDelete: (key) => wrangler(['kv', 'key', 'delete', key, ...at]),
  };
}
const known = (id) => { if (!/^[a-z0-9]{8}$/.test(id ?? '')) throw new Error('캠페인 번호는 영문 소문자와 숫자 8자다'); return id; }; // SQL에 넣기 전에 꼴을 확인한다
const day = (t) => new Date(t).toISOString().slice(0, 10);

export function status(p, now = Date.now()) {
  const [reports, made, kept, live, pins, trash, meta] = p.sql([
    "SELECT r.campaign, r.reason, COUNT(*) AS n, datetime(MAX(r.at) / 1000, 'unixepoch') AS last_utc, c.name, c.shelter, c.received FROM reports r JOIN campaigns c ON c.id = r.campaign GROUP BY r.campaign, r.reason ORDER BY r.reason IN ('private', 'remove') DESC, MAX(r.at) DESC LIMIT 100",
    `SELECT n, bytes FROM days WHERE day = '${day(now)}'`, `SELECT COALESCE(SUM(bytes), 0) AS bytes FROM days WHERE day >= '${day(now - (KEEP_DAYS + 1) * DAY)}'`,
    "SELECT COUNT(DISTINCT c.id) AS n, COALESCE(SUM(json_extract(j.value, '$.size')), 0) AS bytes FROM campaigns c, json_each(c.shape) j", 'SELECT c.id, c.expires, c.received, c.goal FROM pins p JOIN campaigns c ON c.id = p.campaign', 'SELECT COUNT(*) AS n, MIN(at) AS at FROM trash', "SELECT v FROM meta WHERE k = 'closed'"].join('; '));
  const v = meta.results[0]?.v ?? '', today = made.results[0] ?? { n: 0, bytes: 0 }, use = { kv: Math.max(live.results[0].bytes, kept.results[0].bytes) / KV_FREE, d1: (meta.meta?.size_after ?? 0) / D1_FREE };
  return {
    at: new Date(now).toISOString(), attention: reports.results.length > 0,
    reports: reports.results.map((r) => ({ campaign: r.campaign, page: `/#/c/${r.campaign}`, reason: r.reason, count: r.n, last_utc: r.last_utc, name_typed_by_visitor: r.name, shelter: r.shelter, received_cents: r.received })),
    switch: v === '' ? 'open' : v === 'make' ? 'make-closed' : 'all-closed',
    pinned: pins.results.map((r) => ({ campaign: r.id, until: new Date(r.expires).toISOString(), received_cents: r.received, goal_cents: r.goal })),
    today_utc: { day: day(now), made: today.n, limit: DAILY.campaigns, photo_bytes: today.bytes, photo_bytes_limit: DAILY.bytes },
    storage: { campaigns: live.results[0].n, photo_bytes_now: live.results[0].bytes, photo_bytes_at_most: kept.results[0].bytes, photos_to_delete: trash.results[0].n, kv_free_bytes: KV_FREE, d1_bytes: meta.meta?.size_after ?? null, d1_free_bytes: D1_FREE },
    warnings: [...(v ? ['스위치가 닫혀 있다'] : []), ...(today.n >= DAILY.campaigns || today.bytes >= DAILY.bytes * 0.95 ? ['오늘의 만들기 상한에 닿았다'] : []), ...(use.kv > 0.8 ? ['KV 저장이 무료 한도의 80%를 넘었다'] : []), ...(use.d1 > 0.8 ? ['D1 저장이 무료 한도의 80%를 넘었다'] : []), ...(trash.results[0].n && now - trash.results[0].at > 2 * 3600_000 ? ['지우지 못한 사진이 두 시간 넘게 남아 있다'] : [])],
  };
}

export function setSwitch(p, v) { const [r] = p.sql(`INSERT INTO meta (k, v) VALUES ('closed', '${v}') ON CONFLICT (k) DO UPDATE SET v = excluded.v RETURNING v`); if (r.results[0]?.v !== v) throw new Error('바뀌지 않았다'); return { switch: v === '' ? 'open' : v === 'make' ? 'make-closed' : 'all-closed' }; }

/** 사진(KV)을 먼저 지운다. 여기서 멈추면 D1에 줄이 남아 다시 할 수 있다. 실제 보호소의 장부는 후원이 있으면 남기고 후원만 닫는다. */
export function takedown(p, id, { dry = false } = {}) {
  known(id); const [c, g] = p.sql(`SELECT c.id, c.name, c.shelter, c.photos, c.received, s.status FROM campaigns c JOIN shelters s ON s.id = c.shelter WHERE c.id = '${id}'; SELECT COUNT(*) AS n FROM gifts WHERE campaign = '${id}'`), row = c.results[0], gifts = g.results[0].n;
  if (!row) return { campaign: id, found: false, done: false };
  const keep = row.shelter !== 'demo' && gifts > 0, plan = keep ? ['KV에서 사진 삭제', `보호소 ${row.shelter}의 후원 닫기(그 보호소의 다른 캠페인도 함께 닫힌다)`, '글과 장부는 남긴다'] : ['KV에서 사진 삭제', 'D1에서 캠페인, 장부, 등록 기록, 신고, 고정 삭제'];
  const about = { campaign: id, found: true, name_typed_by_visitor: row.name, shelter: row.shelter, gifts, plan }; if (dry) return { ...about, dry_run: true, done: false };
  if (!/^[\w-]{10,40}$/.test(row.photos) || !/^[a-z0-9]{1,20}$/.test(row.shelter)) throw new Error('DB의 값이 예상한 꼴이 아니다');
  p.kvDelete(row.photos);
  if (keep) { p.sql(`UPDATE shelters SET status = 'unverified' WHERE id = '${row.shelter}'`); return { ...about, done: true, ledger_kept: true }; }
  // 그 사이 실제 보호소에 후원이 왔으면 남는다(worker.js의 remove와 같은 조건)
  const r = p.sql([`DELETE FROM campaigns WHERE id = '${id}' AND (shelter = 'demo' OR NOT EXISTS (SELECT 1 FROM gifts WHERE campaign = '${id}'))`, ...['gifts', 'registers', 'reports', 'pins'].map((t) => `DELETE FROM ${t} WHERE campaign = '${id}' AND NOT EXISTS (SELECT 1 FROM campaigns WHERE id = '${id}')`), `SELECT COUNT(*) AS n FROM campaigns WHERE id = '${id}'`].join('; '));
  return r.at(-1).results[0].n ? { ...about, done: false, note: '그 사이 후원이 와서 장부를 남겼다. 사진은 지웠다. 다시 돌리면 후원을 닫는다.' } : { ...about, done: true };
}
/** 고정. 사진의 기한을 먼저 늘린다: 여기서 멈추면 사진만 오래 남고 페이지는 원래 날짜에 닫히므로 다시 돌리면 된다. 기한이 지난 뒤의 청소는 다른 페이지와 같다(worker.js의 scheduled). */
export function pin(p, id, until = PIN_UNTIL, now = Date.now()) {
  const end = Date.parse(/^\d{4}-\d\d-\d\d$/.test(until) ? `${until}T23:59:59Z` : until), seconds = Math.floor(end / 1000); if (!(end > now + 120_000 && end <= Date.parse(PIN_UNTIL))) throw new Error(`기한은 지금부터 2분 뒤에서 ${PIN_UNTIL} 사이다`);
  const read = () => p.sql(`SELECT id, name, shelter, photos, shape, expires, (SELECT COUNT(*) FROM pins WHERE campaign = campaigns.id) AS pinned FROM campaigns WHERE id = '${known(id)}'`)[0].results[0], row = read();
  if (!row || (row.expires && row.expires <= now)) return { campaign: id, found: false, done: false };
  if (row.shelter !== 'demo') throw new Error('demo 보호소의 캠페인만 고정한다. 실제 보호소의 장부는 되돌리지 않는다');
  if (!/^[\w-]{10,40}$/.test(row.photos)) throw new Error('DB의 값이 예상한 꼴이 아니다');
  const bytes = p.kvGet(row.photos), size = JSON.parse(row.shape).reduce((a, s) => a + s.size, 0); if (bytes.length !== size) throw new Error(`사진 묶음의 크기가 다르다: ${bytes.length} ≠ ${size}`);
  p.kvPut(row.photos, bytes, seconds); if (!p.kvGet(row.photos).equals(bytes) || p.kvExpires(row.photos) !== seconds) throw new Error('사진을 다시 넣은 뒤의 확인이 맞지 않는다. 다시 돌린다');
  p.sql(`INSERT OR IGNORE INTO pins (campaign) SELECT id FROM campaigns WHERE id = '${id}' AND shelter = 'demo'; UPDATE campaigns SET expires = ${end} WHERE id = '${id}' AND shelter = 'demo'`);
  const after = read(); return { campaign: id, found: true, name_typed_by_visitor: row.name, until: new Date(end).toISOString(), photo_bytes: size, done: after?.pinned === 1 && after.expires === end };
}
export const clear = (p, id) => { const [r] = p.sql(`DELETE FROM reports WHERE campaign = '${known(id)}' RETURNING reason`); return { campaign: id, cleared: r.results.length }; };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--local'), folder = at < 0 ? null : args.splice(at, 2)[1], dry = args.includes('--dry-run'), u = args.indexOf('--until'), until = u < 0 ? undefined : args.splice(u, 2)[1], [cmd, x] = args.filter((a) => a !== '--dry-run');
  const run = { status: status, open: (p) => setSwitch(p, ''), close: (p) => { if (!['make', 'all'].includes(x)) throw new Error('close make 또는 close all'); return setSwitch(p, x); }, takedown: (p) => takedown(p, x, { dry }), clear: (p) => clear(p, x), pin: (p) => pin(p, x, until) };
  try {
    if (!Object.hasOwn(run, cmd ?? '')) throw new Error('사용: ops.mjs status | close make|all | open | takedown <번호> [--dry-run] | clear <번호> | pin <번호> [--until 날짜]   [--local <폴더>]');
    if (!folder && !ids()) throw new Error('배포한 자리의 번호가 없다(deploy.mjs create)');
    const out = cmd === 'status' ? status(place(folder)) : run[cmd](place(folder)); console.log(JSON.stringify(out, null, 2)); if (out.found === false || (['takedown', 'pin'].includes(cmd) && !dry && !out.done)) process.exitCode = 1;
  } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 2; } // 조용히 넘어가지 않게: 예약은 종료 코드 2도 사람에게 알린다
}
