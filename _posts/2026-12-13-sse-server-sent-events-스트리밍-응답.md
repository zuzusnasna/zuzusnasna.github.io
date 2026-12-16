---
layout: post
title: "SSE(Server-Sent Events)로 스트리밍 응답 구현하기: Spring SseEmitter와 fetch 파서"
date: 2026-12-13 00:00:00 +0900
categories: [Spring]
section: spring-web
tags: [SSE, SseEmitter, 스트리밍, fetch, ReadableStream]
---

ChatGPT처럼 답변이 글자 단위로 흘러나오는 화면은 서버가 응답을 한 번에 보내지 않고 조금씩 보내는 방식으로 만든다. 이때 가장 간단하고 널리 쓰이는 표준이 SSE(Server-Sent Events)다. WebSocket보다 가볍고, 일반 HTTP 위에서 동작한다. 이 글에서는 SSE의 형식, Spring의 `SseEmitter` 사용법, 브라우저에서 POST 요청의 스트림을 직접 파싱하는 방법, 프록시와 오류 처리의 주의점을 정리했다.

## 실시간 통신 방식 비교

서버가 클라이언트에게 데이터를 계속 밀어 주는 방법은 여러 가지다.

| 방식 | 방향 | 특징 |
| --- | --- | --- |
| 폴링(Polling) | 클라이언트 → 서버 반복 요청 | 구현이 쉽지만 낭비가 많고 지연이 있다 |
| 롱 폴링 | 요청을 열어 두고 데이터가 있을 때 응답 | 이벤트마다 연결을 다시 맺는다 |
| **SSE** | 서버 → 클라이언트 단방향 | HTTP 응답 하나를 닫지 않고 계속 쓴다. 자동 재연결 규약이 있다 |
| WebSocket | 양방향 | 별도 프로토콜(업그레이드). 채팅, 게임처럼 양방향이 필요할 때 |

서버가 일방적으로 보내기만 하면 되는 경우(AI 답변 스트리밍, 진행률, 알림)에는 SSE가 가장 단순하다. 일반 HTTP이므로 로드 밸런서, 인증 헤더, 로그 같은 기존 인프라를 그대로 쓸 수 있다.

## SSE 형식

SSE 응답은 `Content-Type: text/event-stream`이고, 본문은 UTF-8 텍스트 줄들이다. **빈 줄 하나가 이벤트의 끝**이다.

```text
event: delta
data: {"t":"안녕"}

event: delta
data: {"t":"하세요"}

event: done
data: [{"role":"assistant","text":"안녕하세요"}]

```

필드는 네 가지다.

- `event`: 이벤트 이름 (생략하면 `message`)
- `data`: 데이터. 여러 줄이면 `data:` 줄을 여러 번 쓰고, 받는 쪽이 줄바꿈으로 이어 붙인다
- `id`: 이벤트 ID. 연결이 끊겼다가 다시 붙을 때 브라우저가 `Last-Event-ID` 헤더로 알려 준다
- `retry`: 재연결 대기 시간(ms)

`:`로 시작하는 줄은 주석이라, 연결 유지를 위한 주기적인 "ping"으로 쓰기도 한다.

## Spring의 SseEmitter

Spring MVC는 `SseEmitter`로 SSE를 지원한다. 컨트롤러가 `SseEmitter`를 **바로 반환**하고, 실제 전송은 다른 스레드에서 한다.

```java
@PostMapping(value = "/chat/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
public SseEmitter stream(@RequestBody ChatRequest req) {
    SseEmitter emitter = new SseEmitter(6 * 60 * 1000L);     // 최대 6분

    executor.submit(() -> {
        try {
            chatService.ask(req.message(), delta -> {
                try {
                    emitter.send(SseEmitter.event().name("delta").data(Map.of("t", delta)));
                } catch (IOException e) {
                    throw new UncheckedIOException(e);        // 클라이언트가 떠났다 → 받기를 멈춘다
                }
            });
            emitter.send(SseEmitter.event().name("done").data(result));
            emitter.complete();
        } catch (Exception e) {
            try {
                emitter.send(SseEmitter.event().name("error").data(errorPayload(e)));
                emitter.complete();
            } catch (Exception ignored) {
                emitter.completeWithError(e);
            }
        }
    });
    return emitter;
}
```

이 코드에서 짚을 점들이 있다.

**1. 요청 스레드를 붙잡지 않는다.** 컨트롤러가 `SseEmitter`를 반환하면 서블릿 컨테이너는 응답을 비동기 모드로 두고 요청 스레드를 풀에 돌려준다. 실제 일은 별도의 실행기(`ExecutorService`)에서 한다. 컨트롤러 메서드 안에서 `emitter.send()`를 반복하며 오래 블로킹하면 요청 스레드가 고갈된다.

**2. 타임아웃을 정한다.** `SseEmitter`의 생성자 인자가 타임아웃이다. 기본값은 서버 설정에 따르며(Tomcat은 보통 30초), 길게 걸리는 응답은 직접 늘린다. 타임아웃이 지나면 연결이 끊긴다.

**3. 클라이언트가 떠나면 `IOException`이 난다.** 사용자가 화면을 닫았는데 서버가 계속 LLM 응답을 받고 있으면 낭비다. `send()`에서 예외가 나면 상위로 전파해서 원본 스트림도 중단한다. `onCompletion`, `onTimeout`, `onError` 콜백으로 자원을 정리할 수도 있다.

**4. 오류도 이벤트로 보낸다.** 응답이 이미 시작(200 OK, 헤더 전송)되었으면 HTTP 상태 코드를 바꿀 수 없다. 스트림 도중의 오류는 `error` 이벤트로 알리고, 클라이언트가 그 이벤트를 보고 처리한다. 반대로 **스트림을 열기 전에** 알 수 있는 오류(인증 실패, 요청 횟수 초과 429)는 일반 HTTP 오류로 돌려주는 편이 낫다. 그래서 횟수 제한 확인 같은 검사는 `SseEmitter`를 만들기 전에 한다.

**5. 실패한 요청은 되돌린다.** 답을 받지 못했는데 사용량(분당 횟수, 크레딧)이 차감되면 사용자가 손해다. 스트림이 실패한 경우 차감을 취소하는 보상 처리를 둔다.

## 브라우저에서 받기: EventSource의 한계

브라우저에는 `EventSource`가 있다.

```js
const es = new EventSource('/api/notifications/stream')
es.addEventListener('delta', (e) => console.log(JSON.parse(e.data)))
es.onerror = () => { /* 자동 재연결 */ }
```

단순하고 자동 재연결도 해 주지만 제약이 크다.

- **GET만 가능하다.** 질문 내용을 본문에 실어 보내는 POST는 못 쓴다
- **요청 헤더를 못 붙인다.** `Authorization: Bearer ...`를 넣을 수 없다 (쿠키 인증이면 가능)
- 오류 응답의 본문과 상태 코드를 읽기 어렵다

그래서 AI 채팅처럼 POST와 인증 헤더가 필요한 곳에서는 `fetch`로 요청하고 응답 본문 스트림을 직접 읽어 파싱한다.

## fetch로 SSE 파싱하기

`response.body`는 `ReadableStream`이다. `getReader()`로 조각(chunk)을 하나씩 읽는다.

```ts
export async function chatStream(
  message: string,
  onDelta: (t: string) => void,
): Promise<Turn[]> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message }),
  })

  if (!res.ok || !res.body) {
    throw await toApiError(res)            // 스트림 시작 전 오류는 일반 HTTP 오류
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''

  for (;;) {
    const { value, done } = await reader.read()
    if (done) break

    // stream: true → 글자 하나가 두 조각에 걸쳐 잘려도 안전하게 이어 붙인다
    buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n')

    let cut: number
    while ((cut = buf.indexOf('\n\n')) >= 0) {    // 빈 줄 = 이벤트 끝
      const block = buf.slice(0, cut)
      buf = buf.slice(cut + 2)

      let event = 'message'
      const data: string[] = []
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
      if (!data.length) continue

      const payload = JSON.parse(data.join('\n'))
      if (event === 'delta') onDelta(payload.t)
      else if (event === 'done') return payload
      else if (event === 'error') throw new Error(payload.message)
    }
  }
  throw new Error('응답을 끝까지 받지 못했습니다.')   // done 없이 연결이 끝난 경우
}
```

파서에서 지켜야 할 점은 다음과 같다.

- **네트워크 조각 경계와 이벤트 경계는 다르다.** 한 번 읽은 `value`에 이벤트가 절반만 들어 있을 수 있고, 여러 개가 한꺼번에 들어 있을 수도 있다. 그래서 버퍼에 쌓고 `\n\n`이 보일 때마다 잘라 낸다
- **`TextDecoder`에 `{ stream: true }`를 준다.** 한글은 UTF-8에서 3바이트라 조각 경계에서 잘릴 수 있다
- **줄바꿈 `\r\n`을 `\n`으로 통일한다.** 서버나 프록시에 따라 달라질 수 있다
- **`done` 이벤트 없이 끝나면 실패로 본다.** 연결이 중간에 끊긴 경우를 정상 종료와 구분한다
- **취소를 지원한다.** `AbortController`로 `fetch`를 중단하면 서버도 `IOException`으로 알아챈다

React에서는 `onDelta`로 상태를 갱신해 글자가 늘어나는 화면을 만든다. 델타마다 렌더링하면 부담이 되므로 `requestAnimationFrame`이나 배치로 묶는 방법도 쓴다.

## 프록시가 응답을 모아 버리는 문제

SSE에서 가장 자주 만나는 운영 문제다. nginx 같은 리버스 프록시는 기본적으로 업스트림 응답을 **버퍼에 모았다가** 보낸다. 그러면 글자가 하나씩 흘러나오지 않고 응답이 끝난 뒤 한꺼번에 도착한다.

```nginx
location /api/ {
    proxy_pass http://backend;
    proxy_buffering off;                 # 버퍼링 끄기
    proxy_read_timeout 360s;             # 스트림이 오래 열려 있어도 끊지 않기
    proxy_http_version 1.1;
}
```

응답 헤더에 `X-Accel-Buffering: no`를 실어 보내면 nginx가 그 응답만 버퍼링하지 않는다. 또 압축(gzip)이 켜져 있으면 압축 단위가 찰 때까지 보내지 않을 수 있어서, 스트림 응답은 압축에서 제외한다. 앞에 프록시가 여러 단이면 **모든 단**에서 타임아웃과 버퍼링을 확인한다.

## 자주 하는 실수

- **컨트롤러 스레드에서 직접 오래 보낸다.** 요청 스레드가 고갈된다
- **스트림 도중의 오류를 HTTP 상태로 전하려 한다.** 이미 200이 나갔으므로 이벤트로 알려야 한다
- **EventSource로 POST와 인증 헤더를 쓰려 한다.** 안 되므로 fetch 스트림을 쓴다
- **프록시 버퍼링과 타임아웃을 놓친다.** 로컬에서는 되는데 배포하면 한꺼번에 도착한다
- **하트비트 없이 오래 둔다.** 중간 장비가 유휴 연결을 끊을 수 있어, 데이터가 없는 동안에는 주기적으로 주석 줄(`: ping`)을 보내기도 한다

## 정리

- SSE는 HTTP 응답을 닫지 않고 `event`, `data` 줄과 빈 줄로 이벤트를 흘려보내는 서버 → 클라이언트 단방향 표준이다
- Spring은 `SseEmitter`를 반환하고 다른 스레드에서 `send()`한다. 시작 전 오류는 HTTP 오류로, 시작 후 오류는 `error` 이벤트로 알린다
- POST와 인증 헤더가 필요하면 `EventSource` 대신 `fetch`의 `ReadableStream`을 읽어 직접 파싱한다. 조각 경계 처리와 `done` 확인이 핵심이다
- 프록시의 버퍼링, 압축, 읽기 타임아웃을 꼭 점검한다
