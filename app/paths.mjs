// 이 PC에만 있는 자리. 환경 변수가 먼저고, 없으면 app/local.json(저장소에 넣지 않는다), 그것도 없으면 저장소의 artifacts/ 폴더와 PATH를 쓴다.
// app/local.json의 예: { "artifacts": "D:/fifteen-artifacts", "data": "D:/fifteen-data", "ffmpeg": "D:/ffmpeg/bin" }
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), FILE = path.join(HERE, 'local.json'), local = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
export const ARTIFACTS = path.resolve(process.env.FIFTEEN_ARTIFACTS ?? local.artifacts ?? path.join(HERE, '..', 'artifacts'));
/** 받은 자료(대회 자료, Open Images). 앱은 쓰지 않는다 */
export const DATA = path.resolve(process.env.FIFTEEN_DATA ?? local.data ?? path.join(HERE, '..', 'data'));
const BIN = process.env.FFMPEG_DIR ?? local.ffmpeg;
/** ffmpeg나 ffprobe를 부르는 이름 */
export const ffmpeg = (name) => (BIN ? path.join(BIN, name) : name);
/** 따로 받아 둔 실행 파일. npm이 받아 둔 것이 있으면 필요 없다(docs/HOSTING.md '로컬에서 돌리기') */
export const WORKERD = process.env.WORKERD_DIR ?? path.join(ARTIFACTS, 'app', 'tools', 'package'), ESBUILD = process.env.ESBUILD_BINARY_PATH ?? path.join(ARTIFACTS, 'app', 'tools', 'esbuild', 'package', 'esbuild.exe');
/** puppeteer가 쓰는 Chrome: CHROME이 없으면 설치된 것을 찾는다 */
export const CHROME = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' };
