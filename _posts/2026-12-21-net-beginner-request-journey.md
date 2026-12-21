---
layout: post
title: "[네트워크 입문 17] 종합: 버튼 한 번 누르면 일어나는 일, 브라우저에서 DB까지 요청의 여정"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "입문", "종합", "요청 흐름", "백엔드"]
---

입문 시리즈의 종합편이다. 사용자가 쇼핑몰에서 **"내 주문 보기"** 버튼을 눌렀다고 하자. 브라우저에서 시작해 DB까지 갔다가 돌아오는 과정을 순서대로 따라가며, 앞의 글들이 어디서 쓰이는지 연결한다.

## 전체 지도

```text
[브라우저] → DNS → TCP/TLS 연결 → [로드 밸런서/리버스 프록시] → [웹 애플리케이션 서버] → [DB]
    ←─────────────── HTTP 응답 ──────────────────────────────────────────┘
```

## 1. 브라우저: 요청을 만든다

버튼 클릭이 자바스크립트로 API 요청을 만든다.

```http
GET /api/orders?page=1 HTTP/1.1
Host: shop.example.com
Authorization: Bearer eyJhbGci...
Accept: application/json
```

메서드(GET), 경로, 헤더, 인증 토큰이 들어 있다. 이 구조는 [HTTP 입문 글]({% post_url 2026-12-21-net-beginner-http-basics %})과 [REST 입문 글]({% post_url 2026-12-21-net-beginner-rest-api %})에서 봤다. 브라우저는 먼저 **캐시**에 쓸 수 있는 응답이 있는지 본다([HTTP 캐싱 글]({% post_url 2026-12-21-http-caching-cdn %})).

## 2. DNS: 주소를 찾는다

`shop.example.com`의 IP를 알아야 한다. 브라우저 캐시 → OS 캐시 → DNS 리졸버 → 권한 네임서버 순으로 찾아 IP를 얻는다([DNS 입문 글]({% post_url 2026-12-21-net-beginner-dns-basics %})). 이미 최근에 접속했다면 캐시에서 바로 나온다.

## 3. 연결: TCP와 TLS

- **TCP 3-way handshake**로 서버의 443번 포트와 연결을 만든다([TCP와 UDP 글]({% post_url 2026-12-21-net-beginner-tcp-udp-choice %})). 내 쪽 포트는 OS가 임시로 배정한다([포트와 소켓 글]({% post_url 2026-12-21-net-beginner-port-socket %})).
- **TLS 핸드셰이크**로 서버 인증서를 검증하고 암호화 키를 합의한다([HTTPS 입문 글]({% post_url 2026-12-21-net-beginner-https-basics %})).
- 이전 요청에서 연결이 살아 있다면(keep-alive) 이 과정을 건너뛴다([HTTP/1.1과 HTTP/2 글]({% post_url 2026-12-21-http1-http2-keep-alive %})).

## 4. 인터넷을 건너간다

패킷은 [계층마다 헤더가 붙은 채]({% post_url 2026-12-21-net-beginner-osi-encapsulation %}) 이동한다.

1. 내 PC → 공유기(게이트웨이): MAC 주소로 전달, 공유기가 NAT로 사설 IP를 공인 IP로 바꾼다([LAN 장비 글]({% post_url 2026-12-21-net-beginner-lan-devices-arp %}), [DHCP와 사설 IP 글]({% post_url 2026-12-21-net-beginner-dhcp-private-ip %})).
2. 통신사와 여러 라우터를 거친다(IP 주소를 보고 다음 라우터 결정). `traceroute`로 이 경로를 볼 수 있다([진단 명령어 글]({% post_url 2026-12-21-net-beginner-troubleshooting-commands %})).
3. 서버가 있는 데이터센터의 **방화벽(보안 그룹)**이 443번 포트를 허용하는지 확인한다([방화벽 글]({% post_url 2026-12-21-net-beginner-firewall-proxy-vpn %})). 허용되지 않으면 여기서 버려져 timeout이 난다.

## 5. 로드 밸런서/리버스 프록시

서버는 보통 한 대가 아니다. 앞단의 **로드 밸런서**나 **Nginx**가 요청을 받아 다음을 한다.

- TLS를 대신 처리하고(TLS 종료), 살아 있는 서버 중 하나로 요청을 전달한다([로드 밸런싱 글]({% post_url 2026-12-21-network-load-balancing %}), [Nginx 글]({% post_url 2026-10-30-nginx-reverse-proxy %})).
- 원래 클라이언트 IP를 `X-Forwarded-For` 헤더에 담아 전달한다.
- 응답이 느리면 504, 서버가 응답을 못 하면 502 같은 오류를 대신 돌려준다.

## 6. 애플리케이션 서버: 요청을 처리한다

Spring Boot(Tomcat)가 **스레드 하나**를 배정해 요청을 처리한다([스레드 입문 글]({% post_url 2026-12-21-os-beginner-thread-basics %})).

```text
필터/인터셉터: 토큰 검증(인증), 로깅
  → 컨트롤러: 파라미터 검증, 서비스 호출
    → 서비스: 비즈니스 로직, 트랜잭션 시작
      → 리포지토리: SQL 실행
```

토큰 검증 방식은 [쿠키·세션·토큰 글]({% post_url 2026-12-21-net-beginner-cookie-session-token %}), 입력 검증과 보안은 [웹 취약점 글]({% post_url 2026-12-21-security-web-vulnerabilities %})을 참고한다.

## 7. DB: 데이터를 가져온다

리포지토리가 **커넥션 풀**에서 연결을 하나 빌린다([커넥션 풀 글]({% post_url 2026-12-21-db-connection-pool %})). 풀이 고갈되면 여기서 기다린다. SQL을 보내면 DB가 **인덱스**로 행을 찾는다([인덱스 글]({% post_url 2026-12-21-db-index-btree %})). 디스크에서 읽는 동안 DB 서버의 스레드는 대기 상태가 되고([시스템 콜 추적 글]({% post_url 2026-12-21-os-beginner-syscall-trace %})), 자주 쓰는 페이지는 메모리 캐시에서 나온다. 결과 행을 자바 객체로 만들고 연결을 풀에 반납한다.

자주 조회하는 데이터는 DB 앞에 **캐시**(Redis)를 둬서 이 단계를 건너뛰기도 한다([캐시 정책 글]({% post_url 2026-12-21-cache-lru-eviction-patterns %})).

## 8. 응답이 돌아온다

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: private, no-store

{"orders":[{"id":1001,"total":25000}], "page":1}
```

JSON으로 직렬화해 같은 경로를 거꾸로 돌아가고, 브라우저가 받아 화면에 그린다. 응답이 끝나면 연결은 재사용을 위해 유지되거나 닫힌다. 로그인 정보나 주문 같은 개인 데이터는 `private, no-store`로 **공유 캐시에 저장되지 않게** 한다.

## 어디서 시간이 걸리는가

| 구간 | 대략적인 영향 | 줄이는 방법 |
|---|---|---|
| DNS | 첫 접속 수십 ms | 캐시, TTL, DNS 프리페치 |
| TCP+TLS | 왕복 지연 × 2~3 | keep-alive, HTTP/2·3, CDN으로 가까이 |
| 네트워크 전송 | 거리, 대역폭 | CDN, 압축, 작은 응답 |
| 서버 처리 | 로직, 외부 호출 | 비동기, 캐시, 타임아웃 |
| DB | 쿼리, 락, 풀 대기 | 인덱스, 쿼리 튜닝, 풀 크기 |

느린 요청의 원인은 **어느 구간에서 시간이 쓰이는지 측정**해서 찾는다. 브라우저 개발자 도구의 Network 탭 **Timing**이 DNS, 연결, TLS, 서버 응답 대기(TTFB), 다운로드를 구간별로 보여 준다. 서버의 지연 지표는 [부하 테스트 지표 글]({% post_url 2026-12-21-latency-percentile-throughput-littles-law %})을 본다.

## 정리

- 요청 하나에 **DNS → TCP/TLS → 방화벽 → 로드 밸런서 → 애플리케이션 → DB**가 순서대로 관여한다.
- 각 구간에는 대표적인 실패 모습(DNS 오류, timeout, 502/504, 풀 고갈, 느린 쿼리)과 도구가 있다.
- 입문 시리즈에서 배운 개념은 모두 이 한 장의 지도 위에 놓인다. 어디서 문제가 났는지 **구간을 나눠 생각하는 습관**이 핵심이다.

## 스스로 점검 질문

1. "주문 보기" 버튼을 누른 뒤 서버에 요청이 도착할 때까지 거치는 단계를 순서대로 말해 보라.
2. 첫 요청에는 있고 keep-alive 이후 요청에서는 생략되는 단계는?
3. 로드 밸런서가 하는 일과 서버가 클라이언트 IP를 아는 방법은?
4. 요청이 DB에 가기까지 애플리케이션 서버 안에서 어떤 계층을 거치는가?
5. 응답이 느릴 때 Network 탭의 Timing으로 무엇을 구분할 수 있는가?

## 참고

- Kurose, Ross, Computer Networking: A Top-Down Approach
- MDN Web Docs: Understanding latency, Network features reference
