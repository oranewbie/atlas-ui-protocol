import { describe, expect, it, vi } from 'vitest';
import { UiPage, applyPatch, diff, type UiEvent } from './index.js';

describe('Content Model — 트리·상태·델타', () => {
  it('describe: 부모-자식 트리, layout.order → 등록 순, 부모 없으면 루트', () => {
    const page = new UiPage();
    page.register({ id: 'dock', type: 'chat.dock' });
    page.register({ id: 'm2', type: 'chat.message', parent: 'dock', layout: { order: 2 } });
    page.register({ id: 'm1', type: 'chat.message', parent: 'dock', layout: { order: 1 } });
    page.register({ id: 'orphan', type: 'card', parent: 'later' });
    const tree = page.describe();
    expect(tree.children.map((c) => c.id)).toEqual(['dock', 'orphan']);
    expect(tree.children[0]!.children.map((c) => c.id)).toEqual(['m1', 'm2']);
    // 부모가 나중에 오면 그 밑으로
    page.register({ id: 'later', type: 'region' });
    expect(page.describe({ root: 'later' }).children.map((c) => c.id)).toEqual(['orphan']);
    expect(page.describe({ depth: 1 }).children[0]!.children).toEqual([]);
  });

  it('setState → JSON Patch 델타 이벤트, 바뀐 게 없으면 이벤트 없음 — 구독자는 패치로 미러를 맞춘다', () => {
    const page = new UiPage();
    const events: UiEvent[] = [];
    page.subscribe((e) => events.push(e));
    const h = page.register({ id: 'list', type: 'list', state: { items: [{ id: 'a' }], total: 1 } });
    let mirror: unknown = page.describe({ root: 'list' }).state;
    h.setState({ items: [{ id: 'a', selected: true }], total: 1 });
    h.setState({ items: [{ id: 'a', selected: true }], total: 1 }); // 같은 값
    const deltas = events.filter((e) => e.kind === 'state');
    expect(deltas).toHaveLength(1);
    expect(deltas[0]!.patch).toEqual([{ op: 'add', path: '/items/0/selected', value: true }]);
    mirror = applyPatch(mirror, deltas[0]!.patch!);
    expect(mirror).toEqual(page.describe({ root: 'list' }).state);
  });

  it('redact: 비밀값은 describe·델타 모두에서 가려진다', () => {
    const page = new UiPage();
    const events: UiEvent[] = [];
    page.subscribe((e) => events.push(e));
    const h = page.register({ id: 'login', type: 'form', state: { user: 'kim', password: 'p1' }, redact: ['/password'] });
    expect(page.describe({ root: 'login' }).state).toEqual({ user: 'kim', password: '***' });
    h.setState({ user: 'kim', password: 'p2' });
    expect(events.filter((e) => e.kind === 'state')).toHaveLength(0); // 가린 값의 변화는 밖에서 안 보인다
    h.setState({ user: 'lee', password: 'p3' });
    expect(JSON.stringify(events)).not.toContain('p3');
  });

  it('마운트·해지 이벤트, 같은 id 재등록 후 옛 손잡이의 해지는 새 등록을 지우지 않는다', () => {
    const page = new UiPage();
    const kinds: string[] = [];
    page.subscribe((e) => kinds.push(`${e.kind}:${e.id}`));
    const old = page.register({ id: 'x', type: 'card' });
    page.register({ id: 'x', type: 'card' });
    old.unregister();
    expect(page.describe().children.map((c) => c.id)).toEqual(['x']);
    expect(kinds).toEqual(['mount:x']);
  });

  it('최근 이벤트 링 버퍼 — since 이후만, 상한 유지', () => {
    const page = new UiPage({ ringSize: 3 });
    const h = page.register({ id: 'c', type: 'card', state: 0 });
    for (let i = 1; i <= 5; i++) h.setState(i);
    const all = page.recent();
    expect(all).toHaveLength(3);
    expect(page.recent(all[1]!.seq)).toHaveLength(1);
  });
});

describe('Actions · Delegation Policy', () => {
  const mk = (opts: ConstructorParameters<typeof UiPage>[0] = {}) => {
    const page = new UiPage(opts);
    const run = vi.fn((input: unknown) => ({ echoed: input }));
    page.register(
      {
        id: 'card',
        type: 'chat.card',
        actions: {
          open: { description: '열기' },
          approve: { description: '승인', policy: { invokers: ['human'] } },
          deploy: { description: '배포', policy: { confirm: 'agent', audit: true } },
        },
      },
      { open: run, approve: run, deploy: run },
    );
    return { page, run };
  };

  it('기본 — 누구나 부를 수 있고 결과가 돌아오며 action 이벤트가 남는다(사람이 한 일도 보인다)', async () => {
    const { page } = mk();
    const seen: UiEvent[] = [];
    page.subscribe((e) => seen.push(e));
    expect(await page.invoke('card', 'open', { a: 1 }, 'agent')).toEqual({ ok: true, value: { echoed: { a: 1 } } });
    await page.invoke('card', 'open', undefined, 'human');
    expect(seen.filter((e) => e.kind === 'action').map((e) => e.invoker)).toEqual(['agent', 'human']);
  });

  it('invokers — 사람 전용 행동은 에이전트가 못 부른다(승인 버튼을 사용자 대신 누르지 못하게)', async () => {
    const { page, run } = mk();
    expect(await page.invoke('card', 'approve', undefined, 'agent')).toMatchObject({ ok: false, code: 'forbidden' });
    expect(run).not.toHaveBeenCalled();
    expect((await page.invoke('card', 'approve', undefined, 'human')).ok).toBe(true);
  });

  it('observe 모드 — 사람 외 행동 거절, suggest 모드 — 사람 확인을 거친다', async () => {
    const { page } = mk();
    page.mode = 'observe';
    expect(await page.invoke('card', 'open')).toMatchObject({ ok: false, code: 'observe_mode' });
    expect((await page.invoke('card', 'open', undefined, 'human')).ok).toBe(true);
    page.mode = 'suggest';
    expect(await page.invoke('card', 'open')).toMatchObject({ ok: false, code: 'needs_confirm' }); // 확인 수단 없음 → 실행 안 함
  });

  it('confirm:agent — 확인 수단이 승인하면 실행, 거절하면 declined, 감사 기록은 둘 다', async () => {
    const audit = vi.fn();
    let answer = true;
    const confirm = vi.fn(async () => answer);
    const { page, run } = mk({ confirm, audit });
    expect((await page.invoke('card', 'deploy', { env: 'prod' }, 'agent')).ok).toBe(true);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ id: 'card', action: 'deploy', invoker: 'agent', input: { env: 'prod' } }));
    answer = false;
    expect(await page.invoke('card', 'deploy', {}, 'agent')).toMatchObject({ ok: false, code: 'declined' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(2);
    // 사람이 부르면 confirm:'agent' 는 확인을 건너뛴다
    confirm.mockClear();
    await page.invoke('card', 'deploy', {}, 'human');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('없는 행동·핸들러 오류는 결과 코드로(던지지 않는다)', async () => {
    const page = new UiPage();
    page.register({ id: 'b', type: 'button', actions: { boom: { description: '' } } }, { boom: () => { throw new Error('터짐'); } });
    expect(await page.invoke('b', 'nope')).toMatchObject({ ok: false, code: 'not_found' });
    expect(await page.invoke('b', 'boom')).toMatchObject({ ok: false, code: 'error', message: '터짐' });
  });
});

describe('json-patch', () => {
  it('diff/applyPatch 왕복 — 키 추가·삭제·중첩·배열 길이 변화', () => {
    const a = { x: 1, y: { z: [1, 2] }, gone: true };
    const b = { x: 2, y: { z: [1, 2, 3] }, added: 'n', 'a/b': 1 };
    expect(applyPatch(a, diff(a, b))).toEqual(b);
    expect(diff(a, a)).toEqual([]);
  });
});

describe('v0.2 — 입력 가리기·나중 설정', () => {
  it('redactInput: 행동 이벤트·감사·확인 요청의 입력은 가리고, 핸들러는 원본을 받는다', async () => {
    const audits: unknown[] = [];
    const asked: unknown[] = [];
    const page = new UiPage({
      audit: (r) => audits.push(r.input),
      confirm: async (req) => (asked.push(req.input), true),
    });
    let got: unknown;
    page.register(
      {
        id: 'login',
        type: 'form',
        actions: {
          setValues: {
            description: 'set',
            redactInput: ['/values/password'],
            policy: { audit: true, confirm: 'agent' },
          },
        },
      },
      { setValues: (i) => void (got = i) },
    );
    const input = { values: { user: 'kim', password: 'p1' } };
    expect((await page.invoke('login', 'setValues', input, 'agent')).ok).toBe(true);
    const shown = { values: { user: 'kim', password: '***' } };
    expect(got).toEqual(input);
    expect(page.recent().find((e) => e.kind === 'action')!.payload).toEqual(shown);
    expect(audits).toEqual([shown]);
    expect(asked).toEqual([shown]);
  });

  it('configure: 싱글턴 Root Page 에 확인·감사·모드를 나중에 붙이고 뗀다', async () => {
    const page = new UiPage();
    page.register({ id: 'x', type: 'card', actions: { go: { description: 'go', policy: { confirm: 'agent' } } } }, { go: () => 1 });
    expect(await page.invoke('x', 'go')).toMatchObject({ ok: false, code: 'needs_confirm' });
    page.configure({ confirm: async () => true });
    expect(await page.invoke('x', 'go')).toEqual({ ok: true, value: 1 });
    page.configure({ mode: 'observe' });
    expect(page.mode).toBe('observe');
    expect(await page.invoke('x', 'go')).toMatchObject({ ok: false, code: 'observe_mode' });
    page.configure({ mode: 'act', confirm: undefined });
    expect(await page.invoke('x', 'go')).toMatchObject({ ok: false, code: 'needs_confirm' });
  });
});
