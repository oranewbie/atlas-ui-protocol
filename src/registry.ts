import { diff, redact } from './json-patch.js';
import type {
  ActionHandler,
  ActionResult,
  AuditRecord,
  ComponentDescriptor,
  ComponentNode,
  ConfirmRequest,
  Invoker,
  Mode,
  UiEvent,
} from './types.js';

export interface UiPageOptions {
  /** 위임 모드 초기값(기본 'act'). */
  mode?: Mode;
  /** 사람 확인 — 없으면 확인이 필요한 행동은 'needs_confirm' 으로 거절된다(조용히 실행하지 않는다). */
  confirm?: (req: ConfirmRequest) => Promise<boolean>;
  /** 감사 기록 — 정책 audit:true 인 행동의 호출마다(성공·실패 모두). */
  audit?: (rec: AuditRecord) => void;
  /** 최근 이벤트 보존 개수(구독자가 없을 때 "방금 무슨 일이 있었나" — 기본 200). */
  ringSize?: number;
  /** 시계 — 테스트 주입용. */
  now?: () => number;
}

/** 컴포넌트가 등록 후 쥐는 손잡이 — 어댑터가 상태 갱신·이벤트 발행·행동 핸들러 교체에 쓴다. */
export interface ComponentHandle {
  readonly id: string;
  /** 기술(메타) 갱신 — type·role·layout·events·actions·stateSchema·redact. state 는 setState 로. */
  update(patch: Partial<Omit<ComponentDescriptor, 'id' | 'state'>>): void;
  /** Content Model 갱신 — 직전 대비 JSON Patch 가 'state' 이벤트로 나간다(바뀐 게 없으면 아무것도 안 나간다). */
  setState(state: unknown): void;
  /** 컴포넌트 이벤트 발행(Actions 의 events). */
  emit(name: string, payload?: unknown): void;
  /** 행동 핸들러 교체(렌더마다 새 클로저가 와도 된다). */
  setHandlers(handlers: Record<string, ActionHandler>): void;
  unregister(): void;
}

interface Entry {
  desc: ComponentDescriptor;
  handlers: Record<string, ActionHandler>;
  /** 등록 순서 — layout.order 가 없을 때 형제 순서. */
  seq: number;
}

/**
 * Root Page — 컴포넌트 레지스트리 + describe/subscribe/invoke. 페이지(앱)마다 하나.
 * 노출 통로(Studio 셸 툴·WebMCP·테스트 하네스)는 이 세 함수만 쓴다.
 */
export class UiPage {
  private readonly entries = new Map<string, Entry>();
  private readonly subs = new Set<{ cb: (e: UiEvent) => void; filter?: (e: UiEvent) => boolean }>();
  private readonly ring: UiEvent[] = [];
  private seqNo = 0;
  private regNo = 0;
  private _mode: Mode;
  private opts: UiPageOptions;

  constructor(opts: UiPageOptions = {}) {
    this.opts = { ...opts };
    this._mode = opts.mode ?? 'act';
  }

  /**
   * 옵션을 나중에 붙인다(v0.2) — 앱 단위 Root Page 는 모듈 싱글턴이라 생성 시점에 확인 수단(confirm)·감사(audit)를 모른다.
   * 준 키만 바꾼다(값을 `undefined` 로 주면 그 수단을 뗀다). mode 를 주면 위임 모드도 바꾼다.
   */
  configure(opts: UiPageOptions): void {
    const next: Record<string, unknown> = { ...this.opts };
    for (const [k, v] of Object.entries(opts)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    this.opts = next as UiPageOptions;
    if (opts.mode !== undefined) this._mode = opts.mode;
  }

  get mode(): Mode {
    return this._mode;
  }
  set mode(m: Mode) {
    this._mode = m;
  }

  /** 컴포넌트 등록. 같은 id 가 이미 있으면 교체한다(다시 마운트 — 에이전트가 기억한 id 가 그대로 산다). */
  register(desc: ComponentDescriptor, handlers: Record<string, ActionHandler> = {}): ComponentHandle {
    const prev = this.entries.get(desc.id);
    const entry: Entry = { desc: { ...desc }, handlers: { ...handlers }, seq: prev?.seq ?? this.regNo++ };
    this.entries.set(desc.id, entry);
    if (!prev) this.publish({ id: desc.id, kind: 'mount', payload: { type: desc.type } });
    else if (!Object.is(prev.desc.state, desc.state)) this.publishState(desc.id, prev.desc.state, desc.state, desc.redact);
    const id = desc.id;
    const self = this;
    return {
      id,
      update(patch) {
        const e = self.entries.get(id);
        if (e) e.desc = { ...e.desc, ...patch, id, state: e.desc.state };
      },
      setState(state) {
        const e = self.entries.get(id);
        if (!e) return;
        const before = e.desc.state;
        e.desc = { ...e.desc, state };
        self.publishState(id, before, state, e.desc.redact);
      },
      emit(name, payload) {
        if (self.entries.has(id)) self.publish({ id, kind: 'event', name, payload });
      },
      setHandlers(h) {
        const e = self.entries.get(id);
        if (e) e.handlers = { ...h };
      },
      unregister() {
        // 같은 id 로 다시 등록된 뒤 옛 손잡이가 늦게 해지해도 새 등록을 지우지 않는다(React 재마운트 순서 무관).
        if (self.entries.get(id) === entry) {
          self.entries.delete(id);
          self.publish({ id, kind: 'unmount' });
        }
      },
    };
  }

  /**
   * Content Model 스냅샷(트리). root 를 주면 그 아래만, depth 로 깊이 제한. redact 가 적용된다.
   * 부모가 등록되지 않은 컴포넌트는 루트에 붙는다.
   */
  describe(opts: { root?: string; depth?: number } = {}): ComponentNode {
    const children = new Map<string | undefined, Entry[]>();
    for (const e of this.entries.values()) {
      const p = e.desc.parent && this.entries.has(e.desc.parent) ? e.desc.parent : undefined;
      const list = children.get(p) ?? [];
      list.push(e);
      children.set(p, list);
    }
    const order = (x: Entry) => x.desc.layout?.order ?? Number.MAX_SAFE_INTEGER;
    const build = (e: Entry, depth: number): ComponentNode => {
      const d = e.desc;
      const kids = depth === 0 ? [] : (children.get(d.id) ?? []).slice().sort((a, b) => order(a) - order(b) || a.seq - b.seq);
      return {
        id: d.id,
        type: d.type,
        ...(d.role !== undefined ? { role: d.role } : {}),
        ...(d.layout ? { layout: d.layout } : {}),
        ...(d.state !== undefined ? { state: redact(d.state, d.redact) } : {}),
        ...(d.stateSchema ? { stateSchema: d.stateSchema } : {}),
        ...(d.events ? { events: d.events } : {}),
        ...(d.actions ? { actions: d.actions } : {}),
        children: kids.map((k) => build(k, depth - 1)),
      };
    };
    const depth = opts.depth ?? Number.POSITIVE_INFINITY;
    if (opts.root) {
      const e = this.entries.get(opts.root);
      if (!e) return { id: opts.root, type: 'missing', children: [] };
      return build(e, depth);
    }
    const tops = (children.get(undefined) ?? []).slice().sort((a, b) => order(a) - order(b) || a.seq - b.seq);
    return { id: '', type: 'page', children: tops.map((e) => build(e, depth - 1)) };
  }

  /** 이벤트 구독(상태 델타·컴포넌트 이벤트·행동 호출·마운트). 반환 함수로 해지. */
  subscribe(cb: (e: UiEvent) => void, filter?: (e: UiEvent) => boolean): () => void {
    const sub = { cb, filter };
    this.subs.add(sub);
    return () => this.subs.delete(sub);
  }

  /** 최근 이벤트(링 버퍼) — since 를 주면 그 seq 이후만. */
  recent(since = 0): UiEvent[] {
    return this.ring.filter((e) => e.seq > since);
  }

  /**
   * 행동 호출 — Delegation Policy 를 여기서 판정한다(어댑터·통로가 따로 판정하지 않는다).
   * 순서: 존재 → 모드(observe 면 사람 외 거절) → 주체(invokers) → 확인(confirm·suggest 모드) → 실행 → 감사.
   */
  async invoke(id: string, action: string, input?: unknown, invoker: Invoker = 'agent'): Promise<ActionResult> {
    const e = this.entries.get(id);
    const spec = e?.desc.actions?.[action];
    const handler = e?.handlers[action];
    // 밖으로 나가는 입력(이벤트·감사·확인 요청)은 가린다 — 핸들러만 원본을 받는다.
    const shownInput = redact(input, spec?.redactInput);
    const finish = (result: ActionResult): ActionResult => {
      if (spec?.policy?.audit) this.opts.audit?.({ at: this.now(), id, action, invoker, input: shownInput, result });
      return result;
    };
    if (!e || !spec || !handler) {
      return finish({ ok: false, code: 'not_found', message: `행동이 없습니다: ${id}.${action}` });
    }
    if (this._mode === 'observe' && invoker !== 'human') {
      return finish({ ok: false, code: 'observe_mode', message: '관찰 모드 — 사람만 행동할 수 있습니다.' });
    }
    const allowed = spec.policy?.invokers ?? ['human', 'agent', 'program'];
    if (!allowed.includes(invoker)) {
      return finish({ ok: false, code: 'forbidden', message: `${invoker} 는 이 행동을 할 수 없습니다(허용: ${allowed.join(', ')}).` });
    }
    const c = spec.policy?.confirm ?? 'never';
    const needConfirm = c === 'always' || (invoker !== 'human' && (c === 'agent' || this._mode === 'suggest'));
    if (needConfirm) {
      if (!this.opts.confirm) {
        return finish({ ok: false, code: 'needs_confirm', message: '사람 확인이 필요한데 확인 수단이 없습니다.' });
      }
      const ok = await this.opts.confirm({
        id,
        type: e.desc.type,
        ...(e.desc.role !== undefined ? { role: e.desc.role } : {}),
        action,
        description: spec.description,
        input: shownInput,
        invoker,
      });
      if (!ok) return finish({ ok: false, code: 'declined', message: '사람이 거절했습니다.' });
    }
    this.publish({ id, kind: 'action', name: action, payload: shownInput, invoker });
    try {
      const value = await handler(input, { invoker });
      return finish(value === undefined ? { ok: true } : { ok: true, value });
    } catch (err) {
      return finish({ ok: false, code: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private publishState(id: string, before: unknown, after: unknown, paths?: string[]): void {
    const patch = diff(redact(before, paths), redact(after, paths));
    if (patch.length) this.publish({ id, kind: 'state', patch });
  }

  private publish(ev: Omit<UiEvent, 'seq' | 'at'>): void {
    const full: UiEvent = { seq: ++this.seqNo, at: this.now(), ...ev };
    this.ring.push(full);
    const max = this.opts.ringSize ?? 200;
    if (this.ring.length > max) this.ring.splice(0, this.ring.length - max);
    for (const s of [...this.subs]) {
      if (s.filter && !s.filter(full)) continue;
      try {
        s.cb(full);
      } catch {
        /* 구독자 오류가 다른 구독자·컴포넌트를 막지 않는다 */
      }
    }
  }
}
