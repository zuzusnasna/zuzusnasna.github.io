---
layout: post
title: "분산 락(Distributed Lock)과 Redisson"
date: 2026-12-10 00:00:00 +0900
categories: [Backend]
section: "custom-backend--동시성-비동기"
section_parent: "backend"
section_parent_label: "Backend"
section_label: "동시성 / 비동기"
tags: [분산 락, Redis, Redisson, 동시성]
---

## 1. 분산 락이 필요한 이유

`synchronized`나 `ReentrantLock`은 **하나의 JVM 안에서만** 동작한다. 서버가 여러 대이면 각 서버가 서로의 락을 알지 못해 동시성 문제가 그대로 발생한다.

```text
서버 A: 재고 조회(10) → 1 감소 → 저장(9)
서버 B: 재고 조회(10) → 1 감소 → 저장(9)   ← 두 번 팔렸는데 재고는 9
```

여러 서버·프로세스가 공유하는 **외부 저장소(Redis, DB 등)에 락을 두어** 한 번에 하나만 임계 영역에 들어가게 하는 것이 분산 락이다.

## 2. 구현 방식 비교

| 방식 | 특징 |
|------|------|
| DB 비관적 락 (`SELECT ... FOR UPDATE`) | 별도 인프라가 필요 없음. DB 커넥션을 오래 점유하고 부하가 DB에 집중됨 |
| DB 낙관적 락 (`@Version`) | 충돌이 적을 때 적합. 충돌 시 재시도 로직을 직접 구현해야 함 |
| MySQL Named Lock | `GET_LOCK`으로 간단히 구현. 커넥션 풀 관리에 주의 |
| Redis (Lettuce 스핀 락) | 구현이 간단하지만 락 획득을 반복 요청(polling)해 Redis에 부하 |
| Redis (Redisson) | Pub/Sub 기반 대기, 만료·재진입·자동 연장 지원 |
| ZooKeeper | 신뢰성이 높지만 별도 클러스터 운영 부담 |

## 3. Redis 락의 기본 원리

```text
SET lock:stock:1 <고유값> NX PX 10000
```

- `NX`: 키가 없을 때만 저장 → 먼저 저장한 쪽이 락을 획득
- `PX 10000`: 10초 후 자동 만료 → 서버가 죽어도 락이 영원히 남지 않음
- 고유값: 락을 건 주체를 식별. 해제할 때 **내 락인지 확인**하기 위함

해제는 "값이 내 것이면 삭제"를 원자적으로 해야 하므로 Lua 스크립트를 쓴다. 직접 구현하면 놓치기 쉬워 보통 Redisson을 사용한다.

## 4. Redisson으로 구현

### 의존성

```gradle
implementation 'org.redisson:redisson-spring-boot-starter:3.27.0'
```

### 사용 예

```java
@Service
@RequiredArgsConstructor
public class StockFacade {

    private final RedissonClient redissonClient;
    private final StockService stockService;

    public void decrease(Long productId) {
        RLock lock = redissonClient.getLock("lock:stock:" + productId);

        boolean acquired = false;
        try {
            acquired = lock.tryLock(5, 3, TimeUnit.SECONDS);
            if (!acquired) {
                throw new IllegalStateException("잠시 후 다시 시도해주세요.");
            }
            stockService.decrease(productId);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("락 대기 중 인터럽트", e);
        } finally {
            if (acquired && lock.isHeldByCurrentThread()) {
                lock.unlock();
            }
        }
    }
}
```

| 파라미터 | 의미 |
|----------|------|
| waitTime (5초) | 락을 얻기 위해 최대 대기하는 시간 |
| leaseTime (3초) | 락을 잡고 있을 수 있는 시간. 지나면 자동 해제 |

`leaseTime`을 생략하면 Redisson의 **워치독(Watchdog)** 이 작업이 끝날 때까지 만료 시간을 자동으로 연장한다.

## 5. 트랜잭션과 락의 순서 (가장 흔한 실수)

락 획득·해제는 **트랜잭션 바깥**에서 해야 한다.

```text
[잘못된 순서]
트랜잭션 시작 → 락 획득 → 로직 → 락 해제 → 트랜잭션 커밋
                                  ↑ 이 시점에 다른 서버가 락을 얻어 커밋 전 데이터를 읽음
[올바른 순서]
락 획득 → 트랜잭션 시작 → 로직 → 커밋 → 락 해제
```

그래서 위 예제처럼 락을 다루는 **Facade 클래스**와 트랜잭션을 가진 **Service 클래스**를 분리한다.

## 6. 어노테이션으로 분리하기 (AOP)

락 코드가 비즈니스 로직에 섞이지 않도록 커스텀 어노테이션과 AOP로 분리할 수 있다.

```java
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface DistributedLock {
    String key();
    long waitTime() default 5L;
    long leaseTime() default 3L;
}
```

AOP에서 `key`를 SpEL로 해석해 락을 걸고, 트랜잭션보다 먼저 실행되도록 `@Order(Ordered.HIGHEST_PRECEDENCE)`를 지정하거나 트랜잭션을 `REQUIRES_NEW`로 분리한다.

## 7. 주의할 점

- **락 키는 대상 단위로**: 전체에 하나의 키를 쓰면 불필요하게 직렬화된다. `lock:stock:{상품ID}`처럼 세분화한다.
- **leaseTime 초과**: 작업이 leaseTime보다 길어지면 락이 먼저 풀려 동시 실행된다. 작업 시간을 고려해 설정하거나 워치독을 사용한다.
- **Redis 장애**: 단일 Redis가 죽으면 락을 얻을 수 없다. 장애 시 동작(실패 처리 또는 DB 락 대체)을 정해 둔다.
- **최후의 방어선은 DB**: 락이 풀리는 극단적인 경우를 대비해 유니크 제약이나 `@Version` 같은 DB 수준 정합성 장치를 함께 둔다.
- **락이 항상 정답은 아니다**: 단일 쿼리로 해결되면(`UPDATE stock SET qty = qty - 1 WHERE qty > 0`) 락 없이 DB의 원자성만 써도 된다.

## 8. 정리

| 항목 | 내용 |
|------|------|
| 목적 | 여러 서버 간 임계 영역을 한 번에 하나만 실행 |
| Redis 락 원리 | `SET NX PX` + 고유값 확인 후 해제 |
| 권장 구현 | Redisson (`tryLock`, 워치독, Pub/Sub 대기) |
| 핵심 규칙 | 락 획득 → 트랜잭션 → 커밋 → 락 해제 순서 |
| 보완책 | DB 제약·낙관적 락, Redis 장애 대비 |
