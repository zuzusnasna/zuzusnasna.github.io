---
layout: post
title: "Web Worker로 무거운 연산을 메인 스레드에서 분리하기"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: frontend-html
tags: [JavaScript, Web Worker, postMessage, Transferable, Vite]
---

브라우저의 자바스크립트는 기본적으로 **스레드 하나**에서 돈다. 화면 그리기, 클릭 처리, 스크립트 실행이 모두 같은 메인 스레드를 쓰기 때문에, 오래 걸리는 계산 하나가 화면 전체를 멈추게 만든다. Web Worker는 별도 스레드에서 자바스크립트를 실행해 이 문제를 푼다. 이 글에서는 Worker의 동작 방식, 메시지 주고받기, 복사 없이 넘기는 Transferable, 초기화와 오류 처리 패턴, Vite에서의 사용법을 정리했다.

## 메인 스레드가 막히면 생기는 일

화면은 보통 초당 60번(약 16ms마다) 그려진다. 메인 스레드에서 100ms짜리 계산을 하면 그동안 화면이 얼어붙고 버튼이 반응하지 않는다. 카메라 영상 분석, 큰 JSON 파싱, 암호화, 이미지 처리, 마크다운 대량 변환 같은 작업이 대표적이다.

```text
메인 스레드:  [렌더][클릭][ ===== 무거운 계산 100ms ===== ][렌더][클릭]
                                  ↑ 이 구간 동안 화면 정지

메인 스레드:  [렌더][클릭][렌더][클릭][렌더]...      (계속 부드럽다)
Worker:                [ ===== 무거운 계산 ===== ] → 결과 전달
```

## Worker의 기본 사용법

Worker는 별도 파일의 스크립트를 새 스레드에서 실행한다.

```js
// main.js
const worker = new Worker('worker.js')

worker.postMessage({ numbers: [1, 2, 3, 4] })         // 보내기
worker.onmessage = (e) => console.log('결과', e.data) // 받기
worker.onerror = (e) => console.error('Worker 오류', e.message)
```

```js
// worker.js
self.onmessage = (e) => {
  const sum = e.data.numbers.reduce((a, b) => a + b, 0)
  self.postMessage({ sum })
}
```

중요한 특징이 몇 가지 있다.

- **메모리를 공유하지 않는다.** 메인과 Worker는 서로의 변수에 접근할 수 없고 메시지로만 통신한다
- **DOM에 접근할 수 없다.** `document`, `window`가 없다. 대신 `self`를 쓰고 `fetch`, `setTimeout`, `indexedDB` 등은 쓸 수 있다
- 메시지는 **구조화된 복제(structured clone)** 로 전달된다. 객체를 깊은 복사해서 보내므로 함수, DOM 노드는 보낼 수 없다
- 작업이 끝나면 `worker.terminate()`로 직접 종료해야 한다. 안 하면 스레드와 메모리가 남는다

## 복사 비용과 Transferable

메시지를 복사해서 보내면 큰 데이터(이미지 프레임, 큰 배열)에서는 복사 자체가 병목이다. **Transferable 객체**는 복사하지 않고 **소유권을 넘긴다.** 보낸 쪽은 더 이상 그 객체를 쓸 수 없다.

```js
const buffer = new ArrayBuffer(10_000_000)
worker.postMessage({ buffer }, [buffer])     // 두 번째 인자: 소유권을 넘길 목록
console.log(buffer.byteLength)               // 0 — 이제 메인에서는 못 쓴다
```

Transferable로 쓸 수 있는 대표 타입은 `ArrayBuffer`, `MessagePort`, `ImageBitmap`, `OffscreenCanvas`다. 카메라 영상 분석이라면 `<video>`에서 `createImageBitmap(video)`로 프레임을 비트맵으로 만든 뒤 소유권을 넘기는 방식이 복사 없이 빠르다.

```js
const bitmap = await createImageBitmap(videoElement)
worker.postMessage({ type: 'analyze', id, bitmap }, [bitmap])
```

Worker 안에서는 결과로 **작은 요약값**만 돌려준다. 큰 이미지를 다시 되돌려 받지 않는다.

## 요청과 응답 짝 맞추기

`postMessage`는 보내고 잊는 방식이라, 여러 요청이 동시에 오가면 어느 응답이 어느 요청의 것인지 알아야 한다. 요청마다 번호(`id`)를 붙이고 `Map`에 약속(Promise)을 보관해 두었다가 응답이 오면 꺼낸다.

```ts
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

class WorkerClient {
  private seq = 0
  private pending = new Map<number, Pending>()

  constructor(private worker: Worker) {
    worker.onmessage = (e) => {
      const { id, ok, value, error } = e.data
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      ok ? p.resolve(value) : p.reject(new Error(error))
    }
  }

  call<T>(payload: object, transfer: Transferable[] = []): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.worker.postMessage({ id, ...payload }, transfer)
    })
  }
}
```

## 초기화 핸드셰이크와 타임아웃

모델을 불러오는 Worker처럼 **준비 시간이 긴 경우**에는 시작 직후 바로 작업을 보내면 안 된다. Worker가 준비되면 `ready` 메시지를 보내게 하고, 메인은 그것을 받은 뒤에 사용한다.

```ts
static create(makeWorker: () => Worker, initTimeoutMs = 30_000): Promise<WorkerBackend> {
  return new Promise((resolve, reject) => {
    const worker = makeWorker()
    const fail = (e: Error) => { clearTimeout(timer); worker.terminate(); reject(e) }
    const timer = setTimeout(() => fail(new Error('Worker 초기화 시간 초과')), initTimeoutMs)

    worker.onerror = (e) => fail(new Error(`Worker 오류: ${e.message || '로딩 실패'}`))
    worker.onmessage = (ev) => {
      if (ev.data.t === 'ready') { clearTimeout(timer); resolve(new WorkerBackend(worker)) }
      else if (ev.data.t === 'error') fail(new Error(ev.data.message))
    }
    worker.postMessage({ t: 'init' })
  })
}
```

**실행 중 타임아웃**도 중요하다. Worker가 무한 루프나 예외로 멈추면 `postMessage`에 영원히 응답이 없다. 요청마다 제한 시간을 두고, 넘으면 Worker를 멈춘 것으로 보고 `terminate()` 후 오류로 처리해야 한다. 이게 없으면 화면에는 "분석 중"으로 보이는데 실제로는 조용히 죽어 있는 상태가 된다.

**요청 순서도 지킨다.** 비트맵 생성이나 재설정 같은 요청이 뒤섞이면 오래된 요청이 최신 요청을 덮어쓸 수 있다. 약속 체인(`chain = chain.then(...)`)으로 요청을 한 줄로 세우면 순서가 보장된다.

## Vite에서 Worker 쓰기

번들러가 Worker 파일을 별도 묶음으로 처리해야 하므로 URL 생성 문법을 쓴다.

```ts
const worker = new Worker(new URL('./visionWorker.ts', import.meta.url), { type: 'module' })
```

- `new URL(..., import.meta.url)` 패턴을 Vite가 인식해서 Worker 파일을 따로 번들링한다
- `{ type: 'module' }`이면 Worker 안에서도 `import`를 쓸 수 있다
- 타입스크립트 Worker 파일을 그대로 쓸 수 있다

테스트하기 쉽게 하려면 Worker 생성을 함수로 주입한다. 테스트에서는 같은 모양의 **가짜 Worker**를 끼워 넣어 메시지 흐름과 타임아웃을 Node에서 검증할 수 있다.

```ts
export type WorkerLike = {
  postMessage(msg: unknown, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((e: MessageEvent) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
}
```

## 언제 Worker를 쓰고 언제 쓰지 않나

| 상황 | 판단 |
| --- | --- |
| 수십 ms 이상 걸리는 CPU 연산 | Worker가 맞다 |
| 네트워크 요청 | 필요 없다. `fetch`는 이미 비동기다 |
| 아주 짧고 가벼운 계산 | 스레드 생성과 메시지 비용이 더 크다 |
| DOM을 조작해야 하는 작업 | 불가능하다. 결과만 받아 메인에서 반영한다 |

Worker 하나를 만드는 데도 비용이 들고, 메시지 직렬화 비용이 있다. 자주 쓰면 한 번 만들어서 **재사용**하고, 여러 작업을 병렬로 돌릴 때는 Worker 풀을 둔다. 공유 메모리(`SharedArrayBuffer`)는 보안 헤더(COOP/COEP)가 필요하고 동기화를 직접 다뤄야 해서 대부분은 메시지 방식으로 충분하다.

## 자주 하는 실수

- **Worker를 요청마다 새로 만든다.** 생성 비용이 크다. 재사용한다
- **`terminate()`를 잊는다.** 화면을 벗어나도 스레드와 모델 메모리가 남는다. 컴포넌트가 사라질 때 정리한다
- **Transferable로 넘긴 객체를 다시 쓰려 한다.** 소유권이 넘어가서 비어 있다
- **응답이 없는 경우를 고려하지 않는다.** 타임아웃과 `onerror` 처리가 없으면 조용히 멈춘다
- **큰 객체를 매번 복사해서 보낸다.** Transferable로 바꾼다

## 정리

- 자바스크립트는 메인 스레드 하나에서 화면과 로직을 함께 처리하므로 오래 걸리는 연산은 화면을 멈춘다
- Web Worker는 별도 스레드에서 실행되고, DOM에 접근할 수 없으며 메시지(`postMessage`)로만 통신한다
- 큰 데이터는 Transferable로 소유권을 넘겨 복사를 피하고, 결과는 작은 요약값으로 돌려받는다
- 요청에 id를 붙여 짝을 맞추고, 초기화 핸드셰이크, 실행 타임아웃, 종료 처리를 갖춘다
- Vite에서는 `new Worker(new URL(..., import.meta.url), { type: 'module' })`로 쓴다
