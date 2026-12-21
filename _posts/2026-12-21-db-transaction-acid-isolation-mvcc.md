---
layout: post
title: "트랜잭션 이론: ACID, 격리 수준과 이상 현상, MVCC"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--데이터베이스"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "데이터베이스"
tags: ["CS", "데이터베이스", "트랜잭션", "ACID", "격리 수준", "MVCC"]
---

트랜잭션은 "여러 작업을 하나처럼 처리"하는 단위다. [Spring @Transactional]({% post_url 2026-10-30-spring-transaction %})은 이를 코드에서 다루는 방법이고, 이 글은 DB가 보장하는 성질과 그 한계를 이론으로 정리한다.

## ACID

| 성질 | 의미 | 주로 쓰는 장치 |
|------|------|---------------|
| 원자성(Atomicity) | 전부 반영되거나 전부 취소된다 | undo 로그, 롤백 |
| 일관성(Consistency) | 트랜잭션 전후로 제약 조건(PK, FK, CHECK)이 지켜진다 | 제약 조건, 애플리케이션 규칙 |
| 격리성(Isolation) | 동시에 실행돼도 서로 간섭하지 않는 것처럼 보인다 | 락, MVCC |
| 지속성(Durability) | 커밋된 결과는 장애가 나도 남는다 | WAL/redo 로그, `fsync` |

지속성은 **변경 내용을 먼저 로그에 순차 기록**(Write-Ahead Logging)하고 커밋 시 로그를 디스크에 내려쓰는 방식으로 얻는다. 데이터 페이지는 나중에 천천히 반영해도 장애 후 로그로 복구할 수 있다. 로그 쓰기가 `fsync`로 디스크까지 가는 비용이 커밋 지연의 큰 부분이다([파일 시스템 글]({% post_url 2026-12-21-os-filesystem-inode-page-cache %})).

## 격리성이 깨지면 생기는 현상

- **Dirty Read**: 다른 트랜잭션이 커밋하지 않은 값을 읽는다. 롤백되면 존재한 적 없는 값을 본 것이다.
- **Non-repeatable Read**: 같은 행을 두 번 읽었는데 사이에 다른 트랜잭션이 수정·커밋해 값이 달라진다.
- **Phantom Read**: 같은 조건으로 두 번 조회했는데 사이에 다른 트랜잭션이 행을 추가·삭제해 결과 집합이 달라진다.
- **Lost Update**: 두 트랜잭션이 같은 값을 읽고 각자 계산해 쓰면서 한쪽 변경이 덮어써진다.

## 격리 수준(SQL 표준)

| 수준 | Dirty Read | Non-repeatable Read | Phantom Read |
|------|-----------|---------------------|--------------|
| READ UNCOMMITTED | 가능 | 가능 | 가능 |
| READ COMMITTED | 방지 | 가능 | 가능 |
| REPEATABLE READ | 방지 | 방지 | 표준상 가능 |
| SERIALIZABLE | 방지 | 방지 | 방지 |

수준이 높을수록 이상 현상이 줄고 동시성이 낮아진다. 표의 마지막 줄까지가 표준의 정의이고, **구현은 DBMS마다 다르다.** 예를 들어 MySQL InnoDB의 기본값은 REPEATABLE READ이고 일관된 읽기에서는 팬텀이 대부분 막히는 반면, PostgreSQL과 Oracle의 기본값은 READ COMMITTED다. 사용하는 DB의 기본 수준과 실제 동작은 공식 문서로 확인한다.

## MVCC

락만으로 격리를 구현하면 읽기가 쓰기를 막고 쓰기가 읽기를 막는다. **MVCC(다중 버전 동시성 제어)**는 데이터를 수정할 때 이전 버전을 보관하고, 각 트랜잭션이 **자기 시점의 스냅샷**을 읽게 한다.

```text
t1: 트랜잭션 A 시작(스냅샷 고정)
t2: 트랜잭션 B가 잔액 100 → 80 수정, 커밋
t3: A가 잔액 조회 → REPEATABLE READ면 100(스냅샷), READ COMMITTED면 80(문장 시작 시점 스냅샷)
```

- **읽기는 쓰기를 막지 않고, 쓰기는 읽기를 막지 않는다.** 쓰기끼리는 여전히 충돌하므로 같은 행에 대한 쓰기는 락으로 직렬화한다.
- READ COMMITTED는 문장마다, REPEATABLE READ는 트랜잭션마다 새로운 스냅샷 기준을 잡는 것이 큰 차이다.
- 이전 버전은 정리(InnoDB의 purge, PostgreSQL의 VACUUM)가 필요하다. 오래 열린 트랜잭션은 정리를 막아 저장 공간과 성능에 부담을 준다.
- 스냅샷 격리에서도 **쓰기 왜곡(write skew)**처럼 직렬 실행과 결과가 다른 현상이 남을 수 있다. 완전한 직렬성이 필요하면 SERIALIZABLE이나 명시적 락이 필요하다.

## 애플리케이션 관점

읽고 계산해서 쓰는 패턴에서 Lost Update를 막는 방법은 다음과 같다.

```sql
-- 비관적 락: 읽을 때 잠근다
SELECT stock FROM item WHERE id = 1 FOR UPDATE;
-- 원자적 갱신: 계산을 DB에서 한다
UPDATE item SET stock = stock - 1 WHERE id = 1 AND stock > 0;
```

낙관적 락(버전 컬럼)과 비관적 락의 선택은 [DB 동시성 제어]({% post_url 2026-10-30-database-concurrency-control %}) 글에 정리했다.

## 내 프로젝트와 연결

SmartTicketing에서 좌석 선점 경합을 다루며 잠금 범위를 줄이고, 취소표 이벤트는 Transactional Outbox로 상태 변경과 같은 트랜잭션에 저장했다. 이 판단들은 위의 원자성(함께 반영)과 격리성(경합) 개념으로 설명할 수 있다.

## 스스로 점검 질문

1. ACID 각 성질을 어떤 메커니즘이 보장하는가?
2. Non-repeatable Read와 Phantom Read의 차이는?
3. READ COMMITTED와 REPEATABLE READ에서 MVCC 스냅샷 시점은 어떻게 다른가?
4. MVCC에서 읽기가 쓰기를 막지 않는 이유와, 쓰기끼리는 왜 여전히 충돌하는가?
5. 재고 차감에서 Lost Update를 막는 방법 두 가지와 장단점은?

## 참고

- ISO/IEC 9075 (SQL) 격리 수준 정의
- MySQL Reference Manual: InnoDB Transaction Isolation Levels, InnoDB Multi-Versioning
- PostgreSQL Documentation: Concurrency Control (Transaction Isolation)
