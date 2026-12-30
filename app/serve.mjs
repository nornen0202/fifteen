// 앱을 여는 로컬 서버. 정적 파일은 여기서 주고 /api/는 에뮬레이터 안의 Worker(server/worker.js)로 넘긴다. 127.0.0.1에만 연다(외부 공개 없음).
// 사용: node app/serve.mjs [--port 8780] [--artifacts <폴더>]   저장은 산출물 폴더의 app/server-state
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGzip } from 'node:zlib';
import { ARTIFACTS } from './paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), NM = path.join(HERE, '..', 'node_modules');
export { ARTIFACTS };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
const PACK = new Set(['.html', '.js', '.mjs', '.css', '.json', '.wasm', '.svg']); // 이미 압축된 것은 뺀다

/** Worker로 넘기고 답을 그대로 돌려준다. 서버가 없으면 503 */
async function forward(worker, req, res) {
  try {
    const parts = []; for await (const c of req) parts.push(c);
    const { host, connection, 'content-length': _, ...headers } = req.headers, r = await worker.mf.dispatchFetch(`http://localhost${req.url}`, { method: req.method, headers, body: parts.length ? Buffer.concat(parts) : undefined });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  } catch { res.writeHead(503).end(); }
}

/** worker: startWorker()가 준 것(없으면 /api/는 503). extra: 시험에서만 더 여는 [주소 앞부분, 폴더], onSent: 보낸 바이트를 재는 시험용 함수 */
export function startServer({ port = 8780, artifacts = ARTIFACTS, extra = [], onSent, worker } = {}) {
  const mounts = [...extra, ['/vendor/ort/', path.join(NM, 'onnxruntime-web', 'dist')], ['/vendor/mp4-muxer/', path.join(NM, 'mp4-muxer', 'build')],
    ['/vendor/qrcode/', path.join(NM, 'qrcode-generator', 'dist')],
    ['/model/', path.join(artifacts, 'app', 'model')], ['/', path.join(HERE, 'www')]];
  const server = http.createServer(async (req, res) => {
    if (onSent) { const { socket } = req, before = socket.bytesWritten; res.once('finish', () => setImmediate(() => onSent(req.url, socket.bytesWritten - before))); }
    res.setHeader('Cache-Control', 'no-cache');
    if (req.url.startsWith('/api/')) return forward(worker, req, res);
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const [prefix, root] = mounts.find(([m]) => p.startsWith(m)), base = path.resolve(root), file = path.resolve(base, p.slice(prefix.length));
      if (!file.startsWith(base + path.sep)) throw new Error('outside');
      const s = await stat(file), ext = path.extname(file);
      if (!s.isFile()) throw new Error('not a file');
      const gz = PACK.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
      res.writeHead(200, { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', ...(gz ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : { 'Content-Length': s.size }) });
      const body = createReadStream(file);
      gz ? body.pipe(createGzip()).pipe(res) : body.pipe(res);
    } catch { res.writeHead(404).end('not found'); }
  });
  return new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', () => ok(server)));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
  const { startWorker } = await import('./server/local.mjs'), artifacts = arg('--artifacts', ARTIFACTS), worker = await startWorker({ persist: path.join(artifacts, 'app', 'server-state') });
  const s = await startServer({ port: Number(arg('--port', 8780)), artifacts, worker });
  console.log(`http://localhost:${s.address().port}/`);
}
