---
layout: post
title: "[OS 입문 17] 교착 상태를 이야기로 이해하기: 네 가지 조건, 발생 코드, 예방과 탐지"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "입문", "교착 상태", "데드락", "락 순서"]
---

[뮤텍스와 세마포어 글]({% post_url 2026-12-21-os-beginner-mutex-semaphore %})에서 락을 쓰면 데드락 위험이 생긴다고 했다. 이 글은 이야기와 코드로 데드락을 직접 만들어 보고, 왜 막히는지, 어떻게 피하는지 정리한다. 이론 쪽은 [동기화와 교착 상태 글]({% post_url 2026-12-21-os-synchronization-deadlock %})과 이어진다.

## 이야기: 좁은 골목의 두 자동차

외길 골목 양쪽에서 두 차가 들어와 마주쳤다. 각자 상대가 비켜 주기를 기다린다. 아무도 후진하지 않으면 **영원히 아무도 움직이지 못한다.** 이것이 교착 상태(deadlock)다. 프로그램에서는 두 스레드가 서로가 가진 락을 기다리는 모습이다.

## 코드로 만들어 보기

```java
Object lockA = new Object();
Object lockB = new Object();

Thread t1 = new Thread(() -> {
    synchronized (lockA) {            // 1. A를 잡는다
        sleep(100);
        synchronized (lockB) {        // 3. B를 기다린다 (t2가 쥐고 있다)
            System.out.println("t1 done");
        }
    }
});

Thread t2 = new Thread(() -> {
    synchronized (lockB) {            // 2. B를 잡는다
        sleep(100);
        synchronized (lockA) {        // 4. A를 기다린다 (t1이 쥐고 있다)
            System.out.println("t2 done");
        }
    }
});
t1.start(); t2.start();               // 둘 다 영원히 끝나지 않는다
```

```text
t1: A 보유 ─ B 대기 ─┐
                     ├─ 서로 기다림 → 영원히 멈춤
t2: B 보유 ─ A 대기 ─┘
```

특징: **에러도 예외도 없이 그냥 멈춘다.** CPU 사용률은 낮고 요청이 쌓이며 응답이 없다. 재현이 타이밍에 달려서 개발 환경에서는 잘 안 나고 운영에서 터지기 쉽다.

## 발생 조건 네 가지

데드락은 아래 **네 조건이 모두** 성립할 때만 생긴다. 하나라도 깨면 막을 수 있다.

| 조건 | 뜻 | 위 코드에서 |
|---|---|---|
| **상호 배제** | 자원을 한 번에 한 스레드만 쓴다 | `synchronized`는 한 스레드만 |
| **점유와 대기** | 자원을 쥔 채 다른 자원을 기다린다 | A를 쥔 채 B를 기다림 |
| **비선점** | 쥔 자원을 강제로 뺏을 수 없다 | 락은 스스로 풀 때만 풀림 |
| **순환 대기** | 기다리는 관계가 원을 이룬다 | t1→B(t2 보유), t2→A(t1 보유) |

## 예방: 한 조건을 깬다

### 1. 락 순서를 통일한다 (순환 대기 제거) — 가장 현실적

모든 스레드가 **항상 A를 먼저, B를 나중에** 잡으면 원이 생길 수 없다.

```java
// 모든 곳에서 lockA → lockB 순서
synchronized (lockA) {
    synchronized (lockB) { ... }
}
```

계좌 이체(`from`→`to`)처럼 순서가 호출마다 달라지는 경우는 **계좌 ID가 작은 쪽을 먼저 잠그는** 규칙을 만든다.

```java
Account first  = from.id() < to.id() ? from : to;
Account second = from.id() < to.id() ? to : from;
synchronized (first) { synchronized (second) { transfer(from, to, amount); } }
```

### 2. 타임아웃을 둔다 (점유와 대기, 비선점 완화)

```java
if (lockA.tryLock(1, TimeUnit.SECONDS)) {
    try {
        if (lockB.tryLock(1, TimeUnit.SECONDS)) {
            try { /* 작업 */ } finally { lockB.unlock(); }
        } else { /* 실패: 가진 락을 놓고 나중에 재시도 */ }
    } finally { lockA.unlock(); }
}
```

`synchronized`는 타임아웃이 없고, `ReentrantLock.tryLock`은 있다. 무한정 기다리지 않으므로 멈춤이 오류와 재시도로 바뀐다.

### 3. 락을 아예 줄인다

- 락 범위를 **짧게** 하고, 락을 쥔 채 외부 호출(DB, 네트워크)을 하지 않는다.
- 한 번에 필요한 자원을 **한꺼번에** 요청하거나, 락이 필요 없는 구조(불변 객체, 원자적 연산, 메시지 전달)로 바꾼다.

## 탐지와 복구

실행 중에 멈췄다면 **스레드 덤프**로 확인한다.

```bash
jstack <PID>        # 스레드 덤프. 끝부분에 "Found one Java-level deadlock"을 알려 준다
jcmd <PID> Thread.print
```

덤프에는 어느 스레드가 어떤 락을 쥐고 어떤 락을 기다리는지 나온다. 원인을 찾으면 코드를 고치고, 급하면 프로세스를 재시작한다. 모니터링에서 "응답 없음 + CPU 낮음 + 스레드 수 증가"가 의심 신호다.

## DB에서도 생긴다

두 트랜잭션이 서로가 잠근 행을 기다리면 **DB 데드락**이다. DB는 대부분 이를 **자동으로 탐지해 한 트랜잭션을 롤백**한다(애플리케이션은 `Deadlock found` 오류를 받는다). 대응은 같다. 행을 접근하는 **순서를 통일**하고 트랜잭션을 짧게 유지하며, 오류가 나면 재시도한다([DB 락 글]({% post_url 2026-12-21-db-locks-gap-deadlock %})).

## 비슷하지만 다른 문제

- **기아(starvation)**: 계속 순서에서 밀려 영원히 실행되지 못함(예: 우선순위가 낮아서). 데드락과 달리 시스템은 계속 움직인다.
- **라이브락**: 서로 양보하다가 둘 다 진행하지 못함(복도에서 마주 보고 같은 방향으로 계속 비키는 상황).

## 정리

- 데드락은 상호 배제, 점유와 대기, 비선점, 순환 대기가 **모두** 성립할 때 생긴다.
- 실무 예방책은 **락 순서 통일**, **타임아웃**, **락 범위 축소**다.
- 에러 없이 멈추므로 스레드 덤프(`jstack`)로 진단한다.

## 스스로 점검 질문

1. 데드락의 네 가지 조건을 말해 보라.
2. 위 코드에서 데드락이 생기는 이유를 락 보유·대기 관계로 설명해 보라.
3. 락 순서를 통일하면 어떤 조건이 깨지는가?
4. `tryLock`의 타임아웃이 데드락 대응에 도움이 되는 이유는?
5. 데드락과 기아의 차이는?

## 참고

- Silberschatz 외, Operating System Concepts (교착 상태 장)
- Brian Goetz 외, Java Concurrency in Practice (활성 문제 피하기)
