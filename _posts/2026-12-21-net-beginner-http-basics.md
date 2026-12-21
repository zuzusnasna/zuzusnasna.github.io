---
layout: post
title: "[네트워크 입문 3] HTTP 입문: 요청과 응답의 구조, 메서드, 상태 코드, 헤더"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "입문", "HTTP", "요청", "응답", "상태 코드"]
---

웹 브라우저로 페이지를 열 때, 앱이 서버 API를 호출할 때 쓰는 규칙이 **HTTP(HyperText Transfer Protocol)**다. 백엔드 개발자가 가장 많이 다루는 프로토콜이다.

## 기본 모델: 요청과 응답

HTTP는 **클라이언트가 요청(request)하면 서버가 응답(response)하는** 구조다. 서버가 먼저 말을 걸지 않는다. 식당에서 손님이 주문해야 음식이 나오는 것과 같다.

또 HTTP는 **무상태(stateless)**다. 서버는 이전 요청을 기억하지 않고, 요청 하나하나를 독립적으로 처리한다. 로그인 상태를 유지하려면 쿠키나 토큰 같은 별도 장치를 쓴다.

HTTP 메시지는 사람이 읽을 수 있는 **텍스트**다(HTTP/1.1 기준, 구조는 [HTTP/1.1과 HTTP/2 글]({% post_url 2026-12-21-http1-http2-keep-alive %}) 참고).

## 요청의 구조

```http
GET /users/42?lang=ko HTTP/1.1
Host: api.example.com
Accept: application/json
Authorization: Bearer eyJhbGciOi...

(본문 없음)
```

```http
POST /users HTTP/1.1
Host: api.example.com
Content-Type: application/json
Content-Length: 36

{"name":"kim","email":"kim@test.com"}
```

| 부분 | 설명 |
|---|---|
| **시작 줄** | 메서드 + 경로(+쿼리) + HTTP 버전 |
| **헤더** | `이름: 값` 형태의 부가 정보 |
| **빈 줄** | 헤더의 끝을 알린다 |
| **본문(body)** | 서버에 보낼 데이터. GET에는 보통 없다 |

URL의 구조: `https://api.example.com:443/users/42?lang=ko#top`

- `https`: 프로토콜, `api.example.com`: 호스트, `443`: 포트(HTTPS 기본값은 생략 가능)
- `/users/42`: 경로(path), `?lang=ko`: 쿼리 문자열, `#top`: 프래그먼트(브라우저만 사용, 서버로 전송 안 됨)

## 메서드: 무엇을 하고 싶은가

| 메서드 | 의미 | 본문 | 안전* | 멱등** |
|---|---|---|---|---|
| GET | 조회 | 보통 없음 | O | O |
| POST | 생성, 처리 요청 | 있음 | X | X |
| PUT | 전체 교체(없으면 생성) | 있음 | X | O |
| PATCH | 일부 수정 | 있음 | X | 보통 X |
| DELETE | 삭제 | 보통 없음 | X | O |

\* 안전: 서버 상태를 바꾸지 않는다. \*\* 멱등: 같은 요청을 여러 번 보내도 결과가 한 번 보낸 것과 같다. 네트워크 오류로 재시도할 때 멱등성이 중요하며, 설계 방법은 [멱등성 글]({% post_url 2026-10-31-spring-rest-idempotency %})에 있다.

## 응답의 구조

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 52
Cache-Control: no-cache

{"id":42,"name":"kim","email":"kim@test.com"}
```

시작 줄은 **버전 + 상태 코드 + 설명 문구**이고, 그 뒤에 헤더, 빈 줄, 본문이 온다.

## 상태 코드: 결과를 숫자로 알려 준다

첫 자리가 큰 분류다.

| 범위 | 의미 | 대표 예 |
|---|---|---|
| 1xx | 정보 | 100 Continue |
| **2xx** | 성공 | 200 OK, 201 Created, 204 No Content |
| **3xx** | 리다이렉트 | 301 영구 이동, 302 임시 이동, 304 캐시 사용 |
| **4xx** | **클라이언트** 잘못 | 400 잘못된 요청, 401 인증 필요, 403 권한 없음, 404 없음, 409 충돌 |
| **5xx** | **서버** 잘못 | 500 내부 오류, 502/503/504 게이트웨이·서비스 불가·시간 초과 |

핵심 구분: **4xx는 요청을 고쳐서 다시 보내야** 하고, **5xx는 서버가 문제**다. 401(누구인지 모름)과 403(누구인지는 알지만 권한 없음)을 구분한다. 어떤 상황에 어떤 코드를 쓸지는 [상태 코드 기준 글]({% post_url 2026-10-30-http-rest-status %})에 정리했다.

## 자주 보는 헤더

| 헤더 | 방향 | 의미 |
|---|---|---|
| `Host` | 요청 | 어느 도메인으로 보내는 요청인지(한 서버가 여러 사이트를 서비스할 때 필요) |
| `Content-Type` | 둘 다 | 본문의 형식 (`application/json`, `text/html`) |
| `Accept` | 요청 | 받고 싶은 형식 |
| `Authorization` | 요청 | 인증 정보(토큰) |
| `Cookie` / `Set-Cookie` | 요청 / 응답 | 쿠키 전달과 저장 |
| `Cache-Control` | 응답 | 캐시 정책([HTTP 캐싱 글]({% post_url 2026-12-21-http-caching-cdn %})) |
| `Location` | 응답 | 리다이렉트 목적지 |

## 직접 해 보기

```bash
curl -v https://example.com                # 요청·응답 헤더까지 전부 보기
curl -X POST https://httpbin.org/post \
     -H "Content-Type: application/json" \
     -d '{"name":"kim"}'
curl -i https://example.com                # 응답 헤더만 포함해서 보기
```

브라우저에서는 개발자 도구(F12) → Network 탭에서 모든 요청과 응답을 볼 수 있다.

## HTTP와 HTTPS

HTTP 메시지는 그대로 보내면 중간에서 **읽거나 바꿀 수 있다.** HTTPS는 HTTP를 TLS로 암호화한 것이다. 같은 메시지 구조를 쓰되 전송 구간이 암호화된다. 암호화 과정은 [TLS 글]({% post_url 2026-12-21-tls-handshake-certificate-chain %})에서 다룬다.

## 정리

- HTTP는 클라이언트의 **요청**에 서버가 **응답**하는 무상태 프로토콜이다.
- 메시지는 시작 줄, 헤더, (빈 줄), 본문으로 구성된다.
- 메서드는 "무엇을 할지", 상태 코드는 "결과가 어땠는지"를 나타낸다. 4xx는 클라이언트, 5xx는 서버의 문제다.

## 스스로 점검 질문

1. HTTP가 "무상태"라는 말은 무슨 뜻이고, 로그인 상태는 어떻게 유지하는가?
2. 요청 메시지는 어떤 부분으로 이루어져 있는가?
3. GET과 POST의 차이를 안전성과 멱등성 관점에서 설명해 보라.
4. 401, 403, 404, 500은 각각 무슨 뜻인가?
5. `curl -v`로 확인할 수 있는 정보는 무엇인가?

## 참고

- MDN Web Docs: HTTP 개요, HTTP 메서드, HTTP 상태 코드
- RFC 9110 (HTTP Semantics)
