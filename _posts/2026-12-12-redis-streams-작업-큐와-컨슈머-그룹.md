---
layout: post
title: "Redis Streams로 작업 큐 만들기: 컨슈머 그룹, ACK, 재시도"
date: 2026-12-12 00:00:00 +0900
categories: [Database]
section: database-redis
tags: [Redis, Stream, 메시지 큐, 컨슈머 그룹, Lua]
---

Redis Streams는 Redis 5.0에 들어온 로그형 자료구조로, 메시지를 순서대로 쌓아 두고 여러 소비자가 나눠 읽을 수 있다. List나 Pub/Sub으로는 어려운 "읽었다고 확인해야 지워지는 큐"를 Redis만으로 만들 수 있어서, 가벼운 작업 큐가 필요할 때 자주 쓴다. 이 글에서는 Streams의 기본 개념과 컨슈머 그룹의 동작, 실패한 작업을 다시 처리하는 방법을 정리했다.

## 왜 List나 Pub/Sub으로는 부족한가

Redis로 큐를 만드는 방법은 크게 세 가지다.

| 방식 | 장점 | 한계 |
| --- | --- | --- |
| List (`LPUSH` / `BRPOP`) | 단순하고 빠르다 | 꺼내는 순간 목록에서 사라진다. 처리 중에 작업자가 죽으면 작업이 사라진다 |
| Pub/Sub | 실시간 전파가 쉽다 | 메시지를 저장하지 않는다. 구독자가 없을 때 보낸 메시지는 버려진다 |
| Streams | 저장, 확인(ACK), 재전달, 소비자 그룹을 지원한다 | 명령이 많고 개념을 익혀야 한다 |

작업 큐에서 가장 중요한 성질은 "처리를 끝내기 전에 작업자가 죽어도 작업을 잃지 않는 것"이다. List의 `BRPOP`은 꺼내자마자 지우기 때문에 이 성질을 만족하지 못한다. `BRPOPLPUSH`(현재는 `BLMOVE`)로 처리 중 목록에 옮겨 두는 방법도 있지만, 어떤 작업이 얼마나 오래 처리 중인지 알려면 직접 구현해야 한다. Streams는 이 기능을 기본으로 제공한다.

## Stream의 기본 구조

Stream은 ID가 붙은 항목(entry)의 추가 전용 목록이다. 항목 하나는 필드와 값의 쌍 여러 개로 이루어진다.

```text
jobs (stream)
 ├─ 1700000000000-0  { attemptId: "101", attempt: "1" }
 ├─ 1700000000005-0  { attemptId: "102", attempt: "1" }
 └─ 1700000000010-0  { attemptId: "103", attempt: "1" }
```

ID는 `밀리초 시간-순번` 형태다. `XADD`에서 `*`를 주면 Redis가 자동으로 만든다.

```text
XADD jobs * attemptId 101 attempt 1
"1700000000000-0"

XLEN jobs
(integer) 1

XRANGE jobs - +
1) 1) "1700000000000-0"
   2) 1) "attemptId"
      2) "101"
      3) "attempt"
      4) "1"
```

`XADD`는 항목을 끝에 붙이고, `XRANGE`는 범위를 읽는다. 읽어도 항목은 지워지지 않는다. 지우려면 `XDEL`을 쓰거나 `XTRIM`으로 길이를 제한해야 한다. 로그를 계속 쌓기만 하면 메모리가 늘어나므로 `XADD jobs MAXLEN ~ 10000 * ...`처럼 최대 길이를 두는 경우가 많다.

## 컨슈머 그룹

여러 작업자가 같은 Stream을 읽되 **같은 항목을 두 작업자가 받지 않게** 하려면 컨슈머 그룹을 만든다.

```text
XGROUP CREATE jobs scoring 0 MKSTREAM
OK
```

- `jobs`: 스트림 이름
- `scoring`: 그룹 이름
- `0`: 처음부터 읽겠다는 시작 위치. 지금부터 들어오는 것만 읽으려면 `$`를 쓴다
- `MKSTREAM`: 스트림이 없으면 같이 만든다

그룹이 이미 있으면 `BUSYGROUP` 오류가 나므로, 시작할 때 만들고 이 오류는 무시하는 코드를 흔히 쓴다.

작업자는 그룹에 자기 이름(consumer name)으로 참여해서 읽는다.

```text
XREADGROUP GROUP scoring worker-1 COUNT 1 BLOCK 5000 STREAMS jobs >
```

- `>`는 "이 그룹에 아직 전달한 적 없는 새 항목"을 뜻한다
- `BLOCK 5000`은 새 항목이 없으면 최대 5초 기다린다

그룹은 "어디까지 전달했는가"를 기억하고, 항목마다 "누구에게 전달했고 아직 ACK를 받지 못했는가"를 **PEL(Pending Entries List)** 에 기록한다.

```text
        ┌────────────── jobs stream ──────────────┐
        │ e1   e2   e3   e4   e5                   │
        └──────────────────────────────────────────┘
 group "scoring"
   last-delivered-id = e4
   PEL: e2 → worker-1 (처리 중), e3 → worker-2 (처리 중)
   e1 은 ACK 되어 PEL 에서 빠짐
```

작업을 끝내면 `XACK`로 알린다.

```text
XACK jobs scoring 1700000000005-0
(integer) 1
```

ACK하면 PEL에서 빠진다. 다만 스트림에는 항목이 남아 있으므로, 작업 큐로 쓸 때는 `XDEL`도 함께 해서 지우는 경우가 많다.

## 작업자가 죽었을 때: PEL로 복구하기

핵심은 ACK를 받지 못한 항목이 PEL에 남아 있다는 점이다. 작업자가 죽으면 그 항목은 계속 "처리 중"으로 남는다. 이를 확인하는 명령이 `XPENDING`이다.

```text
XPENDING jobs scoring - + 10
1) 1) "1700000000005-0"      # 항목 ID
   2) "worker-1"             # 받아 간 소비자
   3) (integer) 185000       # 마지막 전달 이후 경과 시간(ms)
   4) (integer) 1            # 전달 횟수
```

경과 시간이 너무 길면 작업자가 죽었다고 보고 다른 작업자에게 넘길 수 있다. 방법은 두 가지다.

1. `XCLAIM jobs scoring worker-2 60000 <id>`: 60초 넘게 멈춘 항목의 소유권을 `worker-2`로 가져온다
2. `XAUTOCLAIM`: 위 과정을 한 번에 훑어 가며 처리한다 (Redis 6.2 이상)

이렇게 하면 같은 작업이 한 번 이상 전달될 수 있다. 즉 Streams의 전달 보장은 **최소 한 번(at-least-once)** 이다. 그래서 작업은 두 번 실행되어도 결과가 같게(멱등하게) 만들거나, 중복 실행을 막는 표시를 따로 두어야 한다.

## Spring Data Redis로 쓰기

Spring Boot에서는 `StringRedisTemplate`의 `opsForStream()`으로 같은 일을 할 수 있다.

```java
StreamOperations<String, String, String> streams = redis.opsForStream();

// 그룹 만들기: 이미 있으면 BUSYGROUP 오류가 나므로 무시한다
try {
    streams.createGroup("jobs", ReadOffset.from("0"), "scoring");
} catch (DataAccessException e) {
    if (!String.valueOf(e.getMostSpecificCause().getMessage()).contains("BUSYGROUP")) throw e;
}

// 넣기
streams.add(StreamRecords.mapBacked(Map.of("attemptId", "101", "attempt", "1")).withStreamKey("jobs"));

// 꺼내기: 이 그룹이 아직 받지 않은 항목 1개, 최대 5초 대기
List<MapRecord<String, String, String>> records = streams.read(
        Consumer.from("scoring", "worker-1"),
        StreamReadOptions.empty().count(1).block(Duration.ofSeconds(5)),
        StreamOffset.create("jobs", ReadOffset.lastConsumed()));

// 끝났으면 확인
streams.acknowledge("jobs", "scoring", record.getId());
```

`ReadOffset.lastConsumed()`가 명령의 `>`에 해당한다. 블로킹 읽기를 쓸 때는 Redis 연결의 명령 시간 제한(`spring.data.redis.timeout`)이 블록 시간보다 길어야 한다. 그렇지 않으면 정상적인 대기도 시간 초과 오류로 끊긴다.

## 재시도와 실패 보관함 만들기

작업이 실패했을 때 바로 다시 넣으면 같은 오류가 반복된다. 보통은 "일정 시간 뒤에 다시 시도"와 "몇 번 실패하면 포기"를 둔다. Streams 하나로는 지연 전달이 없으므로 **정렬 집합(ZSET)** 을 보조로 쓴다.

```text
jobs   : 대기 + 처리 중 작업 (stream)
retry  : 다시 시도를 기다리는 작업 (zset, score = 다시 넣을 시각 ms)
dead   : 끝까지 실패한 작업 (stream, 최근 N건만 보관)
```

처리 흐름은 다음과 같다.

```text
성공       → XACK + XDEL
실패       → XACK + XDEL 하고 retry 에 ZADD (score = now + 지연)
주기 작업  → retry 에서 score <= now 인 것을 jobs 로 옮김
N번 실패   → dead 로 XADD
작업자 사망 → XPENDING 으로 오래 멈춘 것을 찾아 다시 jobs 로 넣음
```

지연 시간은 `30초 × 시도 횟수`처럼 시도마다 늘리면 일시적인 장애가 풀릴 시간을 벌 수 있다.

## 여러 명령은 Lua로 묶는다

위 흐름에는 "ACK하고, 다른 곳에 넣고, 지우는" 여러 명령이 이어진다. 이 사이에서 서버가 죽거나 연결이 끊기면 작업이 어디에도 없는 상태가 될 수 있다. Redis는 Lua 스크립트를 하나의 원자적 작업으로 실행하므로, 이동 단위를 스크립트로 묶는다.

```lua
-- KEYS[1]=retry zset, KEYS[2]=jobs stream
-- ARGV: member, readyAt, group, messageId
if redis.call('XACK', KEYS[2], ARGV[3], ARGV[4]) == 0 then return 0 end
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
redis.call('XDEL', KEYS[2], ARGV[4])
return 1
```

첫 줄의 `XACK` 결과가 0이면 "이미 다른 곳에서 처리한 항목"이라는 뜻이므로 아무것도 하지 않고 돌아간다. 이렇게 하면 여러 서버가 같은 항목을 동시에 복구하려 해도 **ACK에 성공한 한 곳만** 다음 단계를 진행한다. Spring에서는 `DefaultRedisScript`로 스크립트를 등록하고 `redis.execute(script, keys, args...)`로 실행한다.

## 중복 투입을 막는 표시

같은 작업이 큐에 두 번 들어가면 두 번 처리된다. 이를 막으려면 큐에 넣을 때 `SET key 1 NX EX 21600`으로 "이미 들어 있음" 표시를 먼저 남기고, 표시를 성공적으로 만든 경우에만 `XADD`한다. 이것도 두 명령을 하나의 Lua로 묶어야 안전하다. 표시에는 만료 시간(TTL)을 둬서, 처리가 끝나지 못하고 사라졌을 때 표시만 영원히 남는 일을 막는다.

## 자주 하는 실수

- **ACK를 잊는다.** PEL이 계속 커지고, 오래 지나면 복구 로직이 정상 작업까지 다시 돌린다
- **작업 시간이 복구 기준 시간보다 길다.** 아직 처리 중인 작업을 죽은 것으로 오해해 중복 실행한다. 오래 걸리는 작업은 중간에 `XCLAIM`을 자기 자신에게 걸어 경과 시간을 0으로 되돌리는 "생존 신호"를 보내야 한다
- **스트림이 끝없이 커진다.** 처리가 끝난 항목은 `XDEL`하거나 `XTRIM`으로 길이를 제한한다
- **Redis 재시작 때 작업을 잃는다.** Redis는 기본적으로 메모리 저장소다. 큐를 잃으면 안 된다면 AOF(`appendonly yes`) 같은 영속성 설정이 필요하다
- **소비자 이름이 매번 바뀐다.** 서버를 재시작할 때마다 새 이름을 쓰면 이전 이름의 PEL이 고아로 남는다. 복구 로직은 소비자 이름과 상관없이 그룹 전체의 PEL을 훑어야 한다

## 정리

- Stream은 ID가 붙은 추가 전용 로그이고, `XADD`로 넣고 `XRANGE`나 `XREADGROUP`으로 읽는다
- 컨슈머 그룹은 항목을 소비자들에게 나눠 주고, ACK 전까지 PEL에 기록해 둔다
- 작업자가 죽으면 PEL의 오래된 항목을 `XCLAIM`/`XAUTOCLAIM`으로 가져와 다시 처리한다. 전달 보장은 최소 한 번이라 작업은 멱등해야 한다
- 재시도 지연은 ZSET, 최종 실패는 별도 stream에 두고, 여러 명령이 이어지는 이동은 Lua로 원자적으로 묶는다
- 단순한 큐에는 충분하지만, 대규모 처리나 강한 내구성이 필요하면 Kafka 같은 전용 브로커를 검토한다
