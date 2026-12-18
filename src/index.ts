/**
 * Atlas UI Protocol 코어 — 프레임워크 중립(의존 0). design/ui-component-protocol.md
 *
 * 쓰는 법(어댑터가 감싼다):
 *   const page = new UiPage({ confirm, audit });
 *   const h = page.register({ id: 'orders', type: 'list', actions: { open: { description: '행 열기' } } }, { open: (i) => … });
 *   h.setState({ items: [...], total: 3 });          // Content Model — 델타가 구독자에게
 *   page.describe();                                  // 트리 스냅샷
 *   page.subscribe((e) => …);                         // 이벤트 흐름
 *   await page.invoke('orders', 'open', { id: 'A' }, 'agent');   // Delegation Policy 판정 후 실행
 */
export * from './types.js';
export { UiPage, type ComponentHandle, type UiPageOptions } from './registry.js';
export { diff, applyPatch, redact } from './json-patch.js';
export { ComponentBinding } from './binding.js';
