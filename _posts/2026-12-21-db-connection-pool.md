---
layout: post
title: "DB 커넥션 풀: 풀이 필요한 이유, HikariCP 설정, 풀 크기 정하는 법과 고갈 증상"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--데이터베이스"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "데이터베이스"
tags: ["CS", "데이터베이스", "커넥션 풀", "HikariCP", "성능"]
---

DB 연결을 요청마다 새로 맺으면 느리고 DB도 못 버틴다. 그래서 연결을 미리 만들어 두고 빌려 쓰는 **커넥션 풀**을 쓴다. Spring Boot의 기본 풀인 HikariCP를 기준으로 원리와 설정, 크기 결정, 장애 증상을 정리한다.

## 풀이 필요한 이유

DB 연결은 비싸다. TCP 연결 수립([TCP 글]({% post_url 2026-12-21-tcp-connection-reliability %})), 인증, 필요하면 TLS 핸드셰이크, 서버 쪽 세션 자원 할당이 든다. DB 서버는 연결마다 메모리와 프로세스/스레드를 쓰므로 연결 수가 한없이 늘 수도 없다(MySQL의 `max_connections` 등 한계가 있다).

풀은 연결을 미리 열어 두고, 요청이 필요할 때 **빌려주고 반납받는다.**

```text
요청 스레드 ─ getConnection() → [풀: 사용 가능한 연결 N개] → 쿼리 → close()로 반납(실제로 닫히지 않음)
                   └─ 모두 사용 중이면 connectionTimeout까지 대기, 그 뒤 예외
```

코드에서 `connection.close()`나 try-with-resources로 닫는 것은 풀에 **반납**하는 것이다. 반납하지 않으면 **누수**가 되어 풀이 고갈된다. 트랜잭션 안에서 빌린 연결은 트랜잭션이 끝날 때까지 점유된다([트랜잭션 글]({% post_url 2026-10-30-spring-transaction %})).

## HikariCP 주요 설정

| 설정 | 의미 | 기본값(HikariCP) |
|------|------|-----------------|
| `maximumPoolSize` | 풀의 최대 연결 수 | 10 |
| `minimumIdle` | 유지할 유휴 연결 수 | `maximumPoolSize`와 같음 |
| `connectionTimeout` | 풀에서 연결을 얻으려 기다리는 최대 시간 | 30초 |
| `idleTimeout` | 유휴 연결을 닫기까지의 시간 | 10분 |
| `maxLifetime` | 연결의 최대 수명 | 30분 |

Spring Boot에서는 `spring.datasource.hikari.*` 속성으로 지정한다. 기본값은 HikariCP 버전에 따라 바뀔 수 있어 사용 버전의 문서로 확인한다. `maxLifetime`은 DB나 방화벽이 유휴 연결을 끊는 시간보다 **짧게** 두어, 끊긴 연결을 빌려 쓰는 오류를 피한다.

## 풀 크기는 클수록 좋은가

아니다. DB가 동시에 효율적으로 처리할 수 있는 쿼리 수는 CPU 코어와 디스크 특성으로 제한된다. 연결을 너무 많이 열면 DB 안에서 컨텍스트 스위칭과 락 경합만 늘고 오히려 느려진다([스케줄링 글]({% post_url 2026-12-21-os-cpu-scheduling %})).

HikariCP 문서(About Pool Sizing)가 소개하는 출발점 공식은 `연결 수 = (DB 서버 코어 수 × 2) + 유효 디스크 수`다. 정확한 값이 아니라 **작게 시작해서 측정으로 조정하라는 출발점**이다. 보통 예상보다 작은 풀이 더 잘 동작한다.

리틀의 법칙([지표 글]({% post_url 2026-12-21-latency-percentile-throughput-littles-law %}))으로 필요한 동시 연결 수를 추정할 수도 있다. 초당 쿼리 200건이고 평균 쿼리(연결 점유) 시간이 20ms면 평균 동시 사용 연결은 200 × 0.02 = **4개**다. 점유 시간이 길어지면(느린 쿼리, 트랜잭션 안의 외부 호출) 같은 부하에서 필요한 연결이 늘어난다.

서버 **인스턴스 수**도 곱해진다. 인스턴스 5대가 각각 풀 20이면 DB는 최대 100개 연결을 받는다.

## 풀 고갈의 증상과 원인

- 증상: `Connection is not available, request timed out after 30000ms` 같은 예외, 응답 시간 급증, 쿼리는 빠른데 API만 느림.
- 원인 후보
  1. **느린 쿼리** 하나가 연결을 오래 점유한다([실행 계획 글]({% post_url 2026-12-21-db-execution-plan-join %})).
  2. **트랜잭션 범위가 넓다**: 트랜잭션 안에서 외부 API 호출·파일 처리를 한다.
  3. **연결 누수**: 반납하지 않는 코드.
  4. 락 대기로 연결이 묶임([DB 락 글]({% post_url 2026-12-21-db-locks-gap-deadlock %})).
  5. 풀 크기가 부하 대비 너무 작다. 이 경우는 가장 마지막에 의심한다.

풀 크기를 늘리는 것은 근본 해결이 아닌 경우가 많다. 점유 시간을 줄이는 것이 먼저다. 확인에는 HikariCP의 메트릭(활성 연결, 대기 스레드, 획득 시간)을 [Micrometer와 Prometheus]({% post_url 2026-12-14-micrometer-prometheus-grafana-모니터링과-알림 %})로 보는 것이 좋다. `leakDetectionThreshold`를 설정하면 오래 반납되지 않은 연결의 스택 트레이스를 로그로 볼 수 있다.

가상 스레드를 쓰면 요청 수가 많아져도 연결 한도는 그대로이므로 풀 크기가 더 중요해진다([가상 스레드 글]({% post_url 2026-12-21-java-virtual-threads %})).

## 스스로 점검 질문

1. 커넥션 풀이 필요한 이유와 `close()`가 실제로 하는 일은?
2. 풀 크기를 크게 잡으면 오히려 느려질 수 있는 이유는?
3. 초당 300건, 평균 연결 점유 50ms일 때 평균 동시 연결 수는?
4. 풀 고갈 오류가 났을 때 풀 크기를 늘리기 전에 확인할 것들은?
5. `maxLifetime`을 DB·방화벽의 유휴 타임아웃보다 짧게 두는 이유는?

## 참고

- HikariCP: About Pool Sizing, Configuration (https://github.com/brettwooldridge/HikariCP)
- Spring Boot 문서: Data Access, Connection to a Production Database
- MySQL Reference Manual: max_connections
