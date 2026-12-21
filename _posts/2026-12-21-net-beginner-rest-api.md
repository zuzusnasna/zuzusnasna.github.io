---
layout: post
title: "[네트워크 입문 13] API와 REST 입문: 자원, URI, 메서드, JSON으로 서버와 대화하기"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "입문", "API", "REST", "JSON", "URI"]
---

[HTTP 입문 글]({% post_url 2026-12-21-net-beginner-http-basics %})은 요청과 응답의 **형식**을 다뤘다. 이 글은 그 위에서 서버와 클라이언트가 **무엇을 어떻게 주고받자고 약속하는가**, 즉 API와 REST를 설명한다.

## API란

**API(Application Programming Interface)**는 프로그램이 다른 프로그램의 기능을 쓰기 위한 **약속된 창구**다. 식당의 메뉴판과 주문 방법과 같다. 손님(클라이언트)은 주방(서버)의 내부를 몰라도 메뉴판에 적힌 대로 주문하면 음식(결과)을 받는다.

웹에서는 보통 HTTP로 요청하고 JSON으로 응답받는 **웹 API**를 말한다. 모바일 앱, 프런트엔드, 다른 서비스가 모두 같은 API를 호출한다.

## JSON: 데이터를 주고받는 형식

```json
{
  "id": 42,
  "name": "kim",
  "active": true,
  "tags": ["java", "spring"],
  "address": { "city": "Seoul" }
}
```

- 키와 값의 쌍(객체 `{}`), 배열 `[]`, 문자열, 숫자, `true/false`, `null`로 이루어진다.
- 사람이 읽기 쉽고 거의 모든 언어가 다룰 수 있다. 헤더에 `Content-Type: application/json`을 붙인다.
- Spring에서는 자바 객체와 JSON이 자동 변환된다(직렬화/역직렬화).

## REST: 웹답게 API를 설계하는 방식

**REST**는 HTTP의 특성을 살려 API를 만드는 설계 스타일이다. 핵심 생각은 두 가지다.

1. **모든 것을 자원(resource)으로 본다.** 사용자, 주문, 글은 모두 자원이다.
2. **자원은 URI로 식별하고, 행동은 HTTP 메서드로 표현한다.**

### URI는 명사, 행동은 메서드

| 하고 싶은 일 | 나쁜 예(동사를 URI에) | REST 스타일 |
|---|---|---|
| 사용자 목록 조회 | `GET /getUsers` | `GET /users` |
| 사용자 한 명 조회 | `GET /getUser?id=42` | `GET /users/42` |
| 사용자 생성 | `POST /createUser` | `POST /users` |
| 사용자 수정 | `POST /updateUser` | `PUT /users/42` 또는 `PATCH /users/42` |
| 사용자 삭제 | `POST /deleteUser` | `DELETE /users/42` |
| 사용자의 주문 목록 | `GET /getOrdersOfUser` | `GET /users/42/orders` |

URI 설계 기준: **복수형 명사**를 쓰고, 계층은 `/`로 표현하며, 소문자와 하이픈을 쓴다. 검색·필터·정렬은 쿼리로 한다(`GET /users?role=admin&sort=name`). 더 자세한 기준은 [REST 리소스 URI 설계 글]({% post_url 2026-10-31-spring-rest-resource %})에 있다.

### 요청·응답 예시

```http
POST /users HTTP/1.1
Content-Type: application/json

{"name":"kim","email":"kim@test.com"}
```

```http
HTTP/1.1 201 Created
Location: /users/42
Content-Type: application/json

{"id":42,"name":"kim","email":"kim@test.com"}
```

- 생성 성공은 **201 Created**와 새 자원의 위치(`Location`)를 돌려준다.
- 삭제 성공은 보통 **204 No Content**(본문 없음).
- 없는 자원은 **404**, 잘못된 입력은 **400**, 인증 안 됨은 **401**, 권한 없음은 **403**, 중복·충돌은 **409**.

## REST의 특징

- **무상태**: 서버는 요청 사이의 상태를 저장하지 않고, 요청에 필요한 정보가 모두 들어 있다(인증 정보 포함). 그래서 서버를 늘려도 어느 서버가 받아도 처리된다. 로그인 상태 유지 방법은 [쿠키·세션·토큰 글]({% post_url 2026-12-21-net-beginner-cookie-session-token %})에 있다.
- **통일된 인터페이스**: 자원은 URI, 행동은 메서드, 결과는 상태 코드로 표준적으로 표현한다. 처음 보는 API도 규칙을 예측하기 쉽다.
- **표현(representation)**: 같은 자원을 JSON, XML 등 여러 형식으로 줄 수 있다(`Accept` 헤더로 협상).
- 엄밀한 REST를 모두 지키는 API는 드물어서, 보통 **"REST-ish" API**라고도 부른다. 중요한 것은 일관성이다.

## 좋은 API를 만드는 기본기

| 주제 | 기준 |
|---|---|
| 오류 응답 | 상태 코드 + **일관된 JSON 형식**(코드, 메시지)으로 클라이언트가 처리할 수 있게 한다([오류 응답 설계 글]({% post_url 2026-10-31-spring-rest-error-contract %})) |
| 목록 조회 | 한 번에 다 주지 말고 **페이징**한다([페이징 글]({% post_url 2026-10-31-spring-rest-pagination %})) |
| 재시도 안전 | 네트워크 오류로 재요청해도 중복되지 않게 **멱등성**을 설계한다([멱등성 글]({% post_url 2026-10-31-spring-rest-idempotency %})) |
| 버전 관리 | 호환이 깨지는 변경은 `/v1/users`, `/v2/users`처럼 버전을 나눈다 |
| 문서화 | OpenAPI(Swagger)로 명세를 공개한다 |
| 보안 | HTTPS, 인증·인가, 입력 검증은 필수([웹 취약점 글]({% post_url 2026-12-21-security-web-vulnerabilities %})) |

## 직접 해 보기

공개 테스트 API로 연습할 수 있다.

```bash
curl https://jsonplaceholder.typicode.com/posts/1              # 단건 조회
curl "https://jsonplaceholder.typicode.com/posts?userId=1"      # 필터 조회
curl -X POST https://jsonplaceholder.typicode.com/posts \
     -H "Content-Type: application/json" \
     -d '{"title":"hello","body":"world","userId":1}'            # 생성(가짜 응답)
```

Spring Boot에서는 컨트롤러로 만든다.

```java
@RestController
@RequestMapping("/users")
class UserController {
    @GetMapping("/{id}")
    User get(@PathVariable Long id) { ... }

    @PostMapping
    ResponseEntity<User> create(@RequestBody @Valid CreateUserRequest req) { ... }
}
```

## 정리

- API는 프로그램이 다른 프로그램을 쓰는 **약속된 창구**이고, 웹 API는 보통 HTTP + JSON이다.
- REST는 **URI는 명사(자원), 행동은 메서드, 결과는 상태 코드**로 표현하는 스타일이며 서버는 무상태다.
- 오류 형식, 페이징, 멱등성, 버전, 보안 같은 기본기가 API의 품질을 결정한다.

## 스스로 점검 질문

1. API란 무엇이며, 클라이언트가 서버 내부를 몰라도 되는 이유는?
2. `GET /getUsers`가 REST 스타일에서 어긋나는 점은? 어떻게 고치는가?
3. PUT과 PATCH, POST와 PUT의 차이는?
4. 생성, 삭제, 없는 자원 조회에는 각각 어떤 상태 코드를 쓰는가?
5. REST에서 서버가 무상태이면 어떤 이점이 있는가?

## 참고

- Roy Fielding, Architectural Styles and the Design of Network-based Software Architectures (REST 박사 학위 논문)
- Microsoft REST API 가이드라인, MDN Web Docs: HTTP
