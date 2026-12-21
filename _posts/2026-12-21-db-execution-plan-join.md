---
layout: post
title: "실행 계획 읽기: 옵티마이저, EXPLAIN 항목, 조인 알고리즘(NL·해시·정렬 병합)"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--데이터베이스"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "데이터베이스"
tags: ["CS", "데이터베이스", "실행 계획", "EXPLAIN", "조인", "옵티마이저"]
---

SQL은 "무엇을 원하는지"만 적고 "어떻게 가져올지"는 DB가 정한다. 그 결정이 **실행 계획**이고, 쿼리가 느릴 때 가장 먼저 보는 것이 이 계획이다. [인덱스 원리]({% post_url 2026-12-21-db-index-btree %})와 [SQL 튜닝 기초]({% post_url 2026-10-16-sql-tuning-basics %})를 이어 주는 글이다.

## 옵티마이저

대부분의 DBMS는 **비용 기반 옵티마이저**를 쓴다. 쿼리를 실행할 수 있는 여러 방법(어떤 인덱스를 쓸지, 어떤 순서로 조인할지, 어떤 조인 방식을 쓸지)의 비용을 **통계 정보**(행 수, 값의 분포, 카디널리티)로 추정하고 가장 싼 계획을 고른다.

- 통계가 낡으면 계획이 잘못 선택된다. 대량 적재 후에는 통계를 갱신한다(MySQL `ANALYZE TABLE`, PostgreSQL `ANALYZE`).
- 비용은 **추정치**다. 계획을 믿기 전에 실제 실행 시간으로 확인한다.

## EXPLAIN 읽기 (MySQL 기준)

```sql
EXPLAIN SELECT o.id, u.name
FROM orders o JOIN users u ON u.id = o.user_id
WHERE o.status = 'PAID' AND o.created_at >= '2026-12-01';
```

| 항목 | 의미 |
|------|------|
| `type` | 접근 방식. 좋은 순서 대략 `const` > `eq_ref` > `ref` > `range` > `index` > `ALL` |
| `key` | 실제 사용한 인덱스 |
| `rows` | 읽을 것으로 **예상**하는 행 수 |
| `filtered` | 읽은 행 중 조건에 맞을 것으로 예상하는 비율 |
| `Extra` | `Using index`(커버링), `Using filesort`(정렬 별도 수행), `Using temporary`(임시 테이블) 등 |

- `type = ALL`은 전체 스캔이다. 소량이 걸리는 쿼리에서 이것이 나오면 인덱스를 점검한다.
- `Using filesort`는 항상 나쁜 것이 아니라 행이 많을 때 비용이 큰 신호다.
- 같은 쿼리도 `EXPLAIN ANALYZE`(MySQL 8.0.18 이상, PostgreSQL은 `EXPLAIN ANALYZE`)를 쓰면 **실제로 실행하고** 단계별 실제 시간과 행 수를 보여 줘서 추정과 실제의 차이를 볼 수 있다. 쓰기 쿼리에 쓰면 실제로 실행되므로 주의한다.

## 조인 알고리즘

두 테이블을 합치는 방법은 크게 세 가지다.

- **Nested Loop Join**: 바깥 테이블의 행마다 안쪽 테이블에서 일치하는 행을 찾는다. 안쪽 조인 컬럼에 **인덱스가 있으면** 매번 빠르게 찾아서 바깥 쪽 행이 적을 때 효율적이다. 인덱스가 없으면 바깥 행 수 × 안쪽 행 수가 된다.
- **Hash Join**: 작은 쪽으로 해시 테이블을 만들고 큰 쪽을 훑으며 조회한다. 등호 조건(equi-join)에서 인덱스 없이도 큰 테이블을 합칠 때 좋다. MySQL은 8.0.18부터 지원한다.
- **Sort-Merge Join**: 양쪽을 조인 키로 정렬한 뒤 병합한다. 이미 정렬되어 있거나 범위·부등호 조인에서 유리할 수 있다(PostgreSQL 등).

**조인 순서**도 중요하다. 먼저 행을 많이 걸러 내는 테이블을 앞에 두면 이후 단계의 입력이 줄어든다. 옵티마이저가 이를 정하지만 통계가 틀리면 잘못 정한다.

## 자주 만나는 상황

- **인덱스가 있는데 안 쓴다**: 조건 컬럼에 함수를 적용했거나, 선택도가 낮아 옵티마이저가 전체 스캔이 낫다고 판단했거나, 통계가 낡았다.
- **N+1 쿼리**: 실행 계획이 아니라 쿼리 **횟수** 문제다. 쿼리 하나는 빠른데 반복 호출이 병목이다([N+1 글]({% post_url 2026-10-30-spring-jpa-nplus1 %})). 계획으로는 보이지 않고 로그나 APM에서 찾아야 한다.
- **OFFSET이 큰 페이지네이션**: 앞의 행을 읽고 버려야 하므로 뒤 페이지일수록 느리다. 마지막 키 기준(keyset) 조회로 바꾼다([페이지네이션 글]({% post_url 2026-10-31-spring-rest-pagination %})).

## 튜닝 순서

1. 느린 쿼리를 찾는다(슬로 쿼리 로그, APM).
2. `EXPLAIN`/`EXPLAIN ANALYZE`로 계획과 실제 행 수를 본다.
3. 읽는 행 수를 줄이는 방향(인덱스, 조건 수정, 필요한 컬럼만 조회)을 먼저 시도한다.
4. 바꾼 뒤 같은 방법으로 다시 측정해 개선을 확인한다.

## 스스로 점검 질문

1. 비용 기반 옵티마이저가 계획을 고르는 근거는 무엇이고, 통계가 낡으면 왜 문제인가?
2. `EXPLAIN`의 `type`이 `ALL`이면 무슨 뜻이며 어떻게 대응하는가?
3. Nested Loop, Hash, Sort-Merge 조인은 각각 언제 유리한가?
4. `EXPLAIN`과 `EXPLAIN ANALYZE`의 차이는?
5. 쿼리 하나는 빠른데 API가 느리다면 무엇을 의심하는가?

## 참고

- MySQL Reference Manual: EXPLAIN Output Format, Optimizer Statistics, Hash Join Optimization
- PostgreSQL Documentation: Using EXPLAIN, Planner/Optimizer
- Use The Index, Luke: https://use-the-index-luke.com
