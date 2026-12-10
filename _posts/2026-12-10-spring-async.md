---
layout: post
title: "Spring @Async 비동기 처리"
date: 2026-12-10 00:00:00 +0900
categories: [Backend]
section: "custom-backend--동시성-비동기"
section_parent: "backend"
section_parent_label: "Backend"
section_label: "동시성 / 비동기"
tags: [Spring, Async, ThreadPool, 비동기]
---

## 1. @Async란?

`@Async`는 메서드를 **호출한 스레드가 아닌 별도의 스레드에서 실행**하게 하는 Spring 어노테이션이다. 호출자는 결과를 기다리지 않고 바로 다음 코드를 실행한다.

```text
[동기]   요청 스레드: 주문 저장 → 메일 발송(3초) → 응답
[@Async] 요청 스레드: 주문 저장 → 응답
         별도 스레드:            └→ 메일 발송(3초)
```

응답과 무관한 작업(메일·알림 발송, 로그 적재, 외부 API 호출)을 분리해 응답 시간을 줄이는 데 쓴다.

## 2. 기본 사용법

### 활성화

```java
@Configuration
@EnableAsync
public class AsyncConfig { }
```

### 적용

```java
@Service
public class NotificationService {

    @Async
    public void sendMail(String to) {
        // 별도 스레드에서 실행된다
    }

    @Async
    public CompletableFuture<String> fetchProfile(Long id) {
        String result = externalApi.get(id);
        return CompletableFuture.completedFuture(result);
    }
}
```

| 반환 타입 | 의미 |
|-----------|------|
| `void` | 결과가 필요 없음. 예외는 호출자에게 전달되지 않음 |
| `CompletableFuture<T>` | 결과를 나중에 받거나 조합할 수 있음 |

## 3. 동작 원리: 프록시

`@Async`도 `@Transactional`처럼 **AOP 프록시**로 동작한다. 프록시가 호출을 가로채 `TaskExecutor`의 스레드에 작업을 넘긴다.

그래서 프록시를 거치지 않으면 비동기가 적용되지 않는다.

```java
@Service
public class OrderService {

    public void order() {
        this.sendMail();   // 자기 자신 호출 → 프록시를 안 거쳐 동기로 실행됨
    }

    @Async
    public void sendMail() { }
}
```

- 같은 클래스 내부 호출(`this.`)은 동기로 실행된다. 비동기 메서드를 **다른 빈으로 분리**해서 호출한다.
- `private` 메서드나 `final` 클래스에는 적용되지 않는다.

## 4. 스레드 풀 설정 (중요)

별도 설정이 없으면 Spring Boot는 기본 `applicationTaskExecutor`를 사용한다. 실무에서는 풀 크기를 직접 지정한다.

```java
@Configuration
@EnableAsync
public class AsyncConfig {

    @Bean(name = "mailExecutor")
    public Executor mailExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(5);
        executor.setMaxPoolSize(10);
        executor.setQueueCapacity(100);
        executor.setThreadNamePrefix("mail-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.CallerRunsPolicy());
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(30);
        executor.initialize();
        return executor;
    }
}
```

```java
@Async("mailExecutor")
public void sendMail(String to) { }
```

| 설정 | 의미 |
|------|------|
| corePoolSize | 항상 유지하는 스레드 수 |
| queueCapacity | core가 모두 사용 중일 때 대기하는 작업 수 |
| maxPoolSize | 큐가 가득 찼을 때 추가로 늘릴 수 있는 최대 스레드 수 |
| RejectedExecutionHandler | 큐와 max까지 가득 찼을 때의 처리 정책 |

스레드는 **core → 큐 → max** 순서로 늘어난다. 큐가 크면 max까지 가지 못하므로 주의한다.

`CallerRunsPolicy`는 거부된 작업을 호출 스레드가 직접 실행해 자연스럽게 속도를 늦춘다.

## 5. 예외 처리

`void` 반환 메서드의 예외는 호출자에게 전달되지 않는다. 별도 핸들러를 등록하지 않으면 로그만 남는다.

```java
@Configuration
@EnableAsync
public class AsyncConfig implements AsyncConfigurer {

    @Override
    public AsyncUncaughtExceptionHandler getAsyncUncaughtExceptionHandler() {
        return (ex, method, params) ->
            log.error("비동기 작업 실패: {}", method.getName(), ex);
    }
}
```

`CompletableFuture`를 반환하면 `exceptionally`, `handle`로 예외를 처리할 수 있다.

## 6. 주의할 점

- **트랜잭션이 분리된다**: 새 스레드에서 실행되므로 호출자의 트랜잭션이 전파되지 않는다. 커밋 전의 데이터를 비동기 스레드가 조회하지 못할 수 있어, 커밋 이후 실행이 필요하면 `@TransactionalEventListener(phase = AFTER_COMMIT)`와 함께 쓴다.
- **ThreadLocal이 전달되지 않는다**: `SecurityContext`, MDC(로그 추적 ID) 등은 새 스레드에 복사되지 않는다. `TaskDecorator`로 복사한다.
- **유실 가능성**: 서버가 종료되면 큐에 있던 작업이 사라진다. 반드시 실행되어야 하는 작업은 메시지 큐나 Outbox 패턴을 사용한다.
- **풀 고갈**: 느린 외부 호출에 풀을 모두 쓰면 다른 비동기 작업이 밀린다. 작업 종류별로 Executor를 분리한다.

## 7. 정리

| 항목 | 내용 |
|------|------|
| 목적 | 응답과 무관한 작업을 별도 스레드로 분리 |
| 필수 설정 | `@EnableAsync` + 직접 지정한 스레드 풀 |
| 동작 방식 | AOP 프록시, 자기 호출에는 적용 안 됨 |
| 예외 | void는 `AsyncUncaughtExceptionHandler`, Future는 `exceptionally` |
| 한계 | 트랜잭션·ThreadLocal 미전파, 서버 종료 시 작업 유실 |
