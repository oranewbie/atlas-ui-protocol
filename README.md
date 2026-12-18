# atlas-ui-protocol

**Atlas UI Protocol** 코어 — 프레임워크 중립, 의존 0.
화면의 컴포넌트가 자기 **구조·데이터·상태(Content Model)** 와 **행동·이벤트(Actions)** 를 내놓고,
Root Page(`UiPage`)가 그것을 묶어 에이전트·프로그램이 화면을 **데이터로 관찰하고 제어**하게 한다.
누가 무엇을 할 수 있는지는 **Delegation Policy**(행동별 정책 + 위임 모드)가 정한다.

쓰는 곳: Atlas Studio(front-shell — React 어댑터) · atlas-react(View Registry). 각자는 어댑터만 갖고 코어는 이것 하나다.

## 세 부분

| 부분 | 무엇 | 자리 |
|---|---|---|
| Content Model | 구조·데이터·상태 | `id`·`type`·`parent`·`layout`·`state`·`stateSchema`·`redact` |
| Actions | 호출 가능한 행동과 이벤트 | `actions`(+ 입력 JSON Schema)·`events` |
| Delegation Policy | 누가·확인·감사 | `ActionPolicy {invokers, confirm, audit}` · `UiPage.mode`(observe·suggest·act) |

## 사용

```ts
import { UiPage, ComponentBinding } from 'atlas-ui-protocol';

const page = new UiPage({ confirm: askHuman, audit: log });
const h = page.register(
  { id: 'orders', type: 'table', actions: { open: { description: 'Open an order', policy: { invokers: ['human', 'agent'] } } } },
  { open: (input) => openOrder(input) },
);
h.setState({ rows: [...], total: 3 });     // 바뀐 것은 JSON Patch 로 구독자에게
page.describe();                            // 트리 스냅샷
page.subscribe((e) => …);                   // mount·unmount·state·event·action
page.recent(cursor);                        // 최근 이벤트(링 버퍼)
await page.invoke('orders', 'open', { id: 'A' }, 'agent');  // 정책 판정 → 실행
```

프레임워크 어댑터는 렌더(반응형 갱신)마다 `ComponentBinding.sync(기술자, 핸들러)` 만 부르고 사라질 때 `dispose()` 한다
— 바뀐 것만 나가고, 핸들러는 프록시라 매 렌더 새 클로저여도 재등록이 없다.

## 설치(소비 앱)

```jsonc
// package.json — 태그로 받는다(git 의존이면 prepare 가 dist 를 빌드한다)
"atlas-ui-protocol": "git+https://github.com/oranewbie/atlas-ui-protocol.git#v0.2.0"
```

## 개발

```sh
npm install
npm test          # vitest
npm run build     # dist/ (ESM + .d.ts)
```

명세의 진실: atlas-studio `design/ui-component-protocol.md`(설계·결정·Studio 적용 기록).
2026-12-18 atlas-studio `packages/ui-protocol`(@atlas-studio/ui-protocol)에서 분리 — atlas-react 적용을 위해(사용자 결정).

## 변경

- **0.2.0** — `ActionSpec.redactInput`(행동 입력의 비밀값을 이벤트·감사·확인 요청에서 가린다 — 핸들러는 원본) ·
  `UiPage.configure(opts)`(모듈 싱글턴 Root Page 에 확인·감사·모드를 나중에 붙이고 뗀다). atlas-react 적용 중 발견(peer UIP-2).
- **0.1.0** — 첫 분리(atlas-studio packages/ui-protocol).
