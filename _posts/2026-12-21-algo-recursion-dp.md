---
layout: post
title: "재귀와 동적 계획법: 호출 스택, 메모이제이션, 중복되는 부분 문제"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--자료구조와-알고리즘"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "자료구조와 알고리즘"
tags: ["CS", "알고리즘", "재귀", "동적 계획법", "메모이제이션"]
---

재귀는 문제를 같은 모양의 더 작은 문제로 나눠 푸는 방식이다. 같은 작은 문제가 반복해서 나올 때 결과를 저장해 재사용하는 것이 동적 계획법(DP)이다.

## 재귀의 구조와 호출 스택

재귀 함수에는 두 가지가 있어야 한다.

1. **기저 조건**: 더 쪼개지 않고 바로 답하는 경우. 없으면 무한 호출이 된다.
2. **재귀 호출**: 더 작은 입력으로 자기 자신을 부른다.

```java
long factorial(int n) {
    if (n <= 1) return 1;          // 기저 조건
    return n * factorial(n - 1);   // 재귀 호출
}
```

호출될 때마다 지역 변수와 복귀 주소를 담은 **스택 프레임**이 호출 스택에 쌓이고, 반환되면 걷힌다. [JVM 메모리 구조]({% post_url 2026-10-30-java-jvm-memory %})의 Stack 영역이 이것이다. 깊이가 너무 커지면 `StackOverflowError`가 나므로, 깊이가 수만 이상일 수 있다면 반복문이나 명시적 스택으로 바꾼다. (위 `factorial`은 `long` 범위에서 21! 부터 넘친다는 점도 주의한다.)

## 중복 계산 문제

피보나치 수를 재귀로 정의대로 구하면 같은 값을 반복해서 계산한다.

```java
long fib(int n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}
```

`fib(5)`는 `fib(3)`을 두 번, `fib(2)`를 세 번 계산한다. 호출 횟수가 대략 지수적으로 늘어 시간 복잡도는 O(2ⁿ)에 가깝다. n이 40 정도만 되어도 눈에 띄게 느려진다.

## 메모이제이션과 바텀업

**메모이제이션(top-down)**: 계산한 결과를 저장하고 같은 입력이 오면 꺼내 쓴다.

```java
long[] memo = new long[n + 1];
long fib(int n) {
    if (n <= 1) return n;
    if (memo[n] != 0) return memo[n];
    return memo[n] = fib(n - 1) + fib(n - 2);
}
```

**타뷸레이션(bottom-up)**: 작은 문제부터 반복문으로 표를 채운다. 재귀 깊이 문제가 없다.

```java
long fib(int n) {
    if (n <= 1) return n;
    long a = 0, b = 1;
    for (int i = 2; i <= n; i++) { long c = a + b; a = b; b = c; }
    return b;
}
```

두 방식 모두 시간 O(n)이다. 바텀업은 직전 두 값만 필요해서 공간을 O(1)로 줄였다.

## DP를 쓸 수 있는 조건

- **최적 부분 구조**: 큰 문제의 최적해가 작은 문제의 최적해로 구성된다.
- **중복되는 부분 문제**: 같은 작은 문제가 여러 번 나온다. 중복이 없으면 분할 정복이다(병합 정렬 등).

## 예: 동전 교환 (최소 동전 개수)

금액 `amount`를 동전 `coins`로 만드는 최소 개수를 구한다. `dp[x]`를 "금액 x를 만드는 최소 동전 수"로 정의한다.

```java
int coinChange(int[] coins, int amount) {
    int INF = amount + 1;
    int[] dp = new int[amount + 1];
    Arrays.fill(dp, INF);
    dp[0] = 0;
    for (int x = 1; x <= amount; x++) {
        for (int c : coins) {
            if (c <= x) dp[x] = Math.min(dp[x], dp[x - c] + 1);
        }
    }
    return dp[amount] >= INF ? -1 : dp[amount];
}
```

시간 O(amount × 동전 종류 수), 공간 O(amount). 금액이 클 때 큰 동전부터 쓰는 그리디가 틀리는 경우가 있다. 동전이 {1, 3, 4}, 금액 6이면 그리디는 4+1+1 (3개)이지만 최적은 3+3 (2개)다. DP는 모든 경우를 따져서 맞는다.

## DP 접근 순서

1. 상태를 정의한다(`dp[i]`가 무엇을 뜻하는가).
2. 점화식을 세운다(작은 상태에서 큰 상태로).
3. 초기값과 계산 순서를 정한다.
4. 복잡도를 확인한다.

## 스스로 점검 질문

1. 재귀 함수의 필수 요소 두 가지와, 하나가 빠졌을 때 일어나는 일은?
2. 정의대로 만든 `fib(n)`이 느린 이유와 메모이제이션이 이를 어떻게 줄이는가?
3. 메모이제이션과 바텀업의 차이와 각각의 장단점은?
4. DP가 적용되는 두 가지 조건은?
5. 동전 {1, 3, 4}, 금액 6에서 그리디가 실패하는 과정을 설명해 보라.

## 참고

- Cormen 외, Introduction to Algorithms (동적 계획법 장)
- Oracle Java 문서: StackOverflowError
