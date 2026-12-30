// H6의 사진 목록과 사람이 그린 상자(splits/h6_openimages_boxes.csv). 사진은 저장소 밖에 있다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA } from '../paths.mjs';

export const ROOT = path.join(DATA, 'external/openimages/framing');
const [head, ...lines] = readFileSync('splits/h6_openimages_boxes.csv', 'utf8').trim().split('\n').map((l) => l.split(','));
export const FOUND = lines.map((l) => { const o = Object.fromEntries(head.map((k, i) => [k, l[i]])); return { id: o.id, category: o.category, role: o.role, width: Number(o.width), height: Number(o.height), x0: Number(o.XMin), x1: Number(o.XMax) }; });
