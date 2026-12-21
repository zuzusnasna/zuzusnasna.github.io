---
layout: post
title: "Java 21 가상 스레드: 플랫폼 스레드와의 차이, 동작 원리, 쓸 때 주의할 점"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "Java", "가상 스레드", "동시성", "Project Loom"]
---

[프로세스와 스레드 글]({% post_url 2026-12-21-process-thread-context-switch-syscall %})에서 요청마다 OS 스레드를 쓰면 스레드 수가 한계가 된다고 했다. [I/O 모델 글]({% post_url 2026-12-21-io-models-select-poll-epoll %})의 이벤트 루프는 이를 해결하지만 코드가 콜백·리액티브 스타일로 바뀐다. Java 21에서 정식 기능이 된 **가상 스레드**는 "동기 스타일 코드를 그대로 쓰면서 블로킹 대기 비용을 줄이는" 방법이다.

## 플랫폼 스레드의 한계

기존 `Thread`(플랫폼 스레드)는 OS 스레드와 1:1이다. 스레드마다 스택 메모리를 예약하고 OS 스케줄러가 관리하므로 만들 수 있는 수가 수천 개 수준으로 제한되고, 블로킹 I/O를 기다리는 동안에도 OS 스레드 하나를 점유한다. 그래서 스레드 **풀**로 개수를 제한해 쓴다([ExecutorService 글]({% post_url 2026-10-30-java-executor-completablefuture %})).

## 가상 스레드

가상 스레드는 JVM이 관리하는 **가벼운 스레드**다. 소수의 플랫폼 스레드(**캐리어 스레드**) 위에서 JVM이 번갈아 실행한다.

```text
가상 스레드 수만 개  ──JVM 스케줄러──→  캐리어(플랫폼) 스레드 몇 개 ──→ OS 스레드
```

- 가상 스레드가 블로킹 I/O(소켓 읽기, `Thread.sleep`, `BlockingQueue`, 락 대기 등 JDK가 지원하는 블로킹 지점)를 만나면 JVM이 그 가상 스레드를 캐리어에서 **내리고**(unmount) 다른 가상 스레드를 올린다. 대기 중에는 OS 스레드를 쓰지 않는다. 데이터가 준비되면 다시 올려 이어서 실행한다. 내부적으로는 [epoll 같은 멀티플렉싱]({% post_url 2026-12-21-io-models-select-poll-epoll %})을 쓰는 구조다.
- 스택은 힙의 객체로 저장되고 필요한 만큼만 쓴다. 수십만 개를 만들어도 부담이 작다.

```java
// 요청(작업)마다 가상 스레드 하나
try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
    for (int i = 0; i < 10_000; i++) {
        int id = i;
        executor.submit(() -> {
            Thread.sleep(1000);       // 블로킹이어도 OS 스레드를 점유하지 않음
            return id;
        });
    }
}   // close()가 제출한 작업의 완료를 기다림

Thread vt = Thread.ofVirtual().start(() -> System.out.println("hello"));
```

Spring Boot 3.2 이상에서는 `spring.threads.virtual.enabled=true` 설정으로 요청 처리에 가상 스레드를 쓸 수 있다(사용 중인 버전의 문서로 확인).

## 쓰는 방법과 주의점

- **풀링하지 않는다.** 가상 스레드는 싸게 만들어 쓰고 버리는 것이다. 개수 제한이 필요하면 스레드 풀이 아니라 `Semaphore` 같은 **동시 실행 수 제한**을 쓴다. DB 커넥션, 외부 API 호출처럼 한계가 있는 자원은 여전히 병목이므로 제한이 필요하다([커넥션 풀 글]({% post_url 2026-12-21-db-connection-pool %})).
- **CPU 중심 작업에는 이득이 없다.** 이득은 "대기가 많은" 작업(I/O 중심 서버)에서 나온다. 코어보다 많은 가상 스레드가 계산을 해도 코어 수 이상 빨라지지 않는다.
- **핀닝(pinning)**: 특정 상황에서는 가상 스레드가 캐리어에 **고정**되어 블로킹 중에도 캐리어를 놓지 못한다. Java 21에서는 `synchronized` 블록 안에서 블로킹하거나 네이티브 호출 중일 때가 대표적이다. JDK 이후 버전에서 `synchronized` 관련 핀닝은 개선되고 있으므로 사용 JDK 버전의 문서로 확인한다. 긴 블로킹이 있는 임계 구역에는 `ReentrantLock`을 쓰는 것이 안전하다([synchronized와 Lock 글]({% post_url 2026-10-30-java-concurrency-synchronization %})).
- **ThreadLocal**을 쓰는 코드는 가상 스레드 수가 많아지면 메모리 부담이 커질 수 있다([ThreadLocal 글]({% post_url 2026-10-30-java-concurrency-threadlocal %})).
- 가상 스레드는 이론상 **스레드 수 한계를 없애는 것이지**, 다운스트림 서비스의 처리 한계를 늘려 주지는 않는다. 동시 요청이 크게 늘어 DB나 외부 API가 먼저 무너질 수 있다.

## 다른 모델과 비교

| 모델 | 코드 스타일 | 대기 비용 | 비고 |
|------|------------|----------|------|
| 플랫폼 스레드 풀 | 동기 | 대기 중 OS 스레드 점유 | 풀 크기가 처리량 한계 |
| 이벤트 루프(Netty, WebFlux) | 비동기·리액티브 | 낮음 | 코드가 복잡, 블로킹 호출 금지 |
| 가상 스레드 | 동기 | 낮음 | 기존 블로킹 코드를 재사용, 핀닝과 자원 한계 주의 |

[WebFlux 글]({% post_url 2026-11-03-Spring-WebFlux의-동작-원리와-실습 %})의 리액티브 모델과 달리 코드 스타일을 바꾸지 않고도 높은 동시성을 노릴 수 있다는 점이 핵심이다. 실제 이득은 워크로드와 설정에 따라 다르므로 [부하 테스트]({% post_url 2026-10-30-k6-load-testing %})로 측정해 판단해야 한다.

## 스스로 점검 질문

1. 가상 스레드와 플랫폼 스레드의 차이는? 캐리어 스레드란 무엇인가?
2. 가상 스레드가 블로킹 I/O 중에 OS 스레드를 점유하지 않는 원리는?
3. 가상 스레드를 풀에 담아 재사용하지 않는 이유는?
4. 핀닝이 무엇이고 Java 21에서 어떤 경우에 생기는가?
5. 가상 스레드를 도입해도 DB 커넥션 한도가 병목인 서비스가 빨라지지 않을 수 있는 이유는?

## 참고

- JEP 444: Virtual Threads, JEP 491: Synchronize Virtual Threads without Pinning
- Oracle Java 21 문서: Virtual Threads
- Spring Boot 문서: Virtual threads
