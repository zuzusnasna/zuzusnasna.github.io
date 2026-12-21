---
layout: post
title: "DB 락의 종류: 공유·배타 락, 행·테이블 락, InnoDB의 갭 락과 데드락 대응"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--데이터베이스"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "데이터베이스"
tags: ["CS", "데이터베이스", "락", "InnoDB", "데드락", "FOR UPDATE"]
---

[트랜잭션 이론 글]({% post_url 2026-12-21-db-transaction-acid-isolation-mvcc %})에서 MVCC가 읽기와 쓰기를 분리한다고 했다. 그래도 **쓰기끼리의 충돌**과 명시적 잠금에는 락이 쓰인다. 이 글은 락의 종류와 그것이 만드는 대기·데드락을 MySQL InnoDB 기준으로 정리한다. 낙관적·비관적 선택의 관점은 [DB 동시성 제어 글]({% post_url 2026-10-30-database-concurrency-control %})에 있다.

## 공유 락과 배타 락

- **공유 락(S)**: 읽기용. 여러 트랜잭션이 동시에 가질 수 있다.
- **배타 락(X)**: 쓰기용. 한 트랜잭션만 가지며 다른 S, X와 모두 충돌한다.

| 보유 \ 요청 | S | X |
|------------|---|---|
| S | 가능 | 대기 |
| X | 대기 | 대기 |

```sql
SELECT * FROM item WHERE id = 1 FOR SHARE;    -- S 락 (일부 버전은 LOCK IN SHARE MODE)
SELECT * FROM item WHERE id = 1 FOR UPDATE;   -- X 락
UPDATE item SET stock = stock - 1 WHERE id = 1;  -- 변경하는 행에 X 락이 자동으로 걸림
```

일반 `SELECT`(일관된 읽기)는 MVCC 스냅샷을 읽고 락을 걸지 않는다. 락은 **커밋이나 롤백 때 해제**되므로 트랜잭션을 길게 열어 두면 다른 요청이 오래 기다린다.

## 락의 범위

- **행 락**: 행 단위. InnoDB는 인덱스 레코드를 잠그는 방식이다. 동시성이 높다.
- **테이블 락**: 테이블 전체. DDL 작업이나 일부 엔진, 명시적 `LOCK TABLES`에서 쓴다.
- **의도 락(IS, IX)**: 테이블 수준에서 "이 안에 행 락을 건 트랜잭션이 있다"를 표시해, 테이블 락 요청이 행 락을 일일이 검사하지 않게 한다.

**InnoDB의 행 락은 인덱스를 통해 걸린다.** `WHERE` 조건에 쓸 인덱스가 없으면 많은 행(경우에 따라 테이블 전체)을 스캔하며 잠글 수 있다. 인덱스 설계가 동시성에도 영향을 주는 이유다([인덱스 글]({% post_url 2026-12-21-db-index-btree %})).

## 갭 락과 넥스트 키 락

InnoDB는 REPEATABLE READ에서 **팬텀을 막기 위해** 레코드 락 외에 범위 락을 쓴다.

- **레코드 락**: 인덱스 레코드 하나.
- **갭 락**: 레코드 사이 **빈 구간**. 그 구간에 새 행이 삽입되지 못하게 한다.
- **넥스트 키 락**: 레코드 락 + 그 앞의 갭 락. 범위 조건의 `FOR UPDATE`가 기본적으로 쓰는 락이다.

예를 들어 `id`가 10, 20, 30인 테이블에서 `WHERE id BETWEEN 15 AND 25 FOR UPDATE`를 하면 레코드 20뿐 아니라 그 주변 갭에 다른 트랜잭션이 `id = 17`을 삽입하지 못할 수 있다. 격리 수준이 READ COMMITTED이면 갭 락 사용이 크게 줄어든다. 락이 걸리는 정확한 범위는 쿼리, 인덱스, 격리 수준에 따라 다르므로 `performance_schema.data_locks`(MySQL 8.0)로 실제 락을 확인하는 것이 확실하다.

## 락 대기와 데드락

**락 대기 타임아웃**: 락을 못 얻고 기다리다 `innodb_lock_wait_timeout`(기본 50초)을 넘으면 해당 문장이 오류(코드 1205)로 실패한다.

**데드락**: 두 트랜잭션이 서로 상대가 가진 락을 기다린다([동기화·데드락 글]({% post_url 2026-12-21-os-synchronization-deadlock %})).

```text
트랜잭션 A: UPDATE ... WHERE id = 1  (id=1 X락)
트랜잭션 B: UPDATE ... WHERE id = 2  (id=2 X락)
트랜잭션 A: UPDATE ... WHERE id = 2  (B를 기다림)
트랜잭션 B: UPDATE ... WHERE id = 1  (A를 기다림 → 데드락)
```

InnoDB는 대기 관계를 감지해 한 트랜잭션을 **희생자로 롤백**시킨다(오류 코드 1213). 애플리케이션은 이 오류를 받으면 트랜잭션을 **처음부터 재시도**할 수 있어야 한다. 확인은 `SHOW ENGINE INNODB STATUS`의 최근 데드락 정보로 한다.

줄이는 방법:
- 여러 행을 갱신할 때 **항상 같은 순서**(예: id 오름차순)로 접근한다.
- 트랜잭션을 짧게 유지하고, 그 안에서 외부 API 호출 같은 느린 작업을 하지 않는다.
- 필요한 행만 정확히 잠그도록 인덱스를 확인한다.
- 락을 걸기 전에 가능하면 원자적 갱신(`SET stock = stock - 1 WHERE stock > 0`)으로 대체한다.

## 직접 실험해 보기

두 개의 DB 세션(터미널 둘)을 열고 한쪽에서 `BEGIN; SELECT ... FOR UPDATE;`를 실행한 채 다른 쪽에서 같은 행을 `UPDATE`해 보면 대기하는 것을 볼 수 있다. 위 데드락 시나리오도 순서를 맞춰 재현할 수 있다. 이 글의 동작은 실험 환경의 버전과 설정으로 확인해야 한다.

## 스스로 점검 질문

1. 공유 락과 배타 락의 호환 관계를 설명해 보라.
2. 일반 SELECT가 락 없이 동작하는 이유는?
3. 갭 락은 무엇을 막으려는 것이고 어떤 격리 수준에서 쓰이는가?
4. 락 대기 타임아웃과 데드락 오류의 차이와 애플리케이션의 대응은?
5. 데드락 빈도를 줄이는 방법 두 가지는?

## 참고

- MySQL Reference Manual: InnoDB Locking, Deadlocks in InnoDB, innodb_lock_wait_timeout
- Silberschatz 외, Database System Concepts (동시성 제어 장)
