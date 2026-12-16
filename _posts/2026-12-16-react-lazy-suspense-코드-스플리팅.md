---
layout: post
title: "React.lazy와 Suspense로 코드 스플리팅: 첫 화면 번들 줄이기"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: frontend-react
tags: [React, lazy, Suspense, 코드 스플리팅, Vite, 번들]
---

SPA는 처음 접속할 때 자바스크립트 번들을 통째로 내려받아 실행한다. 화면이 늘수록 번들이 커지고, 사용자는 지금 보지도 않는 화면의 코드까지 기다리게 된다. 코드 스플리팅은 번들을 여러 조각으로 나눠서 **필요한 시점에 필요한 조각만** 받게 하는 기법이다. 이 글에서는 동적 `import()`의 원리, `React.lazy`와 `Suspense`의 사용법, 나눌 대상을 고르는 기준, 청크 로딩 실패 처리를 정리했다.

## 번들이 크면 왜 문제인가

사용자가 첫 화면을 보기까지의 시간은 다음 단계의 합이다.

```text
HTML 다운로드 → JS 번들 다운로드 → 파싱·컴파일 → 실행 → 첫 화면
```

번들이 2MB라면 느린 모바일 네트워크에서 다운로드에만 몇 초가 걸리고, 파싱과 실행도 CPU가 약한 기기에서 느리다. 코드 에디터, 차트, PDF 뷰어, 3D 같은 무거운 라이브러리가 첫 화면과 상관없는 곳에 쓰이는데도 첫 번들에 들어 있다면 낭비다.

## 동적 import

정적 `import`는 빌드 시점에 항상 번들에 포함된다.

```js
import { Editor } from './Editor'        // 항상 첫 번들에 포함
```

동적 `import()`는 **함수처럼 호출하는 시점에** 모듈을 불러오고 Promise를 반환한다. 번들러(Vite의 Rollup, webpack)는 동적 import 지점을 경계로 코드를 별도 파일(청크)로 분리한다.

```js
button.onclick = async () => {
  const { Editor } = await import('./Editor')   // 클릭할 때 비로소 내려받는다
  new Editor().open()
}
```

## React.lazy와 Suspense

React에서는 컴포넌트 단위로 이 기능을 쓸 수 있도록 `React.lazy`가 있다.

```tsx
import { lazy, Suspense } from 'react'

const RealExam = lazy(() => import('./pages/RealExam'))

function App() {
  return (
    <Suspense fallback={<div className="loading">불러오는 중…</div>}>
      <RealExam />
    </Suspense>
  )
}
```

동작 순서는 이렇다.

1. `lazy()`는 컴포넌트를 처음 렌더링할 때 `import()`를 호출한다
2. 청크가 도착하기 전에는 컴포넌트가 "아직 준비 안 됨"을 알리고, 가장 가까운 `Suspense`가 `fallback`을 보여 준다
3. 청크가 도착하면 실제 컴포넌트로 교체된다
4. 한 번 불러온 청크는 캐시되어 다시 요청하지 않는다

`Suspense`는 `lazy` 컴포넌트가 **그 아래 어디에 있어도** 감싸 준다. 그래서 라우트 전체를 하나의 `Suspense`로 감싸는 구성이 흔하다.

## 기본 내보내기 제약

`React.lazy`는 `import()`가 **기본 내보내기(default export)** 를 가진 모듈을 반환하길 기대한다. 이름 있는 내보내기(named export)를 쓰는 컴포넌트는 `then`으로 모양을 맞춘다.

```tsx
// RealExam.tsx 에 export default RealExam 과 export function NewExam 이 있을 때
const RealExam = lazy(() => import('./pages/RealExam'))
const NewExam  = lazy(() => import('./pages/RealExam').then((m) => ({ default: m.NewExam })))
```

두 `lazy`가 같은 모듈을 가리켜도 번들러는 청크를 한 번만 만든다.

## 무엇을 나눌까

모든 컴포넌트를 쪼개면 오히려 요청이 너무 많아져서 느려진다. 기준은 **"첫 화면에 필요 없고, 크고, 사용 확률이 낮은 것"** 이다.

| 나누기 좋은 대상 | 이유 |
| --- | --- |
| 라우트(페이지) 단위 | 사용자가 그 주소로 가야만 필요하다. 가장 효과가 크고 안전한 분할 지점이다 |
| 무거운 라이브러리를 쓰는 화면 | 코드 에디터, 차트, PDF 뷰어, 3D, 지도 |
| 관리자 화면, 설정 화면 | 소수의 사용자만 쓴다 |
| 모달, 탭 안의 큰 패널 | 열어야 필요하다 |
| 용량이 큰 분석 모델이나 로더 | 사용 시점이 한정적이다 |

반대로 첫 화면의 핵심 UI나 작은 컴포넌트는 나누지 않는다. 작은 파일을 나누면 네트워크 왕복 비용이 이득보다 크다.

## 효과를 측정한다

감으로 나누지 말고 번들 크기를 본다. Vite는 빌드 결과에 청크별 크기를 출력한다.

```text
dist/assets/index-AbC123.js        956.20 kB │ gzip: 280 kB
dist/assets/RealExam-DeF456.js     820.11 kB │ gzip: 240 kB
dist/assets/Home-GhI789.js          38.40 kB
```

실제 프로젝트에서 응시 화면(코드 에디터를 포함)을 `lazy`로 분리하자 첫 화면 JS가 약 1,993kB에서 956kB로 줄어든 사례가 있다. 번들이 어디서 커지는지 보려면 `rollup-plugin-visualizer` 같은 도구로 트리맵을 확인한다. 크롬 개발자 도구의 Network 탭과 Lighthouse로 실제 전송량과 로딩 시간을 재는 것도 필수다.

## 로딩 UI와 깜빡임

`fallback`에는 보통 로딩 표시를 넣지만, 몇 가지 주의가 있다.

- **레이아웃을 흔들지 않는다.** 높이가 없는 스피너만 두면 청크가 도착할 때 화면이 튄다. 최소 높이를 가진 빈 배경이나 뼈대(skeleton)를 쓴다
- **빠른 네트워크에서의 깜빡임**: 로딩 표시가 아주 짧게 나타났다 사라지면 거슬린다. 배경색만 맞춘 조용한 fallback이 더 나을 때가 있다
- **중첩 `Suspense`**: 큰 화면 안의 작은 영역마다 `Suspense`를 두면 화면 전체 대신 그 영역만 로딩 상태가 된다

사용자가 곧 이동할 화면은 **미리 불러올** 수도 있다. `import()`는 호출만 해도 청크를 받아 두므로 마우스가 링크 위에 올라왔을 때 호출하면 이동 시 즉시 보인다.

```tsx
const loadHome = () => import('./pages/Home')
const Home = lazy(loadHome)

<Link to="/" onMouseEnter={loadHome}>홈</Link>
```

## 청크 로딩 실패 처리

청크는 서버의 파일이므로 네트워크가 끊기거나, **배포 후 옛 청크 파일이 사라지면** 불러오기에 실패한다. 사용자가 탭을 열어 둔 채 새 버전이 배포되면, 옛 번들이 가리키는 해시 이름의 파일(`RealExam-DeF456.js`)이 서버에 없어서 화면이 깨진다.

`lazy`가 던진 오류는 **에러 경계(Error Boundary)** 로 잡는다.

```tsx
class ChunkErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }

  render() {
    if (this.state.failed) {
      return <button onClick={() => location.reload()}>새 버전이 있습니다. 새로고침</button>
    }
    return this.props.children
  }
}

<ChunkErrorBoundary>
  <Suspense fallback={<Loading />}>
    <RealExam />
  </Suspense>
</ChunkErrorBoundary>
```

실패하면 새로고침으로 새 `index.html`과 새 해시 파일을 받게 안내하는 것이 가장 간단한 복구다.

## 자주 하는 실수

- **`Suspense` 없이 `lazy`를 쓴다.** 렌더링 중에 오류가 난다
- **`lazy()`를 컴포넌트 함수 안에서 선언한다.** 렌더링마다 새 컴포넌트 타입이 만들어져 상태가 초기화되고 계속 다시 불러온다. 모듈 최상단에 선언한다
- **너무 잘게 나눈다.** 요청이 많아져 오히려 느려진다
- **같은 라이브러리가 여러 청크에 중복된다.** 번들러가 공통 청크로 묶어 주지만, 트리맵으로 확인한다
- **로딩 실패를 처리하지 않는다.** 배포 직후 일부 사용자가 빈 화면을 본다

## 정리

- 코드 스플리팅은 번들을 나눠 필요할 때만 받게 해서 첫 화면 로딩을 줄인다
- 동적 `import()`가 분할 지점이고, React에서는 `lazy(() => import(...))`와 `Suspense`로 컴포넌트 단위로 쓴다
- 라우트 단위, 무거운 라이브러리 화면, 관리자 화면처럼 첫 화면에 필요 없는 큰 덩어리를 나눈다
- 빌드 출력과 번들 시각화로 효과를 측정하고, fallback은 레이아웃이 튀지 않게 만든다
- 배포 후 청크가 사라지는 경우를 에러 경계로 처리하고 새로고침을 안내한다
