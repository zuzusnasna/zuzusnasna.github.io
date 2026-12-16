---
layout: post
title: "Playwright E2E 테스트 기초: 로케이터, 자동 대기, API 모킹, 설정"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: "custom-frontend--테스트"
section_parent: "frontend"
section_parent_label: "Frontend"
section_label: "테스트"
tags: [Playwright, E2E, 테스트, TypeScript, 모킹]
---

단위 테스트가 모두 통과해도 실제 브라우저에서 버튼을 눌렀을 때 화면이 동작한다는 보장은 없다. 컴포넌트 사이의 연결, 라우팅, 브라우저 동작은 사용자가 하는 것처럼 **실제 브라우저를 띄워서** 확인해야 한다. Playwright는 크롬, 파이어폭스, 사파리 엔진을 코드로 조작하는 E2E(End-to-End) 테스트 도구다. 이 글에서는 E2E의 위치, 첫 테스트 작성, 로케이터 선택 기준, 자동 대기와 assertion, 서버 없이 테스트하는 API 모킹, 설정 파일 구성, 불안정한 테스트를 줄이는 방법을 정리했다.

## 테스트 피라미드 안의 E2E

```text
        /\          E2E: 적게, 핵심 사용자 흐름만 (느리고 깨지기 쉽다)
       /──\
      /통합\         통합: API, DB, 여러 모듈 연결
     /──────\
    /  단위   \       단위: 많이, 빠르게, 함수와 컴포넌트
```

E2E는 가장 현실에 가깝지만 느리고 환경 영향을 많이 받는다. 모든 것을 E2E로 확인하려 하지 말고 **로그인, 결제, 제출처럼 깨지면 곤란한 핵심 흐름**에 쓴다.

## 설치와 첫 테스트

```text
npm init playwright@latest
```

설치하면 `playwright.config.ts`와 예제 테스트가 생긴다. 테스트 파일은 `*.spec.ts`다.

```ts
import { test, expect } from '@playwright/test'

test('로그인하면 대시보드가 보인다', async ({ page }) => {
  await page.goto('/login')

  await page.getByLabel('이메일').fill('user@example.com')
  await page.getByLabel('비밀번호').fill('test-password')
  await page.getByRole('button', { name: '로그인' }).click()

  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByRole('heading', { name: '내 대시보드' })).toBeVisible()
})
```

- `test`: 테스트 하나. 매 테스트마다 **새 브라우저 컨텍스트**(쿠키와 저장소가 비어 있는 깨끗한 환경)가 만들어져 서로 영향을 주지 않는다
- `page`: 탭 하나를 조작하는 객체
- 실행은 `npx playwright test`, 한 파일만은 `npx playwright test e2e/login.spec.ts`다. `--ui`로 화면을 보면서 디버깅할 수 있다

## 로케이터: 요소를 찾는 법

요소를 찾는 방법을 잘 고르는 것이 테스트의 안정성을 가른다. 권장 순서는 **사용자가 인식하는 방식**에 가까운 것부터다.

| 로케이터 | 예 | 비고 |
| --- | --- | --- |
| `getByRole` | `getByRole('button', { name: '제출' })` | 접근성 역할과 이름. 가장 권장 |
| `getByLabel` | `getByLabel('이메일')` | 폼 필드 |
| `getByText` | `getByText('저장되었습니다')` | 화면 텍스트 |
| `getByPlaceholder` | `getByPlaceholder('검색어')` | 입력창 안내 문구 |
| `getByTestId` | `getByTestId('submit-btn')` | `data-testid` 속성. 의미 있는 역할이 없을 때 |
| `locator('css')` | `locator('.card > h3')` | 마지막 수단. 스타일 변경에 약하다 |

CSS 클래스나 DOM 구조에 의존한 선택자는 디자인을 바꿀 때마다 깨진다. `getByRole`로 찾으면 접근성이 좋은 마크업을 강제하는 부수 효과도 있다.

## 자동 대기와 assertion

Playwright의 가장 큰 장점은 **자동 대기(auto-waiting)** 다. `click()`, `fill()` 같은 동작은 요소가 화면에 보이고, 활성화되고, 안정될 때까지 알아서 기다렸다가 실행한다. 그래서 `sleep(2000)` 같은 고정 대기가 필요 없다.

`expect`도 **조건이 참이 될 때까지 재시도**한다(web-first assertion). 기본 5초까지 기다린다.

```ts
await expect(page.getByText('채점 완료')).toBeVisible()             // 나타날 때까지 기다린다
await expect(page.getByRole('listitem')).toHaveCount(3)
await expect(page.getByRole('button', { name: '제출' })).toBeDisabled()
await expect(page).toHaveTitle(/대시보드/)
```

반대로 **값을 먼저 꺼내서 비교**하면 자동 대기가 적용되지 않는다.

```ts
// 나쁜 예: 그 순간의 텍스트만 한 번 확인한다
expect(await page.getByText('완료').isVisible()).toBe(true)

// 좋은 예: 조건이 될 때까지 기다린다
await expect(page.getByText('완료')).toBeVisible()
```

`page.waitForTimeout()`은 디버깅 때만 쓰고 테스트에는 남기지 않는다.

## API 모킹: 서버 없이 화면만 테스트하기

E2E에서 실제 백엔드, DB, 외부 서비스를 모두 띄우면 느리고 데이터 준비가 어렵다. 프런트 화면 동작을 확인하는 것이 목적이라면 `page.route()`로 네트워크 요청을 가로채서 **가짜 응답**을 줄 수 있다.

```ts
test('목록이 비어 있으면 안내 문구를 보여 준다', async ({ page }) => {
  await page.route('**/api/tasks', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  )

  await page.goto('/tasks')
  await expect(page.getByText('등록된 과제가 없습니다')).toBeVisible()
})

test('서버 오류가 나면 오류 화면을 보여 준다', async ({ page }) => {
  await page.route('**/api/tasks', (route) => route.fulfill({ status: 500, body: '{}' }))

  await page.goto('/tasks')
  await expect(page.getByRole('alert')).toContainText('불러오지 못했습니다')
})
```

모킹의 장점은 **실제로는 만들기 어려운 상황**(서버 500, 느린 응답, 빈 목록, 매우 긴 목록)을 쉽게 재현할 수 있다는 것이다. 요청 내용을 검증할 수도 있다.

```ts
await page.route('**/api/credits/purchase', async (route) => {
  expect(route.request().postDataJSON()).toEqual({ amount: 1000 })
  await route.fulfill({ status: 200, body: '{"ok":true}' })
})
```

공통 모킹은 `e2e/mock.ts` 같은 도우미 파일에 모아 두고, 이 가짜 API는 **테스트 안에서만** 적용되게 한다. 다만 모킹이 많아질수록 가짜와 실제 서버의 계약이 어긋날 위험이 커진다. 서버와 연결한 소수의 "진짜 E2E"를 따로 두는 것이 안전하다.

## 설정 파일

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 5179)

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,                                  // 테스트 하나의 제한 시간
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,            // page.goto('/login') 의 기준 주소
    channel: 'chrome',                              // 설치된 크롬을 쓴다 (브라우저를 따로 받지 않는다)
    headless: true,
    trace: 'on-first-retry',                        // 재시도 때 추적 기록을 남긴다
  },
  projects: [
    { name: 'desktop-1440', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'desktop-1280', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,                      // 이미 떠 있으면 재사용
    timeout: 60_000,
  },
})
```

- `webServer`: 테스트 전에 개발 서버를 **자동으로 띄우고** 주소가 응답할 때까지 기다린다
- `projects`: 같은 테스트를 여러 **브라우저, 화면 크기**로 반복 실행한다. 반응형 레이아웃 확인에 쓴다
- `channel: 'chrome'`: Playwright가 받은 Chromium 대신 PC에 설치된 크롬을 쓴다. 다운로드를 줄이고 싶을 때 쓴다
- 개발 서버 대신 **빌드한 결과를 `vite preview`로 띄우면** 모듈 수백 개를 따로 받지 않아 더 빠르다

## 디버깅 도구

- `npx playwright test --ui`: 단계별 실행, 되감기, 로케이터 확인이 되는 UI 모드
- `npx playwright codegen http://localhost:5179`: 브라우저를 직접 조작하면 코드가 만들어진다. 로케이터 후보를 얻을 때 유용하다
- **Trace Viewer**: 실패한 테스트의 DOM 스냅샷, 네트워크, 콘솔을 시간순으로 되돌려 본다 (`npx playwright show-trace trace.zip`)
- 실패 시 스크린샷과 비디오를 저장하는 옵션(`screenshot: 'only-on-failure'`, `video: 'retain-on-failure'`)을 켠다
- 화면 스크린샷 자체를 목적으로 하는 테스트에 태그(`@shot`)를 붙여 `--grep @shot`으로만 돌리는 방식으로 문서용 캡처를 자동화할 수도 있다

## 불안정한(flaky) 테스트 줄이기

같은 코드인데 어떤 때는 통과하고 어떤 때는 실패하는 테스트는 신뢰를 갉아먹는다. 흔한 원인과 대응이다.

| 원인 | 대응 |
| --- | --- |
| 고정 대기(`waitForTimeout`) | 조건 기반 assertion과 자동 대기로 바꾼다 |
| 테스트 간 데이터 공유 | 테스트마다 독립된 데이터를 만든다. 순서에 의존하지 않는다 |
| 불안정한 선택자 | `getByRole`, `getByLabel`, `getByTestId`로 바꾼다 |
| 외부 서비스에 의존 | 네트워크를 모킹하거나 테스트용 서버를 쓴다 |
| 애니메이션 중 클릭 | Playwright는 요소가 안정될 때까지 기다린다. 그래도 문제면 테스트 환경에서 애니메이션을 끈다 |
| 환경 문제(네트워크 변경 등) | `retries`로 덮지 말고 원인을 찾는다. 환경이 문제라면 그 사실을 설정에 주석으로 남긴다 |

`retries`를 크게 두면 테스트가 통과하는 것처럼 보이지만 실제 문제가 가려진다. CI에서만 1~2회 두는 정도가 적당하다.

## CI에서 실행

CI에서는 브라우저 설치와 서버 기동이 필요하다.

```yaml
- run: npm ci
- run: npx playwright install --with-deps chromium
- run: npx playwright test
- uses: actions/upload-artifact@v4
  if: failure()
  with:
    name: playwright-report
    path: playwright-report/
```

실패했을 때 리포트와 트레이스를 아티팩트로 올려 두면 원인 분석이 빨라진다.

## 자주 하는 실수

- **모든 것을 E2E로 테스트한다.** 느리고 깨지기 쉽다. 핵심 흐름만 한다
- **CSS 선택자에 의존한다.** 디자인 변경에 깨진다
- **`await`를 빼먹는다.** 동작이 끝나기 전에 다음 줄이 실행된다
- **테스트가 서로의 상태에 의존한다.** 순서가 바뀌거나 병렬 실행되면 실패한다
- **모킹만으로 모든 것을 검증한다.** 실제 서버와의 계약이 깨져도 모르고 지나간다

## 정리

- E2E는 사용자 관점에서 실제 브라우저로 핵심 흐름을 확인하는 테스트이며, 수를 적게 유지한다
- 로케이터는 `getByRole`, `getByLabel` 등 사용자가 보는 방식으로 고른다
- 동작과 `expect` 모두 자동 대기하므로 고정 대기를 쓰지 않는다
- `page.route`로 API를 모킹하면 빈 목록, 서버 오류 같은 상황을 쉽게 재현할 수 있다
- 설정의 `webServer`, `projects`, `trace`와 Trace Viewer로 실행과 디버깅을 자동화한다
