---
layout: post
title: "TanStack Query 핵심: 쿼리 키 설계, staleTime, 캐시 무효화"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: frontend-react
tags: [React, TanStack Query, React Query, 캐시, 서버 상태]
---

화면에서 서버 데이터를 다루는 코드는 반복된다. 로딩 상태를 만들고, 오류를 잡고, 같은 데이터를 여러 컴포넌트가 중복 요청하지 않게 하고, 수정 후에는 목록을 다시 불러온다. TanStack Query(예전 이름 React Query)는 이 "서버 상태" 관리를 맡아 주는 라이브러리다. 이 글에서는 서버 상태와 클라이언트 상태의 차이, `useQuery`와 `useMutation`의 기본, 캐시의 신선도(`staleTime`)와 보관(`gcTime`), 쿼리 키를 설계하는 방법과 무효화 전략을 정리했다.

## 서버 상태와 클라이언트 상태

| | 클라이언트 상태 | 서버 상태 |
| --- | --- | --- |
| 예 | 모달이 열렸는가, 입력 중인 글, 선택된 탭 | 상품 목록, 사용자 정보, 주문 내역 |
| 소유자 | 브라우저 | 서버 (우리는 복사본만 가진다) |
| 문제 | 구조화와 공유 | 캐싱, 동기화, 오래된 데이터, 중복 요청, 오류 재시도 |

서버 상태는 "내가 가진 값이 이미 낡았을 수 있다"는 점이 핵심이다. `useState`와 `useEffect`로 직접 다루면 로딩, 오류, 경쟁 상태(요청 순서 뒤바뀜), 캐시를 모두 손으로 짜야 한다. TanStack Query는 서버 상태에 특화해 이를 해결한다. 클라이언트 상태는 `useState`나 Zustand 같은 다른 도구가 맡는다.

## 설치와 기본 설정

```tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const queryClient = new QueryClient()

root.render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
)
```

## useQuery: 조회

```tsx
import { useQuery } from '@tanstack/react-query'

function TaskList() {
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['tasks'],
    queryFn: () => fetch('/api/tasks').then((r) => {
      if (!r.ok) throw new Error('목록을 불러오지 못했습니다')
      return r.json()
    }),
  })

  if (isPending) return <p>불러오는 중…</p>
  if (isError) return <p>{error.message}</p>
  return <ul>{data.map((t) => <li key={t.id}>{t.title}</li>)}</ul>
}
```

- `queryKey`: 이 데이터의 **식별자이자 캐시 키**
- `queryFn`: 데이터를 가져오는 함수. **성공하면 값을 반환하고 실패하면 예외를 던져야** 한다. `fetch`는 4xx, 5xx에서도 예외를 던지지 않으므로 `r.ok`를 직접 확인한다
- 상태: v5에서 `isPending`은 "아직 데이터가 없음", `isFetching`은 "지금 요청 중"(백그라운드 갱신 포함)이다. 이전 버전의 `isLoading`과 이름이 달라 헷갈리기 쉽다

같은 `queryKey`를 쓰는 컴포넌트가 여러 개여도 요청은 **한 번**만 나가고 결과를 공유한다.

## 캐시의 수명: staleTime과 gcTime

두 설정이 동작의 대부분을 결정한다.

```text
staleTime : 데이터를 "신선하다"고 보는 시간 (기본 0)
gcTime    : 아무도 쓰지 않는 캐시를 메모리에 남겨 두는 시간 (기본 5분)
```

- **신선한(fresh) 동안**은 같은 키를 다시 쓰려 해도 서버에 요청하지 않고 캐시를 바로 준다
- **낡은(stale) 상태**가 되면 캐시를 먼저 보여 주고 **뒤에서 다시 요청해** 갱신한다 (stale-while-revalidate)
- 기본 `staleTime`이 0이라, 컴포넌트가 마운트되거나 창에 포커스가 돌아올 때마다 다시 요청한다. 자주 안 바뀌는 데이터는 `staleTime`을 늘려 요청을 줄인다
- `gcTime`(v4의 `cacheTime`)이 지나면 캐시가 지워진다. 이름이 비슷하지만 `staleTime`과 전혀 다른 개념이다

```tsx
useQuery({
  queryKey: ['push-config'],
  queryFn: fetchPushConfig,
  staleTime: 5 * 60_000,       // 5분간은 신선하다고 보고 다시 요청하지 않는다
})
```

## 쿼리 키 설계

쿼리 키는 **배열**이고, 데이터가 달라지는 모든 변수가 키에 들어가야 한다. 이 규칙을 어기면 가장 흔한 버그가 생긴다.

```tsx
// 나쁜 예: page 가 바뀌어도 같은 캐시를 쓴다
useQuery({ queryKey: ['members'], queryFn: () => fetchMembers(role, page) })

// 좋은 예: queryFn 이 쓰는 값은 모두 키에 포함한다
useQuery({ queryKey: ['members', role, page], queryFn: () => fetchMembers(role, page) })
```

> **규칙: `queryFn` 안에서 쓰는 변수는 모두 `queryKey`에 넣는다.**

키가 바뀌면 새 데이터로 간주해 새로 요청하고, 키가 같으면 캐시를 쓴다. 키 비교는 깊은 비교라 객체 안의 값 순서가 달라도 같은 키로 본다.

### 키 팩토리

키를 문자열 배열로 여기저기 직접 쓰면 오타가 나고, 무효화할 때 어떤 키를 써야 하는지 찾기 어렵다. **한 파일에 키 팩토리를 모아 두는 것**이 좋다.

```ts
// queryKeys.ts
export const queryKeys = {
  tasks: ['tasks'] as const,
  attempt: (attemptId: string) => ['attempt', attemptId] as const,
  report: (attemptId: string) => ['report', attemptId] as const,
  adminMembers: (role: string, q: string, page: number) => ['admin-members', role, q, page] as const,
  genJobs: ['gen-jobs', 'active'] as const,
}
```

```tsx
useQuery({ queryKey: queryKeys.attempt(id), queryFn: () => api.getAttempt(id) })
```

`as const`는 배열을 `readonly ['attempt', string]`처럼 정확한 튜플 타입으로 만들어 준다. 이렇게 하면 오타가 컴파일 오류가 되고, 키를 바꿀 때 한 곳만 고치면 된다.

키를 **계층적으로** 구성하면 무효화가 쉬워진다. 앞부분이 같은 키는 접두사로 한꺼번에 다룰 수 있다.

```text
['members']                       ← 회원 전체
['members', 'admin']              ← 관리자 회원
['members', 'admin', 'kim', 2]    ← 이름 검색 + 2페이지
```

## useMutation: 변경

서버 데이터를 바꾸는 작업은 `useMutation`으로 한다. 성공하면 관련 조회 캐시를 **무효화**해서 최신 상태로 다시 가져온다.

```tsx
import { useMutation, useQueryClient } from '@tanstack/react-query'

function StarButton({ taskId }: { taskId: string }) {
  const qc = useQueryClient()

  const mutation = useMutation({
    mutationFn: (stars: number) => api.rate(taskId, stars),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.taskStars(taskId) })   // 해당 키를 낡았다고 표시하고 다시 요청
    },
  })

  return <button disabled={mutation.isPending} onClick={() => mutation.mutate(5)}>별점 5</button>
}
```

`invalidateQueries`는 지금 화면에 쓰이고 있는(활성) 쿼리는 즉시 다시 가져오고, 쓰이지 않는 쿼리는 낡음 표시만 해 둔다. 접두사 매칭이라 `['members']`를 무효화하면 `['members', ...]`로 시작하는 모든 쿼리가 대상이다. 정확히 일치하는 키만 대상으로 하려면 `exact: true`를 준다.

## 자주 쓰는 옵션

| 옵션 | 용도 |
| --- | --- |
| `enabled: false` | 조건이 갖춰질 때까지 요청하지 않는다. 예: `enabled: !!userId` |
| `refetchInterval: 3000` | 3초마다 폴링한다. 함수로 주면 "작업이 진행 중일 때만" 조건부 폴링이 가능하다 |
| `placeholderData: keepPreviousData` | 페이지를 넘길 때 이전 페이지 데이터를 유지해 깜빡임을 줄인다 |
| `retry` | 실패 시 재시도 횟수. 기본 3회. 4xx처럼 재시도해도 소용없는 오류는 막는다 |
| `select` | 받은 데이터를 변환한다. 컴포넌트가 필요한 부분만 구독해 리렌더링을 줄인다 |

작업이 끝날 때까지 상태를 주기적으로 확인하는 화면은 `refetchInterval`로 간단히 만든다.

```tsx
useQuery({
  queryKey: queryKeys.genJobDetail(jobId),
  queryFn: () => api.getJob(jobId),
  refetchInterval: (query) => (query.state.data?.status === 'RUNNING' ? 3000 : false),
})
```

## 쿼리 옵션 재사용

같은 쿼리를 여러 곳에서 쓰거나 `prefetch`, 테스트에서도 쓰려면 옵션을 함수로 빼 둔다.

```ts
export const pushConfigQuery = () => ({
  queryKey: queryKeys.pushConfig,
  queryFn: pushApi.config,
  staleTime: 5 * 60_000,
})

const { data } = useQuery(pushConfigQuery())
await queryClient.prefetchQuery(pushConfigQuery())
```

## 자주 하는 실수

- **키에 변수를 빼먹는다.** 다른 조건인데 같은 캐시가 나와서 화면이 안 바뀐다
- **`queryFn`이 오류를 던지지 않는다.** 실패한 응답을 데이터로 캐시한다
- **변경 후 무효화를 잊는다.** 화면이 서버와 달라진다
- **서버 데이터를 `useState`에 복사한다.** 서버가 갱신돼도 복사본은 낡은 채 남는다. 쿼리 결과를 그대로 쓰거나 `select`로 변환한다
- **`staleTime` 0을 의식하지 못한다.** 포커스가 돌아올 때마다 요청이 나가서 서버 부하가 생긴다

## 정리

- TanStack Query는 서버 상태(캐싱, 중복 제거, 갱신, 재시도)를 관리한다. 클라이언트 상태는 다른 도구가 맡는다
- `staleTime`은 신선한 기간, `gcTime`은 캐시 보관 기간이고, 낡은 캐시는 먼저 보여 주며 뒤에서 갱신한다
- `queryFn`이 쓰는 모든 변수를 `queryKey`에 넣고, 키 팩토리와 계층 구조로 관리한다
- 변경은 `useMutation`으로 하고 `invalidateQueries`로 관련 캐시를 최신화한다
- `enabled`, `refetchInterval`, `select` 같은 옵션으로 조건부 요청과 폴링을 다룬다
