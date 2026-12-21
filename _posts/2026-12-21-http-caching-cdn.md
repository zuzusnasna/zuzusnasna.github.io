---
layout: post
title: "HTTP 캐싱과 CDN: Cache-Control, ETag, 조건부 요청, 캐시 무효화 전략"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "HTTP", "캐시", "ETag", "CDN"]
---

가장 빠른 요청은 **보내지 않는 요청**이다. HTTP 캐싱은 응답을 브라우저와 중간 서버(CDN, 프록시)에 보관해 같은 요청을 줄인다. 서버 쪽 캐시(Redis 등)의 정책은 [캐시 정책 글]({% post_url 2026-12-21-cache-lru-eviction-patterns %})에 있고, 이 글은 HTTP 표준이 정한 캐싱을 다룬다.

## 두 단계: 신선도와 재검증

1. **신선도(freshness)**: 캐시된 응답이 "아직 유효한 기간" 안이면 서버에 묻지 않고 그대로 쓴다.
2. **재검증(validation)**: 기간이 지나면 서버에 "바뀌었나?"를 묻는다. 안 바뀌었으면 본문 없이 `304 Not Modified`만 받아 기존 사본을 계속 쓴다.

## Cache-Control

응답 헤더 `Cache-Control`로 정책을 정한다.

| 지시어 | 의미 |
|---|---|
| `max-age=N` | N초 동안 신선하다. 이 동안은 서버에 요청하지 않는다 |
| `s-maxage=N` | 공유 캐시(CDN)에만 적용되는 기간 |
| `no-cache` | 저장은 하되, **쓸 때마다 재검증**한다(이름과 달리 "저장 금지"가 아니다) |
| `no-store` | 어디에도 저장하지 않는다(개인정보·민감 응답) |
| `public` / `private` | 공유 캐시에 저장해도 되는지 / 브라우저 개인 캐시에만 |
| `immutable` | 기간 안에는 절대 바뀌지 않는다(재검증도 생략) |

```http
Cache-Control: public, max-age=31536000, immutable   # 해시가 붙은 정적 파일
Cache-Control: no-cache                              # HTML 문서: 항상 재검증
Cache-Control: private, no-store                     # 로그인 사용자 정보 API
```

## 조건부 요청: ETag와 Last-Modified

서버는 응답에 **검증자**를 붙인다.

- `ETag`: 내용의 식별자(보통 해시). 내용이 같으면 같은 값.
- `Last-Modified`: 마지막 수정 시각(초 단위 정밀도).

클라이언트는 다음 요청에 `If-None-Match: "<ETag>"`(또는 `If-Modified-Since`)를 붙인다. 서버가 같다고 판단하면 `304`를 본문 없이 보낸다. 네트워크 비용(본문 전송)은 줄지만 **왕복은 여전히 발생**한다. 왕복까지 없애는 것이 `max-age`다.

API에서는 같은 ETag 방식을 쓰기도 하는데, `If-Match`로 수정 요청을 보내 **동시 수정 충돌(낙관적 락)**을 막는 데에도 쓸 수 있다.

## 정적 파일 전략: 파일명에 해시를 넣는다

`app.3f9a1c.js`처럼 **내용 해시를 파일명에 넣고** 긴 `max-age` + `immutable`을 준다. 내용이 바뀌면 파일명이 바뀌어 새 URL이 되므로 무효화가 필요 없다. 반면 진입점인 HTML은 `no-cache`로 항상 재검증해, 새 해시 파일을 가리키게 한다. 빌드 도구(Vite 등)의 기본 방식이 이것이다.

## CDN

CDN은 전 세계 엣지 서버에 응답을 캐시해 **사용자와 가까운 곳에서 응답**한다. 지연이 줄고 원본 서버 부하가 준다.

- 캐시 키: 보통 URL(+ 쿼리, `Vary`로 지정한 헤더)이다. `Vary: Accept-Encoding`처럼 요청 헤더에 따라 응답이 달라진다고 알려야 잘못된 사본이 나가지 않는다. 사용자별 응답은 `Vary: Cookie`를 남발하면 캐시 적중률이 무너진다.
- **무효화(purge)**: 엣지의 사본을 강제로 지운다. 즉시성이 필요하면 쓰되, 전파에 시간이 걸리고 비용이 들 수 있어 **해시 파일명 방식이 더 안정적**이다.
- 짧은 `s-maxage`와 `stale-while-revalidate`(만료 직후 오래된 사본을 먼저 주고 뒤에서 갱신)를 조합하기도 한다.
- 인증이 필요한 응답이나 사용자별 데이터를 공유 캐시에 올리지 않도록 `private`을 명확히 한다. 잘못 캐시되면 **다른 사용자에게 내 데이터가 보이는 사고**가 난다.

## 흔한 실수

- `no-cache`를 "캐시하지 않음"으로 오해한다. 저장하지 않으려면 `no-store`다.
- 헤더를 안 주면 브라우저가 `Last-Modified` 등으로 **휴리스틱 캐싱**을 하므로, 의도한 정책은 항상 명시한다.
- 정적 파일에 긴 `max-age`를 주고 파일명은 그대로 두어, 배포 후에도 사용자가 옛 파일을 계속 쓴다.
- HTTP 메서드: 일반적으로 GET 응답이 캐시 대상이다. POST 응답은 캐시하지 않는다.

## 스스로 점검 질문

1. `no-cache`와 `no-store`의 차이는?
2. 신선도와 재검증은 각각 어떤 비용을 줄이는가? `304`는 무엇을 아끼는가?
3. ETag와 Last-Modified를 둘 다 두는 이유는? ETag의 장점은?
4. 정적 파일에 해시 파일명을 쓰면 왜 무효화가 필요 없는가? HTML에는 왜 다르게 하는가?
5. CDN에서 `Vary`와 `private`이 중요한 이유는?

## 참고

- RFC 9111 (HTTP Caching), RFC 9110 (HTTP Semantics)
- MDN Web Docs: HTTP caching, Cache-Control
