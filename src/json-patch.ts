import type { JsonPatchOp } from './types.js';

/** JSON Pointer 조각 이스케이프(RFC 6901). */
const esc = (k: string) => k.replace(/~/g, '~0').replace(/\//g, '~1');

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 두 JSON 값의 차이 → JSON Patch(RFC 6902). 객체는 키 단위로 내려가고, 배열은 같은 길이면 칸 단위,
 * 길이가 다르면 통째로 replace(목록이 자라는 경우 단순·안전 — 이동 탐지는 하지 않는다).
 * 상태 델타(AG-UI STATE_DELTA 와 같은 모양)로 나간다.
 */
export function diff(a: unknown, b: unknown, base = ''): JsonPatchOp[] {
  if (Object.is(a, b)) return [];
  if (isObj(a) && isObj(b)) {
    const ops: JsonPatchOp[] = [];
    for (const k of Object.keys(a)) if (!(k in b)) ops.push({ op: 'remove', path: `${base}/${esc(k)}` });
    for (const k of Object.keys(b)) {
      const p = `${base}/${esc(k)}`;
      if (!(k in a)) ops.push({ op: 'add', path: p, value: b[k] });
      else ops.push(...diff(a[k], b[k], p));
    }
    return ops;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    const ops: JsonPatchOp[] = [];
    a.forEach((v, i) => ops.push(...diff(v, b[i], `${base}/${i}`)));
    return ops;
  }
  if (a === undefined) return [{ op: 'add', path: base, value: b }];
  if (b === undefined) return [{ op: 'remove', path: base }];
  return [{ op: 'replace', path: base, value: b }];
}

/** JSON Patch 적용(테스트·구독자 미러용) — 새 값을 돌려준다(원본 불변). */
export function applyPatch(doc: unknown, ops: JsonPatchOp[]): unknown {
  let root: unknown = structuredCloneSafe(doc);
  for (const op of ops) {
    if (op.path === '') {
      root = op.op === 'remove' ? undefined : structuredCloneSafe(op.value);
      continue;
    }
    const segs = op.path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let parent = root as Record<string, unknown> | unknown[];
    for (const s of segs.slice(0, -1)) parent = (parent as Record<string, unknown>)[s] as Record<string, unknown>;
    const last = segs[segs.length - 1]!;
    if (op.op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(last), 1);
      else delete (parent as Record<string, unknown>)[last];
    } else {
      (parent as Record<string, unknown>)[last] = structuredCloneSafe(op.value);
    }
  }
  return root;
}

/** state 에서 가릴 경로(JSON Pointer)를 '***' 로 — 비밀값이 밖으로 나가지 않게(원본 불변). */
export function redact(state: unknown, paths: readonly string[] | undefined): unknown {
  if (!paths?.length || state === undefined) return state;
  const out = structuredCloneSafe(state);
  for (const p of paths) {
    const segs = p.replace(/^\//, '').split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let cur = out as Record<string, unknown>;
    for (const s of segs.slice(0, -1)) {
      if (!cur || typeof cur !== 'object') break;
      cur = cur[s] as Record<string, unknown>;
    }
    const last = segs[segs.length - 1]!;
    if (cur && typeof cur === 'object' && last in cur) cur[last] = '***';
  }
  return out;
}

function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
