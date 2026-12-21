---
layout: post
title: "TCP 정리: 3-way handshake, 연결 종료와 TIME_WAIT, 신뢰성, 흐름 제어와 혼잡 제어"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "TCP", "TIME_WAIT", "혼잡 제어"]
---

백엔드 서버가 받는 요청은 대부분 TCP 연결 위에서 오간다. TCP가 어떻게 연결을 맺고, 데이터를 빠뜨리지 않고 전달하고, 연결을 닫는지 알면 `TIME_WAIT`가 쌓이거나 응답이 느려지는 현상을 원인부터 따져 볼 수 있다. 이 글은 TCP의 표준 문서인 RFC 9293을 기준으로 핵심만 정리했다.

## TCP의 성격

- **연결 지향**: 데이터를 보내기 전에 양쪽이 상태를 맞추는 연결 수립 과정이 있다.
- **바이트 스트림**: 메시지 경계가 없다. 보낸 쪽이 `write`를 두 번 해도 받는 쪽이 한 번에 읽을 수 있고, 반대도 가능하다. 경계는 애플리케이션 프로토콜(HTTP의 `Content-Length` 등)이 정한다.
- **신뢰성**: 순서 보장, 손실 시 재전송, 중복 제거를 제공한다.
- **흐름 제어와 혼잡 제어**: 받는 쪽과 네트워크가 감당할 만큼만 보낸다.

## 연결 수립: 3-way handshake

```text
클라이언트                         서버
   │  SYN, seq=x            ─────→  │   (SYN_SENT)      서버는 LISTEN 상태
   │  ←─────  SYN+ACK, seq=y, ack=x+1 │   (SYN_RCVD)
   │  ACK, ack=y+1          ─────→  │   (ESTABLISHED)
```

- 양쪽이 **초기 시퀀스 번호(ISN)** 를 교환하고 서로 확인하는 것이 목적이다. ISN은 예측하기 어렵게 정한다.
- SYN은 시퀀스 번호를 1 소비한다. 그래서 응답의 ack가 `x+1`이다.
- 세 번째 ACK에는 데이터를 실을 수 있다.
- Linux 서버에서는 `listen()`의 backlog와 커널 설정(`net.core.somaxconn` 등)이 handshake가 끝난 연결이 `accept()`를 기다리는 대기열 크기에 영향을 준다. 대기열이 차면 새 연결이 지연되거나 거부된다.

## 연결 종료: 4-way와 TIME_WAIT

TCP는 양방향이 각각 독립적으로 닫힌다. 한쪽이 FIN을 보내면 "내가 보낼 데이터는 끝났다"는 뜻이고, 상대는 계속 보낼 수 있다(half-close).

```text
먼저 닫는 쪽(active close)            나중에 닫는 쪽(passive close)
  FIN         ─────→                   (CLOSE_WAIT)
  (FIN_WAIT_1)  ←───── ACK
  (FIN_WAIT_2)  ←───── FIN             (LAST_ACK)
  ACK         ─────→
  (TIME_WAIT)                          (CLOSED)
```

**TIME_WAIT**는 먼저 연결을 닫은 쪽이 마지막 ACK를 보낸 뒤 일정 시간 머무는 상태다. 이유는 두 가지다.

1. 마지막 ACK가 유실돼 상대가 FIN을 다시 보내면 다시 ACK해 줘야 한다.
2. 같은 4-tuple(출발지 IP·포트, 목적지 IP·포트)로 새 연결을 바로 만들면, 이전 연결에서 떠돌던 늦은 패킷이 섞일 수 있다.

RFC는 2×MSL 동안 머물도록 정하고, Linux는 이 시간을 60초로 고정해 구현한다. 부하 테스트 클라이언트처럼 **짧은 연결을 많이 먼저 닫는 쪽**에서 TIME_WAIT가 쌓여 임시 포트가 고갈될 수 있다. 연결을 재사용(keep-alive)하는 것이 근본 대책이다.

`CLOSE_WAIT`가 계속 늘어나는 것은 다른 문제다. 상대가 FIN을 보냈는데 **우리 애플리케이션이 소켓을 `close()` 하지 않고 있다**는 뜻이므로 대개 코드의 자원 해제 누락이다.

```bash
ss -tan state time-wait | wc -l
ss -tan state close-wait | wc -l
```

## 신뢰성

- 모든 바이트에 **시퀀스 번호**가 있고, 받는 쪽은 다음에 기대하는 번호를 **누적 ACK**로 알린다. 순서가 뒤바뀐 세그먼트는 재정렬한다.
- 보낸 뒤 ACK가 오지 않고 **재전송 타이머(RTO)** 가 만료되면 다시 보낸다.
- 같은 ACK가 3번 중복해서 오면 타이머를 기다리지 않고 바로 재전송한다(fast retransmit).
- 체크섬으로 훼손을 감지하고 버린다.

## 흐름 제어: 받는 쪽을 보호

받는 쪽은 ACK마다 **수신 윈도우(rwnd)**, 즉 지금 더 받을 수 있는 버퍼 크기를 알린다. 보내는 쪽은 아직 ACK 받지 못한 데이터의 양을 이 값 이하로 유지한다. 윈도우가 0이 되면 보내기를 멈춘다. 큰 대역폭·긴 지연 구간에서는 윈도우 스케일링 옵션으로 65,535바이트 한계를 넘는 윈도우를 쓴다.

## 혼잡 제어: 네트워크를 보호

네트워크 중간이 막혀도 받는 쪽 버퍼는 비어 있을 수 있으므로 별도 제어가 필요하다. 보내는 쪽은 **혼잡 윈도우(cwnd)**를 스스로 관리하고, 실제로 보낼 수 있는 양은 `min(cwnd, rwnd)`다.

- **슬로 스타트**: 작게 시작해 ACK를 받을 때마다 cwnd를 키워 대략 RTT마다 두 배가 된다. 초기값은 보통 10 MSS(RFC 6928)다.
- **혼잡 회피**: 임계값 이후로는 RTT마다 조금씩 선형으로 키운다.
- **손실 감지**: 손실을 혼잡 신호로 보고 cwnd를 줄인다. 알고리즘(Reno, CUBIC, BBR 등)마다 줄이는 방식이 다르고, Linux 기본값은 보통 CUBIC이다.

새 연결은 슬로 스타트부터 시작하므로, **연결을 새로 맺을수록 처음 응답이 느리다**. 연결 재사용이 중요한 또 하나의 이유다.

## 내 프로젝트와 연결

pAIr 비전 서버는 WebSocket으로 사진을 보낸다. WebSocket은 한 번 맺은 TCP 연결을 길게 유지하므로, 요청마다 handshake와 슬로 스타트 비용을 내지 않는다. 반대로 연결이 오래 열려 있으니 연결 수만큼 서버 자원(파일 디스크립터 등)을 점유한다는 점은 다음 글 [소켓과 파일 디스크립터]({% post_url 2026-12-21-socket-file-descriptor %})에서 이어진다.

## 스스로 점검 질문

1. 3-way handshake가 2-way가 아니라 3단계여야 하는 이유를 ISN 관점에서 설명할 수 있는가?
2. TIME_WAIT는 어느 쪽에 생기며, 왜 필요한가? 대량 단기 연결에서 어떤 문제가 생기는가?
3. `CLOSE_WAIT`가 계속 늘어나면 어디를 의심해야 하는가?
4. 흐름 제어와 혼잡 제어는 각각 무엇을 보호하고, 어떤 값으로 조절하는가?
5. 새 TCP 연결의 첫 응답이 느린 이유는 무엇인가?

## 참고

- RFC 9293, Transmission Control Protocol (TCP): https://www.rfc-editor.org/rfc/rfc9293
- RFC 5681, TCP Congestion Control: https://www.rfc-editor.org/rfc/rfc5681
- RFC 6928, Increasing TCP's Initial Window: https://www.rfc-editor.org/rfc/rfc6928
- Linux man-pages: tcp(7), listen(2), ss(8)
