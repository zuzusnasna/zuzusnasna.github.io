---
layout: post
title: "캐시 정책: LRU·LFU 교체, Cache-Aside와 쓰기 전략, 캐시 스탬피드"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--컴퓨터-구조"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "컴퓨터 구조"
tags: ["CS", "캐시", "LRU", "LFU", "Redis", "Cache-Aside"]
---

캐시는 용량이 작으므로 가득 차면 **무엇을 내보낼지** 정해야 하고, 원본과 값이 어긋날 수 있으므로 **언제 갱신할지**도 정해야 한다. [메모리 계층 글]({% post_url 2026-12-21-arch-memory-hierarchy-locality %})에서 본 캐시 개념을 정책 관점에서 정리한다.

## 교체 정책

- **FIFO**: 먼저 들어온 것부터 내보낸다. 단순하지만 자주 쓰는 항목도 내쫓는다.
- **LRU(Least Recently Used)**: 가장 오래 쓰지 않은 항목을 내보낸다. 최근에 쓴 것이 곧 다시 쓰인다는 **시간 지역성**을 가정한다.
- **LFU(Least Frequently Used)**: 사용 횟수가 가장 적은 항목을 내보낸다. 인기 있는 항목을 오래 유지하지만 과거에 인기였던 항목이 남아 있을 수 있다(오래된 빈도 보정이 필요).
- **TTL**: 정책과 별개로 만료 시간이 지나면 지운다. 원본이 바뀌는 데이터의 허용 불일치 시간을 정한다.

## LRU 구현

해시 맵(O(1) 조회)과 **이중 연결 리스트**(사용 순서 유지, O(1)에 노드 이동·삭제)를 합치면 조회와 삽입 모두 O(1)이다. Java의 `LinkedHashMap`이 이 구조이고 접근 순서 모드를 켜면 LRU가 된다.

```java
import java.util.*;

class LruCache<K, V> extends LinkedHashMap<K, V> {
    private final int capacity;

    LruCache(int capacity) {
        super(16, 0.75f, true);        // true: 접근 순서로 정렬
        this.capacity = capacity;
    }

    @Override
    protected boolean removeEldestEntry(Map.Entry<K, V> eldest) {
        return size() > capacity;      // 넘치면 가장 오래 안 쓴 항목 제거
    }
}
```

이 클래스는 스레드 안전하지 않다. 여러 스레드가 쓰려면 별도 동기화나 Caffeine 같은 검증된 캐시 라이브러리를 쓴다.

## Redis의 메모리 정책

Redis는 `maxmemory`에 도달하면 `maxmemory-policy`에 따라 동작한다. `noeviction`(쓰기 거부), `allkeys-lru`, `allkeys-lfu`, `allkeys-random`, `volatile-lru`(만료 시간이 있는 키만 대상), `volatile-ttl` 등이 있다. Redis의 LRU/LFU는 모든 키를 정밀하게 추적하지 않고 **표본을 뽑아 근사**한다. 정확한 기본값과 동작은 사용 버전의 문서로 확인한다. Redis를 대기열이나 정렬 집합으로 쓰는 경우는 [Redis Sorted Set 글]({% post_url 2026-10-28-redis-sorted-set-queue %})을 참고한다.

## 읽기·쓰기 패턴

- **Cache-Aside**: 애플리케이션이 직접 관리한다. 읽을 때 캐시를 먼저 보고, 없으면 DB에서 읽어 캐시에 넣는다. 쓸 때는 DB를 갱신하고 캐시를 지운다(또는 갱신한다). 가장 흔한 패턴이다.
- **Write-Through**: 쓸 때 캐시와 저장소에 함께 쓴다. 일관성은 좋고 쓰기는 느리다.
- **Write-Back**: 캐시에만 먼저 쓰고 나중에 저장소에 반영한다. 빠르지만 장애 시 유실 위험이 있다.

Cache-Aside에서 DB 갱신과 캐시 삭제는 하나의 트랜잭션이 아니다. 두 작업 사이에 다른 요청이 낡은 값을 다시 캐시에 넣는 경합이 생길 수 있어, TTL을 함께 두어 불일치가 영원히 남지 않게 한다.

## 캐시 문제 세 가지

- **스탬피드(thundering herd)**: 인기 키가 만료되는 순간 많은 요청이 동시에 DB로 몰린다. 완화: 만료 시각에 무작위 편차를 주기, 한 요청만 재계산하게 하는 락, 만료 전 미리 갱신.
- **캐시 관통**: 존재하지 않는 키를 반복 조회해 매번 DB까지 간다. 완화: 없음 결과도 짧게 캐시, 블룸 필터.
- **핫 키**: 한 키에 요청이 집중된다. 로컬 캐시나 키 복제로 분산한다.

[분산 락 글]({% post_url 2026-12-10-distributed-lock %})의 락은 스탬피드 방어에 쓸 수 있다.

## 스스로 점검 질문

1. LRU와 LFU의 차이와 각각이 불리한 접근 패턴은?
2. LRU를 O(1)에 구현하려면 어떤 자료구조 조합이 필요한가?
3. Cache-Aside에서 쓰기 시 캐시를 "갱신"하지 않고 "삭제"하는 이유는?
4. 캐시 스탬피드가 무엇이고 어떻게 줄이는가?
5. Write-Through와 Write-Back의 차이와 위험은?

## 참고

- Redis 문서: Key eviction (https://redis.io/docs/latest/develop/reference/eviction/)
- Oracle Java API 문서: LinkedHashMap
- Caffeine: https://github.com/ben-manes/caffeine
