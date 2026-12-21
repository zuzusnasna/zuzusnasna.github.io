---
layout: post
title: "시간 다루기: UTC와 타임존, Java의 Instant·LocalDateTime·ZonedDateTime, DB 저장 방식"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--백엔드-기초"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "백엔드 기초"
tags: ["CS", "시간", "타임존", "UTC", "java.time", "MySQL"]
---

시간 버그는 조용히 생긴다. 서버를 해외 리전으로 옮기면 하루가 어긋나고, 일광절약시간에 하루가 23시간이 되고, DB에 넣은 시각과 꺼낸 시각이 9시간 차이가 난다. 원인은 **"시각"과 "달력상의 날짜·시간"을 구분하지 않는 것**이다.

## 기본 개념

- **UTC**: 세계 표준 시각. 타임존의 기준이다. 한국(KST)은 UTC+9다.
- **Epoch time**: 1970-01-01T00:00:00Z부터 지난 시간(초 또는 밀리초). 타임존과 무관한 **하나의 순간**을 나타낸다.
- **타임존과 오프셋**: 오프셋(+09:00)은 UTC와의 고정 차이다. 타임존(`Asia/Seoul`, `America/New_York`)은 시기에 따라 오프셋이 바뀌는 규칙(일광절약시간 포함)의 묶음이다. 한국은 현재 일광절약시간을 쓰지 않지만 뉴욕은 쓴다.
- **ISO 8601** 형식: `2026-12-21T09:30:00+09:00`, `2026-12-21T00:30:00Z`(Z는 UTC). API 교환에 이 형식을 권장한다.

같은 순간이 서울에서는 `09:30+09:00`, UTC로는 `00:30Z`다. 값은 다르게 보이지만 같은 순간이다.

## Java의 java.time

| 클래스 | 의미 | 타임존 정보 |
|--------|------|------------|
| `Instant` | 타임라인 위의 한 순간(UTC 기준) | 없음(UTC로 해석) |
| `LocalDateTime` | 달력상 날짜+시간. **어느 순간인지 정해지지 않음** | 없음 |
| `LocalDate` | 날짜만(생일, 기념일) | 없음 |
| `OffsetDateTime` | 순간 + 오프셋 | 오프셋 |
| `ZonedDateTime` | 순간 + 타임존 규칙 | 타임존 |

`LocalDateTime`은 "2026-12-21 09:30"일 뿐이라, 어느 나라 기준인지 알 수 없다. 서로 다른 서버나 사용자 사이에서 **순간**을 주고받을 때 쓰면 위험하다.

```java
import java.time.*;

Instant now = Instant.now();                                     // 한 순간
ZonedDateTime seoul = now.atZone(ZoneId.of("Asia/Seoul"));       // 서울 시각으로 보기
ZonedDateTime ny = now.atZone(ZoneId.of("America/New_York"));    // 같은 순간, 뉴욕 시각
System.out.println(seoul + " / " + ny);
System.out.println(Duration.between(now, now.plusSeconds(90)));  // PT1M30S
```

- 기간은 `Duration`(시간 기반), `Period`(날짜 기반)로 구분한다. "한 달 뒤"는 달마다 길이가 달라 `Duration`이 아니라 날짜 연산을 쓴다.
- 구식 `java.util.Date`, `Calendar`, `SimpleDateFormat`은 쓰지 않는다(가변이고 스레드 안전하지 않다).
- 서버 코드에서 `LocalDateTime.now()`는 서버의 기본 타임존에 의존한다. 테스트를 위해 `Clock`을 주입받으면 시간을 고정할 수 있다.

## 저장과 교환 원칙

1. **서버·DB에는 순간을 UTC로 저장**하고, 화면에 보일 때 사용자의 타임존으로 변환한다.
2. API에서는 ISO 8601에 오프셋(또는 Z)을 포함해 주고받는다.
3. "예약일", "생일"처럼 **달력상의 값**이고 순간이 아닌 것은 `LocalDate`/`LocalDateTime`으로 저장한다. 이때 어느 타임존 기준인지 별도로 정한다(예: 매장의 타임존).
4. "매일 자정에 실행"은 어느 타임존의 자정인지 명시한다(Spring의 `@Scheduled`는 `zone` 속성으로 cron의 타임존을 지정할 수 있다. 스케줄러 운영은 [ShedLock 글]({% post_url 2026-12-13-shedlock-스케줄러-중복-실행-방지 %})을 참고한다).

## MySQL의 두 시간 타입

- `DATETIME`: 입력한 값을 **그대로** 저장하고 읽는다. 타임존 변환을 하지 않는다.
- `TIMESTAMP`: 저장 시 세션 타임존 값을 UTC로 바꿔 저장하고, 읽을 때 세션 타임존으로 다시 바꾼다. 범위가 **2038-01-19까지**다(32비트 초 기반, 2038년 문제). 세션 타임존 설정이 다르면 같은 행이 다른 값으로 보인다.

어느 쪽을 쓰든 **애플리케이션의 JVM 타임존, JDBC 연결의 타임존 설정, DB 세션 타임존**이 일치해야 한다. 서버를 옮긴 뒤 9시간 어긋나는 사고의 단골 원인이다.

## 시계의 한계

- 분산 환경에서 서버 시계는 서로 어긋난다(NTP로 동기화해도 완벽하지 않다). 이벤트의 순서를 시각으로 판단하지 말고, 순서가 중요하면 DB의 시퀀스나 로그 순서를 쓴다([분산 시스템 글]({% post_url 2026-12-21-distributed-cap-consistency %})).
- **경과 시간**을 잴 때는 벽시계(`System.currentTimeMillis`, `Instant.now`)가 아니라 **단조 시계**(`System.nanoTime`)를 쓴다. 벽시계는 NTP 조정으로 뒤로 갈 수 있다.
- 토큰 만료, 서명 검증의 타임스탬프([HMAC 글]({% post_url 2026-12-12-hmac-서명-검증과-리플레이-공격-방어 %}))는 시계 오차를 허용하는 범위를 정한다.

## 스스로 점검 질문

1. 오프셋과 타임존의 차이는? 일광절약시간은 어느 쪽에서 표현되는가?
2. `Instant`와 `LocalDateTime`의 차이와, 서버 간에 순간을 주고받을 때 `LocalDateTime`이 위험한 이유는?
3. 시각을 UTC로 저장하고 사용자 타임존으로 변환해 보여 주는 이유는?
4. MySQL `DATETIME`과 `TIMESTAMP`의 동작 차이와 `TIMESTAMP`의 범위 제한은?
5. 경과 시간을 잴 때 `System.nanoTime`을 쓰는 이유는?

## 참고

- Oracle Java 문서: java.time 패키지 (Date Time 튜토리얼)
- MySQL Reference Manual: The DATE, DATETIME, and TIMESTAMP Types, MySQL Server Time Zone Support
- ISO 8601, RFC 3339
