// 배포할 모양을 산출물 폴더에 만든다: dist/(정적 파일과 _headers), schema.sql. 올리지는 않는다. 순서는 docs/DEPLOY.md.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ARTIFACTS } from '../paths.mjs';
import { HEADERS as ALL } from './headers.js';
import { schema } from './local.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), NM = path.join(HERE, '..', '..', 'node_modules'), OUT = path.join(ARTIFACTS, 'app', 'deploy');
const VENDOR = [['onnxruntime-web/dist', 'ort', ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']], ['mp4-muxer/build', 'mp4-muxer', ['mp4-muxer.mjs']], ['qrcode-generator/dist', 'qrcode', ['qrcode.mjs']]];
const HEADERS = `/*
${Object.entries(ALL).map(([k, v]) => `  ${k}: ${v}`).join('\n')}
/vendor/*
  Cache-Control: public, max-age=86400
/model/*
  Cache-Control: public, max-age=86400
/fonts/*
  Cache-Control: public, max-age=86400
/samples/*
  Cache-Control: public, max-age=86400
`;

/** out: 시험은 제 폴더에 묶는다. 배포할 폴더를 동시에 고치지 않게 한다. */
export function build(out = OUT) {
  const dist = path.join(out, 'dist'), from = (p) => { if (!existsSync(p)) throw new Error(`없음: ${p}`); return p; };
  rmSync(dist, { recursive: true, force: true }); mkdirSync(dist, { recursive: true });
  cpSync(path.join(HERE, '..', 'www'), dist, { recursive: true });
  for (const [pkg, name, files] of VENDOR) for (const f of files) cpSync(from(path.join(NM, pkg, f)), path.join(dist, 'vendor', name, f));
  cpSync(from(path.join(ARTIFACTS, 'app', 'model')), path.join(dist, 'model'), { recursive: true });
  writeFileSync(path.join(dist, '_headers'), HEADERS); writeFileSync(path.join(out, 'schema.sql'), `${schema().join(';\n')};\n`);
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = path.join(e.parentPath, e.name); return [path.relative(dist, p), statSync(p).size]; }).sort((a, b) => b[1] - a[1]);
  const big = files.filter(([, n]) => n > 25 * 1024 * 1024); if (big.length || files.length > 20_000) throw new Error('무료 한도를 넘는 파일'); // 파일당 25MiB, 20,000개
  return { dist, files };
}
/** 이 PC의 경로(사용자 이름이 들어 있다)가 든 파일. 내보내기 도구가 모델에 호출 기록을 남긴 적이 있다. 하나라도 있으면 배포하지 않는다. web_user는 emscripten이 늘 쓰는 가짜 이름이다. */
export const leaks = (dist, files) => files.map(([f]) => f).filter((f) => /[A-Za-z]:[\\/]+Users[\\/]|\/home\/(?!web_user)[a-z]|\/Users\/[a-z]/.test(readFileSync(path.join(dist, f), 'latin1')));
/** 시험용: 따로 묶고, 끝나면 지우는 함수를 함께 준다 */
export function buildApart() { const out = path.join(ARTIFACTS, 'app', 'tmp', `deploy-${process.pid}-${Math.random().toString(36).slice(2, 8)}`); return { ...build(out), drop: () => rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }; }

if (import.meta.url === pathToFileURL(process.argv[1]).href) { const { dist, files } = build(); console.log(`${dist}\n${files.length}개, ${(files.reduce((a, f) => a + f[1], 0) / 1e6).toFixed(1)}MB, 가장 큰 것 ${files[0][0]} ${(files[0][1] / 1e6).toFixed(1)}MB`); }
