/**
 * Atlas UI Protocol — 코어 타입. 세 부분(design/ui-component-protocol.md):
 * - **Content Model**: 컴포넌트가 내놓는 구조·데이터·상태(`id`·`type`·`parent`·`layout`·`state`·`stateSchema`)
 * - **Actions**: 호출 가능한 행동과 발생하는 이벤트(`actions`·`events`)
 * - **Delegation Policy**: 누가 무엇을 할 수 있나(`ActionPolicy`·`Mode`)
 *
 * 프레임워크 중립 — React·Vue·plain JS 어댑터가 이 타입으로 등록한다. 값은 전부 JSON 직렬화 가능해야 한다
 * (에이전트·다른 프로세스로 그대로 나간다).
 */

/** JSON Schema(부분) — 코어는 검증하지 않고 그대로 나른다(에이전트가 읽는 설명서). */
export type JSONSchema = Record<string, unknown>;

/** 행동을 부르는 주체. 사람의 조작도 같은 경로로 흐른다(에이전트가 사람이 한 일을 본다). */
export type Invoker = 'human' | 'agent' | 'program';

/** 위임 모드 — observe: 읽기·구독만 · suggest: 사람 아닌 주체의 행동은 사람 확인을 거친다 · act: 정책이 허락하면 바로. */
export type Mode = 'observe' | 'suggest' | 'act';

/** 행동별 정책 — 모드보다 우선한다(confirm:'always' 면 act 모드에서도 사람 확인). */
export interface ActionPolicy {
  /** 부를 수 있는 주체. 기본: 셋 다. */
  invokers?: Invoker[];
  /** 사람 확인 — never(기본) · agent(사람 아닌 주체가 부를 때) · always(사람이 부를 때도). */
  confirm?: 'never' | 'agent' | 'always';
  /** 감사 기록(누가·언제·무엇) — 기록 함수는 레지스트리 옵션 `audit`. */
  audit?: boolean;
}

export interface ActionSpec {
  /** 에이전트가 읽는 설명 — 무엇을 하는지·언제 쓰는지. */
  description: string;
  input?: JSONSchema;
  policy?: ActionPolicy;
  /**
   * 밖으로 내보낼 때 가릴 **입력** 경로(JSON Pointer — 예 '/values/password'). 행동 이벤트(kind 'action')·감사 기록·사람 확인 요청에
   * 적용된다. 핸들러는 원본을 받는다. 없으면 입력이 그대로 나간다(v0.2 — atlas-react peer 발견: 폼 setValues 의 비밀번호가 recent() 로 샜다).
   */
  redactInput?: string[];
}

export interface EventSpec {
  description?: string;
  payload?: JSONSchema;
}

export interface Layout {
  /** 화면 영역 이름(예: 'sidebar'·'main'·'chat'). */
  region?: string;
  /** 형제 사이 순서(작을수록 앞). 없으면 등록 순서. */
  order?: number;
  visible?: boolean;
}

/** 컴포넌트 기술자 — 어댑터가 등록한다. */
export interface ComponentDescriptor {
  /** 페이지 안에서 안정적이어야 한다 — 다시 그려도 같은 id(에이전트가 기억해 다시 부른다). */
  id: string;
  /** 'list' | 'table' | 'card' | 'form' … 또는 접두어 도메인 type('chat.message'). 어휘는 vocabulary.ts. */
  type: string;
  /** 사람이 읽는 이름(접근성 name 자리). */
  role?: string;
  /** 부모 id — 트리. 부모가 아직 없으면 루트에 붙어 보인다(나중에 부모가 오면 그 밑으로). */
  parent?: string;
  layout?: Layout;
  /** Content Model — JSON. */
  state?: unknown;
  stateSchema?: JSONSchema;
  /** 밖으로 내보낼 때 가릴 state 경로(JSON Pointer — 예 '/password'). 비밀값이 에이전트로 새지 않게. */
  redact?: string[];
  events?: Record<string, EventSpec>;
  actions?: Record<string, ActionSpec>;
}

/** 행동 핸들러 — 어댑터가 컴포넌트 안에서 단다. 반환값은 JSON(결과로 나간다). */
export type ActionHandler = (input: unknown, ctx: { invoker: Invoker }) => unknown | Promise<unknown>;

/** describe() 의 트리 노드 — 핸들러는 빠지고 기술(메타)만. */
export interface ComponentNode {
  id: string;
  type: string;
  role?: string;
  layout?: Layout;
  state?: unknown;
  stateSchema?: JSONSchema;
  events?: Record<string, EventSpec>;
  actions?: Record<string, ActionSpec>;
  children: ComponentNode[];
}

/** RFC 6902 JSON Patch 연산(코어가 내는 것만). */
export type JsonPatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: unknown };

/** 구독자에게 가는 이벤트 봉투 — 상태 델타·컴포넌트 이벤트·행동 호출·마운트가 한 흐름이다. */
export interface UiEvent {
  /** 레지스트리 안 단조 증가 번호 — 놓친 것을 알 수 있다. */
  seq: number;
  /** epoch ms. */
  at: number;
  /** 컴포넌트 id. */
  id: string;
  kind: 'mount' | 'unmount' | 'state' | 'event' | 'action';
  /** event·action 의 이름. */
  name?: string;
  payload?: unknown;
  /** kind:'state' — 직전 state 대비 변화(redact 적용 후). */
  patch?: JsonPatchOp[];
  /** kind:'action' — 부른 주체. */
  invoker?: Invoker;
}

export type ActionResult =
  | { ok: true; value?: unknown }
  | { ok: false; code: 'not_found' | 'forbidden' | 'observe_mode' | 'declined' | 'needs_confirm' | 'error'; message: string };

/** 사람 확인 요청 — 레지스트리 옵션 `confirm` 이 받는다(Studio 는 render 툴 팝업으로 연결). */
export interface ConfirmRequest {
  id: string;
  type: string;
  role?: string;
  action: string;
  description: string;
  input: unknown;
  invoker: Invoker;
}

/** 감사 기록 한 줄. */
export interface AuditRecord {
  at: number;
  id: string;
  action: string;
  invoker: Invoker;
  input: unknown;
  result: ActionResult;
}
