---
layout: post
title: "메시지 전달 보장: at-most-once, at-least-once, exactly-once와 중복·순서 처리"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--분산-시스템"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "분산 시스템"
tags: ["CS", "분산 시스템", "메시지 큐", "Kafka", "멱등성", "exactly-once"]
---

메시지 큐를 쓰면 "메시지가 정확히 한 번 처리되는가"가 가장 먼저 나오는 질문이다. 네트워크와 프로세스는 언제든 실패하므로, 보내는 쪽과 받는 쪽이 **무엇을 포기하고 무엇을 보장하는지**를 구분해야 한다.

## 세 가지 전달 보장

| 보장 | 의미 | 실패 시 |
|---|---|---|
| at-most-once | 최대 한 번 | 메시지가 **유실**될 수 있다. 중복은 없다 |
| at-least-once | 최소 한 번 | 메시지가 **중복**될 수 있다. 유실은 없다 |
| exactly-once | 정확히 한 번 | 유실도 중복도 없는 것처럼 동작한다 |

### 왜 at-least-once가 기본인가

소비자가 메시지를 처리하고 **확인(ack)을 보내기 전에 죽으면**, 브로커는 처리 여부를 알 수 없어 다시 보낸다. 반대로 처리 전에 먼저 ack를 보내면, 처리 중 죽었을 때 메시지는 사라진다(at-most-once).

```text
at-least-once:  수신 → 처리 → ack      (ack 전에 죽으면 재전달 → 중복)
at-most-once:   수신 → ack  → 처리     (처리 전에 죽으면 유실)
```

유실이 허용되지 않는 업무에서는 at-least-once를 택하고 **중복을 소비자가 견디게** 만든다.

## exactly-once는 어떻게 가능한가

두 시스템 사이의 네트워크 전달만으로 정확히 한 번을 보장하는 것은 이론적으로 불가능하다(두 장군 문제). 현실의 "exactly-once"는 다음의 조합이다.

- **멱등한 처리**: 같은 메시지를 여러 번 처리해도 결과가 한 번 처리한 것과 같다. 소비자 쪽에서 가장 현실적인 방법이다.
- **트랜잭션 범위 안의 정확히 한 번**: Kafka의 멱등 프로듀서와 트랜잭션은 Kafka 안에서 "읽기 → 처리 → 쓰기"를 원자적으로 묶어, 결과적으로 정확히 한 번 반영되게 한다. 외부 DB나 API 호출까지 자동으로 보장하지는 않는다.
- 즉 exactly-once는 **"at-least-once 전달 + 멱등 처리"의 효과**로 이해하면 안전하다.

## 멱등 소비자 구현

```java
@Transactional
public void handle(PaymentEvent event) {
    // processed_event 테이블에 event_id 유니크 제약을 둔다
    if (!processedEventRepository.insertIfAbsent(event.id())) {
        return;                      // 이미 처리한 메시지: 건너뛴다
    }
    paymentService.apply(event);     // 비즈니스 처리와 같은 트랜잭션
}
```

- 메시지에 **고유 ID**를 넣고, 처리 기록과 비즈니스 변경을 **같은 DB 트랜잭션**에 묶는다. 처리와 기록이 따로 놀면 틈에서 다시 중복이나 유실이 생긴다.
- 처리 결과가 "값을 덮어쓰기"(`balance = 100`)면 자연스럽게 멱등이고, "더하기"(`balance += 10`)면 별도 장치가 필요하다. 설계 방법은 [멱등성 글]({% post_url 2026-10-31-spring-rest-idempotency %})에 있다.
- 발행 쪽의 유실은 [Transactional Outbox]({% post_url 2026-10-30-transactional-outbox %})로 막는다.

## 순서

- 한 큐라도 소비자가 여러 개이거나 재시도가 끼면 순서가 섞인다.
- Kafka는 **파티션 안에서만** 순서를 보장한다. 같은 대상(예: 같은 주문 ID)의 메시지를 **같은 키**로 보내 같은 파티션에 모은다. 병렬성은 파티션 수로 얻는다.
- 순서가 중요하면 메시지에 버전·시퀀스 번호를 넣어, 이미 처리한 버전 이하는 버린다.

## 실패한 메시지 다루기

- **재시도**: 일시적 오류는 간격을 늘리며(백오프) 재시도한다([장애 전파 글]({% post_url 2026-12-21-backend-timeout-retry-circuit-breaker %}) 참고).
- **DLQ(Dead Letter Queue)**: 계속 실패하는 메시지(예: 형식이 잘못된 메시지, 일명 poison message)가 큐를 막지 않게 별도 큐로 옮겨 나중에 분석한다.
- 소비 지연(lag)을 모니터링한다. 처리 속도보다 유입이 빠르면 지연이 쌓인다.

## 선택 기준

- 유실되어도 되는 로그·메트릭: at-most-once나 느슨한 전달.
- 대부분의 업무 이벤트: **at-least-once + 멱등 소비자**.
- 브로커 종류별 차이(Redis Pub/Sub은 저장하지 않아 구독자가 없으면 유실, Kafka는 로그를 보관)는 [Kafka와 Redis Pub/Sub 비교 글]({% post_url 2026-10-30-kafka-vs-redis-pubsub %})에 있다.

## 스스로 점검 질문

1. at-least-once에서 중복이 생기는 시점은 정확히 언제인가?
2. exactly-once를 "전달 보장"만으로 달성하기 어려운 이유는? 현실에서는 무엇의 조합인가?
3. 멱등 소비자에서 처리 기록과 비즈니스 변경을 같은 트랜잭션에 묶는 이유는?
4. Kafka에서 같은 주문의 메시지 순서를 보장하려면 어떻게 하는가?
5. DLQ는 어떤 문제를 막는가?

## 참고

- Kafka 공식 문서: Message Delivery Semantics
- Kleppmann, Designing Data-Intensive Applications (스트림 처리, 멱등성)
