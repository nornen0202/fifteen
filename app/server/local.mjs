// 서버(worker.js)를 이 PC의 에뮬레이터(miniflare + workerd)로 돌린다. Cloudflare에 로그인하지도 연결하지도 않는다.
// workerd 실행 파일은 112MB라 C:가 아니라 산출물 폴더에 두고 node_modules에는 연결만 만든다. 받는 법은 docs/HOSTING.md.
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKERD } from '../paths.mjs';
import { shrink, split } from './vectors.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), APP = path.join(HERE, '..');
const LINK = path.join(APP, '..', 'node_modules', '@cloudflare', 'workerd-windows-64');
const MODULES = ['server/worker.js', 'server/headers.js', 'server/vectors.js', 'www/js/guard.js', 'www/js/money.js', 'www/js/rules.js'];
export const LIMITS = { WRITES: { limit: 20, period: 60 }, GIFTS: { limit: 60, period: 60 }, READS: { limit: 120, period: 60 } }; // 배포 설정(deploy.mjs)도 이 값을 쓴다

/** 표 만들기와, 예시 캠페인(Kopi) 사진의 임베딩 한 줄. 예시 사진을 베낀 등록도 서버가 알아보게 한다. */
export function schema() {
  const vectors = Buffer.from(shrink(JSON.parse(readFileSync(path.join(APP, 'www/samples/kopi-embeddings.json'), 'utf8')).flatMap((s) => split(new Uint8Array(Buffer.from(s, 'base64')))))).toString('base64');
  return [...readFileSync(path.join(HERE, 'schema.sql'), 'utf8').replace(/--.*$/gm, '').split(/;\s*(?:\n|$)/).map((x) => x.trim()).filter(Boolean),
    `INSERT OR REPLACE INTO registers (created, campaign, shelter, device, stats, vectors) VALUES (0, 'kopi', '', '', '{}', '${vectors}')`];
}

/** entry: 시험에서만 쓰는 다른 진입 파일. persist를 주면 그 폴더에 저장하고, 안 주면 끌 때 사라진다. assets를 주면 정적 파일도 workerd가 준다. lock은 미리보기 비밀번호(''이면 비밀을 넣지 않은 채 잠근 모양). ids는 wrangler의 --local과 같은 저장 폴더를 쓸 때의 D1·KV 번호. */
export async function startWorker({ persist, assets, limits = LIMITS, entry, lock, ids } = {}) {
  if (process.platform === 'win32' && !existsSync(path.join(LINK, 'package.json'))) { if (!existsSync(path.join(WORKERD, 'package.json'))) throw new Error('workerd가 없다. docs/HOSTING.md의 로컬에서 돌리기를 본다(npm install --include=optional로도 온다)'); mkdirSync(path.dirname(LINK), { recursive: true }); symlinkSync(WORKERD, LINK, 'junction'); }
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'fifteen', modulesRoot: APP, modules: [...(entry ? [entry] : []), ...MODULES].map((m) => ({ type: 'ESModule', path: path.join(APP, m), contents: readFileSync(path.join(APP, m), 'utf8') })).concat({ type: 'CompiledWasm', path: path.join(APP, 'server/similar.wasm'), contents: readFileSync(path.join(APP, 'server/similar.wasm')) }), compatibilityDate: '2026-12-01', cf: false, host: '127.0.0.1',
    d1Databases: ids ? { DB: ids.d1 } : ['DB'], kvNamespaces: ids ? { PHOTOS: ids.kv } : ['PHOTOS'], ratelimits: Object.fromEntries(Object.entries(limits).map(([k, simple], i) => [k, { namespace_id: String(i + 1), simple }])),
    bindings: lock == null ? { LOCK: 'off' } : { LOCK: 'on', ...(lock ? { PREVIEW_PASSWORD: lock } : {}) },
    telemetry: { enabled: false }, ...(persist ? { resourcePersistencePath: persist } : {}), ...(assets ? { assets: { directory: assets, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: lock != null } } } : {}),
  }));
  try {
    const db = await mf.getD1Database('DB'); for (const s of schema()) await db.prepare(s).run();
    return { mf, db, kv: await mf.getKVNamespace('PHOTOS'), stop: () => mf.dispose() };
  } catch (e) { await mf.dispose().catch(() => {}); throw e; } // 준비하다 멈추면 끈다. 켜 둔 채로 두면 시험이 끝나지 않고 오류도 보이지 않는다
}
