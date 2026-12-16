---
layout: post
title: "Zustand 기초: store 만들기, 선택자, 인스턴스별 store와 경쟁 상태 방지"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: frontend-react
tags: [React, Zustand, 상태 관리, Context, TypeScript]
---

React에서 컴포넌트 여러 곳이 같은 상태를 공유해야 할 때, props를 계속 아래로 내려 주는 방식(prop drilling)은 금방 한계에 닿는다. Context나 Redux 같은 선택지 중 Zustand는 코드가 가장 적고 배우기 쉬운 편이다. 이 글에서는 Zustand의 기본 사용법, 리렌더링을 줄이는 선택자(selector), 불변 업데이트, 사용자별로 store를 따로 만드는 방법, 비동기 갱신에서 생기는 경쟁 상태를 막는 패턴을 정리했다.

## 상태를 공유하는 방법들

| 방법 | 특징 |
| --- | --- |
| props 내리기 | 단순하지만 깊어지면 중간 컴포넌트가 쓰지도 않는 props를 전달한다 |
| Context | 내장 기능. 값이 바뀌면 **그 Context를 쓰는 모든 컴포넌트**가 리렌더링된다 |
| Redux | 규모가 큰 앱에 적합하지만 작성할 코드(액션, 리듀서)가 많다 |
| **Zustand** | 함수 하나로 store를 만들고 훅으로 읽는다. 필요한 조각만 구독한다 |

서버에서 가져온 데이터(목록, 사용자 정보)의 캐싱과 갱신은 TanStack Query 같은 서버 상태 도구가 더 잘 맞는다. Zustand는 **클라이언트 상태**(UI 상태, 장바구니, 현재 선택, 로컬 설정)에 적합하다.

## 가장 단순한 store

```ts
import { create } from 'zustand'

type CounterState = {
  count: number
  increment: () => void
  reset: () => void
}

export const useCounter = create<CounterState>((set) => ({
  count: 0,
  increment: () => set((state) => ({ count: state.count + 1 })),
  reset: () => set({ count: 0 }),
}))
```

- `create`는 **훅**(`useCounter`)을 반환한다
- `set`으로 상태를 바꾼다. 객체를 주면 **기존 상태와 얕게 병합**(shallow merge)된다. 일부 필드만 넘겨도 나머지는 유지된다
- 이전 상태를 바탕으로 계산할 때는 함수형(`set((state) => ...)`)으로 쓴다

컴포넌트에서는 훅을 호출해서 읽는다.

```tsx
function Counter() {
  const count = useCounter((s) => s.count)
  const increment = useCounter((s) => s.increment)
  return <button onClick={increment}>{count}</button>
}
```

Provider로 감쌀 필요가 없다. 어디서든 훅을 쓰면 같은 store를 본다.

## 선택자로 리렌더링 줄이기

훅에 넘기는 함수가 **선택자(selector)** 다. 컴포넌트는 선택자가 반환한 값이 **바뀔 때만** 리렌더링된다.

```tsx
const count = useCounter((s) => s.count)     // count 가 바뀔 때만 리렌더링
const all = useCounter()                      // 선택자 없음: 아무 필드가 바뀌어도 리렌더링 (피한다)
```

값은 `===`(참조 동일성)로 비교한다. 선택자에서 **매번 새 객체나 배열을 만들어 반환하면** 값이 같아도 참조가 달라서 계속 리렌더링되고, Zustand v5에서는 무한 렌더링 오류로 이어질 수 있다.

```tsx
// 나쁜 예: 렌더링마다 새 객체가 만들어진다
const { count, increment } = useCounter((s) => ({ count: s.count, increment: s.increment }))

// 좋은 예 1: 필드를 각각 선택한다
const count = useCounter((s) => s.count)
const increment = useCounter((s) => s.increment)

// 좋은 예 2: useShallow 로 얕은 비교를 쓴다 (v5)
import { useShallow } from 'zustand/react/shallow'
const { count, increment } = useCounter(useShallow((s) => ({ count: s.count, increment: s.increment })))
```

## 불변 업데이트

Zustand는 상태를 직접 고치지 않고 **새 값으로 교체**하는 방식을 전제로 한다. 중첩된 객체나 배열을 바꿀 때 원본을 변경(mutation)하면 참조가 같아서 변화를 감지하지 못한다.

```ts
// 나쁜 예
set((s) => { s.items.push(item); return s })

// 좋은 예: 새 배열을 만든다
set((s) => ({ items: [...s.items, item] }))

// 배열 요소 하나 수정
set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, done: true } : i)) }))

// 삭제
set((s) => ({ items: s.items.filter((i) => i.id !== id) }))
```

깊은 중첩이 많으면 `immer` 미들웨어로 변경하는 듯한 문법을 쓸 수 있지만, 상태를 납작하게 설계하는 편이 먼저다.

## 상태를 판별 유니온으로 모델링하기

비동기 데이터의 상태는 `loading`, `ready`, `error` 중 하나다. 불리언 여러 개(`isLoading`, `hasError`)로 따로 두면 "로딩 중이면서 오류"처럼 불가능한 조합이 생긴다. TypeScript의 **판별 유니온**으로 가능한 상태만 표현한다.

```ts
type CreditState =
  | { status: 'loading' }
  | { status: 'ready'; balance: number }
  | { status: 'error' }

// 사용
if (state.status === 'ready') {
  console.log(state.balance)      // ready 일 때만 balance 에 접근할 수 있다
}
```

## 사용자별로 store를 새로 만들기

`create`로 만든 store는 모듈에 하나만 존재하는 **전역 싱글턴**이다. 로그인한 사용자가 바뀔 때 이전 사용자의 상태가 남으면 안 되는 경우(잔액, 개인 설정)나 테스트에서 독립된 store가 필요할 때는 문제가 된다. 이럴 때는 `createStore`(바닐라 store)로 **인스턴스를 만드는 함수**를 두고, Context로 하위 트리에 제공한다.

```tsx
import { createStore, useStore, type StoreApi } from 'zustand'
import { createContext, useContext } from 'react'

type CreditStoreState = {
  state: CreditState
  refresh: () => Promise<void>
  cancel: () => void
}

export function createCreditStore(token: string, load: () => Promise<number>) {
  return createStore<CreditStoreState>((set) => ({
    state: { status: 'loading' },
    refresh: async () => { /* ... */ },
    cancel: () => { /* ... */ },
  }))
}

const CreditContext = createContext<StoreApi<CreditStoreState> | null>(null)

export function CreditProvider({ token, children }: { token: string; children: React.ReactNode }) {
  const store = useMemo(() => createCreditStore(token, fetchCredits), [token])   // 토큰이 바뀌면 새 store
  return <CreditContext.Provider value={store}>{children}</CreditContext.Provider>
}

export function useCredits<T>(selector: (s: CreditStoreState) => T): T {
  const store = useContext(CreditContext)
  if (!store) throw new Error('CreditProvider 안에서 써야 합니다')
  return useStore(store, selector)
}
```

이 구조의 장점은 다음과 같다.

- 사용자가 로그아웃하고 다른 사람이 로그인하면 **토큰이 바뀌어 store가 새로 만들어지므로** 이전 상태가 남지 않는다
- `load` 함수를 인자로 받아서, 테스트에서 가짜 함수로 바꿔 끼울 수 있다
- 훅 호출 순서를 유지해야 하므로(훅은 조건문 안에서 부를 수 없다) 비로그인 상태에서도 빈 store 하나를 제공하는 편이 편하다

## 비동기 갱신의 경쟁 상태 막기

버튼을 연속으로 눌러 `refresh()`가 두 번 호출되면, 먼저 시작한 요청이 **나중에 도착**해서 최신 결과를 덮어쓸 수 있다. 또 요청 도중 사용자가 바뀌면 이전 사용자의 응답이 새 사용자의 store에 반영될 수도 있다. 요청에 **번호표**를 붙이고, 응답이 왔을 때 번호가 최신인지 확인하면 막을 수 있다.

```ts
export function createCreditStore(token: string, load: () => Promise<number>, currentToken: () => string | undefined) {
  let request = 0                                   // 요청 번호

  return createStore<CreditStoreState>((set) => ({
    state: { status: 'loading' },

    refresh: async () => {
      if (currentToken() !== token) return          // 이미 다른 사용자의 세션이면 하지 않는다
      const id = ++request                          // 이 요청의 번호
      set({ state: { status: 'loading' } })
      try {
        const balance = await load()
        if (id === request && currentToken() === token) {          // 최신 요청이고 같은 사용자일 때만 반영
          set({ state: { status: 'ready', balance } })
        }
      } catch (error) {
        if (id === request && currentToken() === token) {
          console.error('잔액 조회 실패:', error)
          set({ state: { status: 'error' } })
        }
      }
    },

    cancel: () => { request++ },                    // 진행 중인 요청의 번호를 낡게 만든다
  }))
}
```

`request++`만으로 "진행 중인 요청의 응답을 무시"하는 효과를 낸다. 화면을 떠날 때 `cancel()`을 호출하면, 늦게 도착한 응답이 이미 사라진 화면의 상태를 건드리지 않는다. `AbortController`로 요청 자체를 취소하는 방법과 병행할 수 있다.

## 외부에서 store 읽고 쓰기

`create`가 반환한 훅에는 `getState`, `setState`, `subscribe`가 붙어 있어서 React 밖(이벤트 핸들러, 유틸 함수)에서도 쓸 수 있다.

```ts
useCounter.getState().increment()          // 훅 없이 직접 호출
const unsub = useCounter.subscribe((state) => console.log(state.count))
```

렌더링과 무관하게 현재 값만 읽을 때 유용하지만, 컴포넌트 안에서는 `getState`보다 훅으로 구독해야 화면이 갱신된다.

## 미들웨어

| 미들웨어 | 용도 |
| --- | --- |
| `persist` | 상태를 localStorage 등에 저장하고 복원한다. 토큰 같은 민감한 값은 저장하지 않는다 |
| `devtools` | Redux DevTools로 상태 변화를 확인한다 |
| `immer` | 변경하는 문법으로 불변 업데이트를 쓴다 |

## 자주 하는 실수

- **선택자 없이 store 전체를 구독한다.** 아무 필드만 바뀌어도 리렌더링된다
- **선택자에서 새 객체를 만든다.** 무한 렌더링이나 불필요한 리렌더링의 원인이다
- **상태를 직접 변경한다.** 변화가 감지되지 않는다
- **서버 데이터를 Zustand에 복사해 직접 갱신 로직을 짠다.** 서버 상태 도구에 맡기는 편이 낫다
- **사용자별 상태를 전역 싱글턴에 둔다.** 로그아웃 후에도 남아서 정보가 노출될 수 있다
- **비동기 응답을 무조건 반영한다.** 번호표나 취소로 낡은 응답을 버린다

## 정리

- Zustand는 `create`로 만든 훅 하나로 전역 상태를 공유하며 Provider가 필요 없다
- 선택자로 필요한 조각만 구독하고, 선택자에서 새 참조를 만들지 않는다(`useShallow` 활용)
- 상태는 불변으로 교체하고, 비동기 상태는 판별 유니온으로 모델링한다
- 사용자나 테스트별로 독립된 상태가 필요하면 `createStore` + Context로 인스턴스를 만든다
- 비동기 갱신에는 요청 번호표(와 취소)를 붙여 낡은 응답이 최신 상태를 덮어쓰지 못하게 한다
