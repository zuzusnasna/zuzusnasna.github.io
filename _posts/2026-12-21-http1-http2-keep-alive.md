---
layout: post
title: "HTTP/1.1과 HTTP/2: keep-alive, 헤드 오브 라인 블로킹, 연결 재사용이 부하 테스트에 주는 영향"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "HTTP", "HTTP/2", "keep-alive", "부하 테스트"]
---

HTTP는 요청과 응답의 규칙이고, 그 아래 전송은 TCP(HTTP/3은 QUIC)가 맡는다. 버전이 바뀌면서 달라진 핵심은 "한 연결을 어떻게 쓰는가"다. [HTTP와 REST 상태 코드]({% post_url 2026-10-30-http-rest-status %}) 글이 의미(메서드, 상태 코드)를 다뤘다면 이 글은 전송 방식을 다룬다.

## HTTP/1.0에서 1.1로: 연결 재사용

초기 HTTP는 요청 하나마다 TCP 연결을 새로 맺고 닫았다. [TCP 글]({% post_url 2026-12-21-tcp-connection-reliability %})에서 본 대로 연결마다 handshake(왕복 1회)가 들고, HTTPS면 TLS handshake가 더해지며, 새 연결은 혼잡 윈도우가 작게 시작한다.

HTTP/1.1(RFC 9112)은 **지속 연결(persistent connection)이 기본**이다. 응답 후에도 연결을 유지해 다음 요청에 재사용하고, 닫으려면 `Connection: close`를 보낸다. 흔히 말하는 keep-alive가 이것이다. 서버는 유휴 연결을 일정 시간 뒤 닫는다(`keepalive_timeout` 등).

## HTTP/1.1의 한계: 응답 순서와 HOL 블로킹

한 연결에서 응답은 요청 순서대로 와야 한다. 앞 요청의 응답이 느리면 뒤 요청은 대기한다. 이것이 **헤드 오브 라인(HOL) 블로킹**이다. 요청을 연달아 보내는 파이프라이닝이 명세에 있었지만 프록시 호환 문제 등으로 거의 쓰이지 않았다. 대신 브라우저는 호스트당 여러 연결(보통 6개 안팎)을 병렬로 열어 우회했다.

## HTTP/2: 한 연결에 여러 스트림

HTTP/2(RFC 9113)는 의미(메서드, 헤더, 상태 코드)는 유지하고 전송 방식을 바꿨다.

- **바이너리 프레이밍**: 메시지를 프레임으로 쪼개 보낸다.
- **멀티플렉싱**: 하나의 TCP 연결에서 여러 **스트림**이 프레임을 섞어 동시에 오간다. 응답 순서에 묶이지 않아 HTTP 수준의 HOL 블로킹이 사라진다.
- **헤더 압축(HPACK)**: 반복되는 헤더를 줄인다.
- 브라우저는 보통 TLS 위에서만 HTTP/2를 쓰고, 협상은 TLS의 ALPN으로 한다.

그러나 **TCP 수준의 HOL 블로킹은 남는다**. 패킷 하나가 유실되면 TCP가 순서를 보장하느라 그 뒤 데이터를 애플리케이션에 넘기지 못하므로, 같은 연결의 모든 스트림이 멈춘다. HTTP/3(RFC 9114)이 UDP 기반 QUIC로 스트림별 손실 복구를 하는 이유다.

| 구분 | HTTP/1.1 | HTTP/2 |
|------|----------|--------|
| 연결 활용 | 순차 응답, 병렬은 연결 여러 개 | 한 연결에 다중 스트림 |
| HOL 블로킹 | HTTP 수준에서 발생 | HTTP 수준 해소, TCP 수준은 남음 |
| 헤더 | 텍스트, 매 요청 반복 | HPACK 압축 |

## 프록시 뒤의 연결 재사용 (Nginx)

[Nginx 리버스 프록시]({% post_url 2026-10-30-nginx-reverse-proxy %}) 구성에서는 클라이언트↔Nginx 구간과 Nginx↔백엔드 구간이 별개 연결이다. Nginx는 백엔드로 기본적으로 HTTP/1.0을 쓰고 연결을 재사용하지 않으므로, 재사용하려면 설정이 필요하다.

```nginx
upstream app {
    server 127.0.0.1:8080;
    keepalive 32;                      # 유휴 연결을 유지할 개수(워커당)
}
server {
    location / {
        proxy_pass http://app;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
    }
}
```

## 부하 테스트에 주는 영향

[k6 부하 테스트]({% post_url 2026-10-30-k6-load-testing %})에서 연결 재사용 여부는 결과를 크게 바꾼다.

- k6의 VU는 기본적으로 연결을 재사용한다. 따라서 결과에는 "연결이 이미 있는 상태"의 지연이 담긴다. 매 요청 새 연결을 맺는 실제 환경(예: 모바일 첫 접속)과 다를 수 있다. `noConnectionReuse` 옵션으로 재사용을 끌 수 있다.
- 재사용을 끄면 테스트 클라이언트에서 TIME_WAIT가 쌓여 임시 포트(Linux 기본 범위 약 32768–60999)가 고갈될 수 있다. 이때의 오류는 서버 한계가 아니라 **부하 생성기의 한계**다.
- k6 지표에서 `http_req_connecting`(TCP 연결), `http_req_tls_handshaking`(TLS), `http_req_waiting`(서버가 첫 바이트를 줄 때까지)을 나누어 보면 지연이 연결 비용인지 서버 처리인지 구분된다.
- 서버가 HTTP/2를 지원하고 TLS면 k6는 HTTP/2로 통신한다. 한 VU의 요청이 한 연결의 여러 스트림으로 나가므로 서버가 보는 연결 수와 동시성 특성이 HTTP/1.1과 다르다. 비교 시험은 프로토콜 조건을 같게 맞춰야 한다.

## 내 프로젝트와 연결

RealTimeChat에서 k6로 p95 지연을 측정했다면, 그 값이 연결 재사용 상태에서 얻은 것인지, 프록시(Nginx)와 백엔드 사이 연결이 재사용됐는지에 따라 해석이 달라진다. 이 점은 결과를 보고할 때 측정 조건으로 함께 적어야 하는 항목이다.

## 스스로 점검 질문

1. keep-alive가 없으면 요청마다 어떤 비용이 추가로 드는가?
2. HTTP/1.1의 HOL 블로킹은 무엇이고 브라우저는 어떻게 우회했는가?
3. HTTP/2 멀티플렉싱이 해결한 HOL 블로킹과 해결하지 못한 것은?
4. Nginx에서 백엔드 연결을 재사용하려면 무엇을 설정하는가?
5. 부하 테스트에서 연결 재사용을 끄면 결과가 왜 달라지는가?

## 참고

- RFC 9112 (HTTP/1.1), RFC 9113 (HTTP/2), RFC 9114 (HTTP/3)
- Nginx 문서: ngx_http_upstream_module (keepalive), https://nginx.org/en/docs/http/ngx_http_upstream_module.html
- Grafana k6 문서: HTTP requests, Built-in metrics
