---
layout: post
title: "웹 취약점 기초: SQL 인젝션, XSS, CSRF, SSRF와 방어 원칙"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--보안"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "보안"
tags: ["CS", "보안", "SQL 인젝션", "XSS", "CSRF", "SSRF", "OWASP"]
---

웹 취약점의 공통 뿌리는 **"외부 입력을 신뢰하고, 데이터를 코드로 해석하게 둔 것"**이다. 아래 네 가지를 "무엇이 어디서 실행되는가"로 구분해 두면 방어도 따라서 정리된다.

## SQL 인젝션

사용자 입력이 SQL 문자열에 그대로 이어 붙으면, 입력이 데이터가 아니라 **SQL 구문**으로 해석된다.

```java
// 위험: 입력이 쿼리 구조를 바꾼다
String sql = "SELECT * FROM users WHERE name = '" + name + "'";
// name = "' OR '1'='1"  이면 모든 행이 조회된다
```

방어:

- **PreparedStatement(바인딩 변수)**를 쓴다. 쿼리 구조와 값을 분리해 전달하므로 값이 구문이 될 수 없다. JPA의 파라미터 바인딩, MyBatis의 `#{}`는 이 방식이다. MyBatis의 `${}`는 문자열 치환이라 위험하다.
- 테이블·컬럼명, 정렬 방향처럼 바인딩할 수 없는 부분은 **허용 목록(whitelist)**으로 검증한다.
- DB 계정에는 필요한 최소 권한만 준다. 입력 검증은 보조 수단이지 유일한 방어가 아니다.

## XSS(Cross-Site Scripting)

공격자가 넣은 스크립트가 **다른 사용자의 브라우저에서 실행**되는 문제다. 서버가 입력을 HTML에 그대로 출력할 때 생긴다. 저장형(게시글에 심음), 반사형(URL 파라미터가 응답에 반영), DOM 기반(클라이언트 스크립트가 위험한 곳에 값을 넣음)으로 나눈다.

피해: 세션 쿠키 탈취, 사용자 대신 요청 전송, 화면 변조.

방어:

- **출력 시 컨텍스트에 맞게 이스케이프**한다(HTML 본문, 속성, JS, URL은 이스케이프 방식이 다르다). Thymeleaf의 `th:text`는 이스케이프하고 `th:utext`는 하지 않는다. React는 기본적으로 이스케이프하지만 `dangerouslySetInnerHTML`은 그렇지 않다.
- 사용자 HTML을 허용해야 하면 검증된 sanitizer 라이브러리로 허용 태그만 남긴다.
- **쿠키에 `HttpOnly`**를 붙이면 스크립트가 쿠키를 읽지 못한다. **CSP(Content-Security-Policy)** 헤더로 실행 가능한 스크립트 출처를 제한한다. 둘 다 피해를 줄이는 층이고, 근본 방어는 이스케이프다.

## CSRF(Cross-Site Request Forgery)

사용자가 로그인된 상태에서, 공격자의 페이지가 **브라우저가 쿠키를 자동으로 붙이는 성질**을 이용해 사용자 모르게 요청을 보내게 하는 공격이다. 공격자는 응답을 못 보지만 "송금", "비밀번호 변경" 같은 상태 변경 요청은 일으킬 수 있다.

방어:

- **CSRF 토큰**: 서버가 발급한 예측 불가능한 값을 요청에 함께 보내게 해 검증한다.
- **`SameSite` 쿠키 속성**: `Lax`/`Strict`면 교차 사이트 요청에 쿠키가 실리지 않는다([쿠키 보안 속성 글]({% post_url 2026-12-13-쿠키-보안-속성과-리프레시-토큰-저장 %}) 참고).
- 상태를 바꾸는 요청에 GET을 쓰지 않는다.
- 쿠키가 아니라 `Authorization` 헤더로 토큰을 직접 보내는 API는 브라우저가 자동으로 붙이지 않아 CSRF 위험이 낮다(대신 토큰을 저장하는 곳의 XSS 위험을 따져야 한다). Spring Security에서의 설정은 [CORS와 CSRF 글]({% post_url 2026-10-31-spring-security-cors-csrf %})에 있다.

XSS와 CSRF의 차이: XSS는 **피해자 브라우저에서 공격자 코드가 실행**되는 것이고, CSRF는 **피해자의 인증 상태를 빌려 서버에 요청**을 보내는 것이다. XSS가 있으면 CSRF 토큰도 읽어 우회할 수 있다.

## SSRF(Server-Side Request Forgery)

서버가 사용자가 준 URL로 요청을 보내는 기능(이미지 가져오기, 웹훅 등)을 악용해, **서버를 대신 시켜 내부망 자원**에 접근하는 공격이다. 예: `http://169.254.169.254/` 같은 클라우드 메타데이터 주소나 내부 관리 페이지를 가리키게 한다.

방어:

- 허용 도메인·프로토콜 **허용 목록**을 쓴다. 이름을 풀어 얻은 IP가 사설·루프백·링크 로컬 대역이면 막는다(DNS 재바인딩과 리다이렉트도 고려).
- 서버의 네트워크 권한을 최소화하고, 클라우드 메타데이터 서비스의 보호 옵션을 켠다.

## 공통 원칙

1. **입력은 모두 신뢰하지 않는다.** 경계(요청, 파일, 외부 API 응답)에서 검증한다.
2. **데이터와 코드를 분리한다.** 바인딩 변수, 컨텍스트별 이스케이프.
3. **최소 권한.** DB 계정, 서버 네트워크, 토큰 권한.
4. **방어를 층으로 쌓는다.** 이스케이프 + CSP + HttpOnly처럼 한 층이 뚫려도 피해를 줄인다.
5. 에러 메시지에 스택 트레이스나 SQL을 노출하지 않는다. 취약점 목록의 기준은 OWASP Top 10을 참고한다.

## 스스로 점검 질문

1. PreparedStatement가 SQL 인젝션을 막는 원리는? MyBatis의 `#{}`와 `${}`의 차이는?
2. XSS와 CSRF는 무엇이 어디서 실행되는지 기준으로 어떻게 다른가?
3. `HttpOnly` 쿠키를 써도 XSS를 막지 못하는 이유는?
4. CSRF 토큰과 `SameSite`가 각각 무엇을 막는가?
5. 이미지 URL을 받아 서버가 내려받는 기능에서 SSRF를 막으려면 무엇을 검사해야 하는가?

## 참고

- OWASP Top 10, OWASP Cheat Sheet Series (SQL Injection Prevention, XSS Prevention, CSRF Prevention, SSRF Prevention)
- MDN Web Docs: Content Security Policy, Set-Cookie
