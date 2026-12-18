import type { ComponentHandle, UiPage } from './registry.js';
import type { ActionHandler, ComponentDescriptor } from './types.js';

/**
 * 컴포넌트 바인딩 — 프레임워크 어댑터(React hook·Vue composable·Web Component)가 공유하는 **동기화 로직**.
 * 어댑터는 렌더(또는 반응형 갱신)마다 `sync(기술자, 핸들러)` 만 부르고, 사라질 때 `dispose()` 한다.
 *
 * - 처음 sync → 등록. id 가 바뀌면 옛 등록을 풀고 새로 등록.
 * - 메타(type·role·layout·actions…)가 바뀌면 update + 핸들러 프록시 갱신.
 * - state 가 바뀌면(JSON 비교) setState → 델타 이벤트. 같으면 아무것도 안 나간다(렌더마다 불러도 된다).
 * - 핸들러는 **프록시로 등록**한다 — 렌더마다 새 클로저가 와도 재등록 없이 최신 핸들러를 부른다.
 */
export class ComponentBinding {
  private handle: ComponentHandle | null = null;
  private handlers: Record<string, ActionHandler> = {};
  private metaKey = '';
  private stateKey = '';

  constructor(readonly page: UiPage) {}

  sync(desc: ComponentDescriptor | null | undefined, handlers?: Record<string, ActionHandler>): void {
    this.handlers = handlers ?? {};
    if (!desc) {
      this.dispose();
      return;
    }
    if (this.handle && this.handle.id !== desc.id) this.dispose();
    const { state, ...meta } = desc;
    const mk = JSON.stringify(meta);
    const sk = JSON.stringify(state ?? null);
    if (!this.handle) {
      this.handle = this.page.register(desc, this.proxies(desc));
      this.metaKey = mk;
      this.stateKey = sk;
      return;
    }
    if (mk !== this.metaKey) {
      this.handle.update(meta);
      this.handle.setHandlers(this.proxies(desc));
      this.metaKey = mk;
    }
    if (sk !== this.stateKey) {
      this.handle.setState(state);
      this.stateKey = sk;
    }
  }

  /** 컴포넌트 이벤트 발행(등록 전이면 버린다). */
  emit(name: string, payload?: unknown): void {
    this.handle?.emit(name, payload);
  }

  dispose(): void {
    this.handle?.unregister();
    this.handle = null;
    this.metaKey = '';
    this.stateKey = '';
  }

  private proxies(desc: ComponentDescriptor): Record<string, ActionHandler> {
    const out: Record<string, ActionHandler> = {};
    for (const name of Object.keys(desc.actions ?? {})) {
      out[name] = (input, ctx) => {
        const h = this.handlers[name];
        if (!h) throw new Error(`핸들러가 없습니다: ${desc.id}.${name}`);
        return h(input, ctx);
      };
    }
    return out;
  }
}
