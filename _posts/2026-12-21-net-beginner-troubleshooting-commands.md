---
layout: post
title: "[네트워크 입문 11] 접속이 안 될 때 쓰는 명령어: ping, traceroute, nslookup, curl, ss"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "입문", "ping", "traceroute", "curl", "트러블슈팅"]
---

"서버에 접속이 안 돼요"라는 말은 원인이 수십 가지다. 입문 시리즈에서 배운 내용을 도구와 연결해서, **아래 계층부터 하나씩 확인하는** 방법을 정리한다. 계층 순서는 [계층 모델 글]({% post_url 2026-12-21-net-beginner-osi-encapsulation %})을 참고한다.

## 1단계: 내 쪽 설정 확인

```bash
ipconfig /all          # Windows
ip addr                # Linux
ip route               # Linux: 기본 게이트웨이(default via ...) 확인
```

확인할 것: IP를 받았는가(`169.254.x.x`면 DHCP 실패), 게이트웨이와 DNS 서버가 설정되어 있는가([DHCP 글]({% post_url 2026-12-21-net-beginner-dhcp-private-ip %})).

## 2단계: 연결이 되는가 — ping

```bash
ping 192.168.0.1       # 게이트웨이(공유기)에 닿는가
ping 8.8.8.8           # 인터넷에 닿는가 (IP로 직접, DNS 없이)
ping example.com       # 도메인으로 (DNS까지 포함)
```

`ping`은 **ICMP echo**라는 작은 패킷을 보내고 응답이 오는 시간을 잰다.

| 결과 | 의미 |
|---|---|
| `time=14 ms` | 정상. 값이 지연(RTT) |
| `Request timed out` | 응답 없음(경로 문제, 서버 다운, **또는 ICMP를 막은 방화벽**) |
| `Unknown host` / `could not find host` | **DNS 문제** (IP로 ping은 되는데 도메인만 안 될 때) |
| `packet loss` 높음 | 회선·와이파이 품질 문제 |

핵심 전략: **게이트웨이 → 8.8.8.8 → 도메인** 순으로 ping해서 어디서 끊기는지 찾는다. 단, ping이 안 돼도 서버가 살아 있을 수 있다(많은 서버가 ICMP를 차단한다). ping은 판단의 **참고**일 뿐이다.

## 3단계: 어디서 느려지거나 끊기는가 — traceroute

```bash
traceroute example.com        # Linux, macOS
tracert example.com           # Windows
```

패킷이 목적지까지 거치는 **라우터를 하나씩** 보여 준다. 각 줄은 한 홉이고 그 구간까지의 지연이 나온다.

```text
 1  192.168.0.1     1.2 ms      ← 우리 집 공유기
 2  10.10.0.1       8.5 ms      ← 통신사
 3  * * *                       ← 응답 없음(해당 라우터가 응답을 막은 것일 수도 있다)
 4  203.0.113.1    32.0 ms
```

특정 홉부터 지연이 **갑자기 커지고 이후도 계속 크면** 그 구간이 병목이다. 중간에 `* * *`가 나오다가 이후 홉이 정상이면 단지 그 장비가 응답하지 않는 것이다.

## 4단계: 도메인이 풀리는가 — nslookup, dig

```bash
nslookup example.com            # IP가 나오는가
nslookup example.com 8.8.8.8    # 다른 DNS 서버로 물어보기 (내 DNS 서버 문제인지 구분)
dig example.com +short
```

내 DNS로는 안 풀리는데 `8.8.8.8`로는 풀리면 **내 DNS 서버(또는 설정) 문제**다. 방금 DNS를 바꿨다면 캐시가 원인일 수 있다([DNS 입문 글]({% post_url 2026-12-21-net-beginner-dns-basics %})).

## 5단계: 서버 포트가 열려 있는가

```bash
nc -vz example.com 443          # Linux, macOS: 포트 연결 테스트
Test-NetConnection example.com -Port 443    # Windows PowerShell
curl -v telnet://example.com:443            # 대안
```

| 결과 | 의미 |
|---|---|
| 연결 성공 | 서버가 그 포트에서 대기 중이고 길이 열려 있다 |
| **Connection refused** | 서버 컴퓨터에는 도달했지만 그 포트에서 대기하는 **프로그램이 없다**(서버 앱이 안 떠 있다) |
| **timeout** | 응답 자체가 없다 → **방화벽/보안 그룹**이 버리거나 경로 문제 |

이 구분이 실무에서 가장 유용하다. [방화벽 글]({% post_url 2026-12-21-net-beginner-firewall-proxy-vpn %})의 `refused`와 `timeout` 설명과 이어진다.

## 6단계: 애플리케이션이 응답하는가 — curl

```bash
curl -v https://example.com                 # 연결, TLS, 요청, 응답 헤더까지 과정 전체
curl -I https://example.com                 # 응답 헤더만
curl -o /dev/null -s -w "%{http_code} %{time_total}s\n" https://example.com
curl --max-time 5 https://example.com       # 5초 안에 응답이 없으면 포기
```

`curl -v` 출력에서 확인할 곳: `Connected to` (TCP 연결 성공), `SSL connection using TLSv1.3` (TLS 성공), `< HTTP/1.1 200 OK` (응답 상태). 어느 단계까지 진행됐는지로 원인을 가른다. 상태 코드의 의미는 [HTTP 입문 글]({% post_url 2026-12-21-net-beginner-http-basics %})을 참고한다.

## 7단계: 서버 안에서 확인 — ss

서버에 접속할 수 있다면 서버 쪽에서도 본다.

```bash
ss -tlnp                # 어떤 포트에서 어떤 프로세스가 대기 중인가
ss -tn state established '( dport = :443 or sport = :443 )'   # 연결된 세션
curl -v localhost:8080  # 서버 자신에게 요청해서 앱이 응답하는지
```

서버 안에서는 `curl localhost:8080`이 되는데 밖에서는 안 되면 **바인딩 주소**(`127.0.0.1`만 열었는지)나 방화벽 문제다([포트와 소켓 글]({% post_url 2026-12-21-net-beginner-port-socket %})).

## 진단 흐름 요약

```text
IP·게이트웨이 설정 정상?     ─ 아니오 → 1단계 (DHCP, 케이블, 와이파이)
게이트웨이 ping 됨?          ─ 아니오 → 내부 네트워크
8.8.8.8 ping 됨?            ─ 아니오 → 통신사/공유기 문제
도메인 nslookup 됨?         ─ 아니오 → DNS 문제
포트 연결 됨?               ─ refused → 서버 앱 미실행 / timeout → 방화벽
curl 응답 정상?             ─ 아니오 → 애플리케이션 문제(상태 코드, 로그 확인)
```

## 정리

- 아래 계층부터 **한 단계씩 확인**하면 원인을 빠르게 좁힌다.
- `ping`은 도달성과 지연, `traceroute`는 경로, `nslookup`은 DNS, `nc`는 포트, `curl`은 애플리케이션 응답을 본다.
- `Connection refused`(앱 없음)와 `timeout`(방화벽·경로)을 구분하는 것이 핵심이다.

## 스스로 점검 질문

1. `ping 8.8.8.8`은 되는데 `ping google.com`이 안 된다. 무엇이 문제인가?
2. ping이 실패해도 서버가 살아 있을 수 있는 이유는?
3. traceroute로 병목 구간을 찾는 방법과 `* * *`를 해석하는 주의점은?
4. `Connection refused`와 timeout의 차이는?
5. 서버 안에서는 `curl localhost:8080`이 되고 밖에서는 안 된다. 무엇을 확인하겠는가?

## 참고

- Linux man pages: `ping(8)`, `traceroute(8)`, `ss(8)`, `curl(1)`
- Kurose, Ross, Computer Networking: A Top-Down Approach
