import { describe, expect, it } from 'vitest';
import { ComponentBinding, UiPage, type UiEvent } from './index.js';

describe('ComponentBinding — 어댑터 공용 동기화', () => {
  it('렌더마다 sync 해도 바뀐 것만 나간다 — 등록 1회·같은 state 는 델타 없음', () => {
    const page = new UiPage();
    const kinds: string[] = [];
    page.subscribe((e: UiEvent) => kinds.push(e.kind));
    const b = new ComponentBinding(page);
    for (let i = 0; i < 3; i++) b.sync({ id: 'l', type: 'list', state: { n: 1 } });
    b.sync({ id: 'l', type: 'list', state: { n: 2 } });
    expect(kinds).toEqual(['mount', 'state']);
    expect(page.describe({ root: 'l' }).state).toEqual({ n: 2 });
  });

  it('핸들러는 프록시 — 렌더마다 새 클로저여도 최신을 부른다, 행동이 추가되면 메타 갱신', async () => {
    const page = new UiPage();
    const b = new ComponentBinding(page);
    b.sync({ id: 'c', type: 'card', actions: { a: { description: '' } } }, { a: () => 'v1' });
    b.sync({ id: 'c', type: 'card', actions: { a: { description: '' } } }, { a: () => 'v2' });
    expect(await page.invoke('c', 'a')).toEqual({ ok: true, value: 'v2' });
    b.sync({ id: 'c', type: 'card', actions: { a: { description: '' }, b: { description: '' } } }, { a: () => 1, b: () => 'b' });
    expect(await page.invoke('c', 'b')).toEqual({ ok: true, value: 'b' });
    expect(Object.keys(page.describe({ root: 'c' }).actions ?? {})).toEqual(['a', 'b']);
  });

  it('id 가 바뀌면 옛 등록 해지 후 새 등록, null 이면 해지, dispose 후 재sync 는 재등록(React StrictMode)', () => {
    const page = new UiPage();
    const b = new ComponentBinding(page);
    b.sync({ id: 'x', type: 'card' });
    b.sync({ id: 'y', type: 'card' });
    expect(page.describe().children.map((c) => c.id)).toEqual(['y']);
    b.sync(null);
    expect(page.describe().children).toEqual([]);
    b.sync({ id: 'y', type: 'card' });
    b.dispose();
    b.sync({ id: 'y', type: 'card' });
    expect(page.describe().children.map((c) => c.id)).toEqual(['y']);
  });
});
