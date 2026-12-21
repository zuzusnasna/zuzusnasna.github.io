---
layout: post
title: "네트워크 기초: TCP/IP 계층, TCP와 UDP, DNS, 주소창에 URL을 입력하면 일어나는 일"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "TCP/IP", "UDP", "DNS", "OSI"]
---

면접에서 가장 자주 나오는 질문 중 하나가 "브라우저에 URL을 입력하면 무슨 일이 일어나는가"다. 이 질문에 답하려면 네트워크 계층, 이름 해석(DNS), 전송 프로토콜(TCP), 보안(TLS), 애플리케이션 프로토콜(HTTP)을 순서대로 연결할 수 있어야 한다. 이 글은 그 뼈대를 정리한다.

## 계층 모델

통신을 역할별로 나눈 것이 계층이다. 실제 인터넷은 4계층 TCP/IP 모델을 따르고, 설명할 때는 7계층 OSI 모델을 함께 쓴다.

| TCP/IP | OSI | 하는 일 | 예 |
|--------|-----|---------|----|
| 애플리케이션 | 응용·표현·세션 | 서비스별 규칙 | HTTP, DNS, SMTP, TLS |
| 전송 | 전송 | 프로세스 간 전달(포트) | TCP, UDP |
| 인터넷 | 네트워크 | 호스트 간 주소 지정과 경로 선택 | IP, ICMP |
| 링크 | 데이터 링크·물리 | 같은 네트워크 안의 전달 | 이더넷, Wi-Fi, MAC 주소 |

송신할 때는 위에서 아래로 **캡슐화**한다. HTTP 메시지 → TCP 헤더(포트, 시퀀스 번호)가 붙어 세그먼트 → IP 헤더(출발지·목적지 IP)가 붙어 패킷 → 이더넷 헤더(MAC 주소)가 붙어 프레임. 수신 쪽은 반대로 헤더를 벗긴다. 라우터는 IP까지, 스위치는 MAC까지 보고 전달한다.

주소는 계층마다 다르다. MAC은 같은 링크 안의 장치를, IP는 네트워크 전체의 호스트를, 포트는 호스트 안의 프로세스(소켓)를 가리킨다.

## TCP와 UDP

| 구분 | TCP | UDP |
|------|-----|-----|
| 연결 | 연결 수립 필요 | 없음 |
| 신뢰성 | 순서·재전송 보장 | 보장 없음(손실, 중복, 순서 뒤바뀜 가능) |
| 경계 | 바이트 스트림 | 데이터그램(메시지 경계 유지) |
| 제어 | 흐름·혼잡 제어 | 없음 |
| 용도 | 웹, API, DB 접속 | DNS 질의, 실시간 음성·영상, QUIC |

TCP의 세부는 [TCP 글]({% post_url 2026-12-21-tcp-connection-reliability %})에서 다뤘다. UDP는 가볍고 지연이 적어 "조금 잃어도 최신 데이터가 중요한" 곳이나, 신뢰성을 위에서 직접 구현하는 QUIC 같은 프로토콜의 바탕으로 쓴다.

## DNS

사람은 도메인 이름을, 네트워크는 IP 주소를 쓴다. DNS는 이름을 주소로 바꾸는 분산 데이터베이스다.

```text
브라우저/OS 캐시 → 리졸버(보통 ISP나 공용 DNS) → 루트 → TLD(.com) → 권한 있는 네임서버
```

1. 브라우저와 OS 캐시, hosts 파일을 먼저 본다.
2. 없으면 설정된 **재귀 리졸버**에 묻는다. 리졸버가 캐시에 없으면 루트 서버, TLD 서버, 해당 도메인의 권한 네임서버 순으로 물어 답을 찾아 돌려준다.
3. 답에는 **TTL**이 있어 그 시간 동안 캐시된다. DNS 변경이 바로 반영되지 않는 이유다.

주요 레코드: `A`(IPv4), `AAAA`(IPv6), `CNAME`(다른 이름의 별칭), `MX`(메일), `TXT`(인증 등 문자열), `NS`(네임서버). 질의는 주로 UDP 53번 포트를 쓰고, 응답이 크면 TCP를 쓴다.

```bash
dig example.com A +short
dig example.com NS
```

## 주소창에 URL을 입력하면

1. **URL 해석**: 스킴(https), 호스트, 포트(기본 443), 경로로 나눈다.
2. **DNS 조회**: 호스트 이름을 IP로 바꾼다(캐시가 있으면 생략).
3. **TCP 연결**: 서버 IP:443으로 3-way handshake.
4. **TLS handshake**: 인증서를 검증하고 세션 키를 합의한다. [HTTPS와 TLS 기초]({% post_url 2026-12-14-caddy-자동-https와-리버스-프록시 %}) 글에 단계가 있다.
5. **HTTP 요청**: `GET /path` 와 헤더를 보낸다. 서버 앞단에는 로드 밸런서나 [리버스 프록시]({% post_url 2026-10-30-nginx-reverse-proxy %})가 있을 수 있다.
6. **서버 처리와 응답**: 애플리케이션이 처리하고 상태 코드와 본문을 돌려준다.
7. **렌더링**: 브라우저가 HTML을 해석하고, 포함된 CSS·JS·이미지를 추가로 요청하며 화면을 그린다.

각 단계의 시간은 `curl`로 나누어 볼 수 있다.

```bash
curl -o /dev/null -s -w "dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n" https://example.com
```

값은 요청 시작부터의 **누적 시간**이다. 느린 곳이 DNS인지, 연결인지, 서버 처리(ttfb)인지 구분하는 데 쓴다.

## 스스로 점검 질문

1. 캡슐화 과정에서 각 계층이 붙이는 헤더와 그 안의 주소 정보는 무엇인가?
2. MAC 주소, IP 주소, 포트의 역할은 어떻게 다른가?
3. TCP와 UDP의 차이를 말하고, DNS가 UDP를 쓰는 이유를 추정해 보라.
4. DNS 해석 순서와 TTL의 영향은?
5. URL 입력부터 화면 표시까지 단계를 순서대로 설명해 보라.

## 참고

- RFC 1034, RFC 1035 (DNS), RFC 768 (UDP), RFC 9293 (TCP)
- Kurose, Ross, Computer Networking: A Top-Down Approach
- curl 문서: `--write-out` 변수 목록
