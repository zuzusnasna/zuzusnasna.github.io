---
layout: post
title: "이분 탐색, 투 포인터, 슬라이딩 윈도우: 정렬·구간 문제의 기본 패턴"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--자료구조와-알고리즘"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "자료구조와 알고리즘"
tags: ["CS", "알고리즘", "이분 탐색", "투 포인터", "슬라이딩 윈도우"]
---

코딩 테스트와 실무의 "범위를 줄여 가며 찾기"에는 반복되는 패턴이 있다. 입력이 **정렬되어 있거나 구간 구조를 가질 때** 이중 반복문 O(n²)을 O(n) 또는 O(log n)으로 줄이는 방법이다.

## 이분 탐색

정렬된 배열에서 탐색 범위를 매번 절반으로 줄인다. 시간 복잡도 O(log n). 아이디어는 쉽지만 **경계 처리**에서 실수가 많다.

```java
// 값 target의 위치를 반환, 없으면 -1
int binarySearch(int[] a, int target) {
    int low = 0, high = a.length - 1;
    while (low <= high) {
        int mid = low + (high - low) / 2;     // (low + high) / 2 는 int 오버플로 가능
        if (a[mid] == target) return mid;
        if (a[mid] < target) low = mid + 1;
        else high = mid - 1;
    }
    return -1;
}
```

확인할 것: 종료 조건(`<=`), 범위를 줄일 때 `mid ± 1`을 하는지(안 하면 무한 루프), `mid` 계산의 오버플로([수의 표현 글]({% post_url 2026-12-21-arch-number-representation %})).

### 조건을 이분 탐색하기

"정렬된 배열"이 아니어도 **답이 단조적**(어떤 값 x까지는 불가능, 이후로는 가능)이면 답의 범위를 이분 탐색할 수 있다. 예: "나무를 잘라 M미터를 얻는 절단기 높이의 최댓값", "N개 작업을 K일 안에 끝내는 최소 처리 능력". 후보 값마다 가능 여부를 O(n)으로 판정하면 전체는 O(n log 범위)다.

```java
// a[i] >= target 인 첫 위치(lower bound), 없으면 a.length
int lowerBound(int[] a, int target) {
    int low = 0, high = a.length;             // high는 "열린" 끝
    while (low < high) {
        int mid = low + (high - low) / 2;
        if (a[mid] >= target) high = mid;
        else low = mid + 1;
    }
    return low;
}
```

Java에는 `Arrays.binarySearch`, `Collections.binarySearch`가 있다. 값이 없을 때 `-(삽입 위치) - 1`을 반환한다는 점을 기억한다.

## 투 포인터

두 인덱스를 움직이며 한 번 훑는다. 정렬된 배열에서 합이 target인 쌍을 찾는 문제가 기본이다.

```java
// 정렬된 a에서 a[i] + a[j] == target 인 쌍이 있는지, O(n)
boolean hasPair(int[] a, int target) {
    int i = 0, j = a.length - 1;
    while (i < j) {
        int sum = a[i] + a[j];
        if (sum == target) return true;
        if (sum < target) i++;   // 합을 키우려면 작은 쪽을 올림
        else j--;                // 합을 줄이려면 큰 쪽을 내림
    }
    return false;
}
```

정렬이 있어야 "합이 작으면 왼쪽 포인터를 올린다"는 판단이 성립한다. 정렬되지 않았다면 해시 집합으로 O(n)에 풀 수 있다([해시 테이블 글]({% post_url 2026-12-21-ds-hash-table %})).

## 슬라이딩 윈도우

연속 구간(윈도우)의 시작과 끝을 밀며, 구간 상태를 **증분으로 갱신**한다. 윈도우를 매번 새로 계산하면 O(n·k)인데, 들어오는 원소를 더하고 나가는 원소를 빼면 O(n)이다.

```java
// 중복 문자가 없는 가장 긴 부분 문자열의 길이, O(n)
int longestUnique(String s) {
    Map<Character, Integer> last = new HashMap<>();   // 문자 → 마지막으로 나온 위치
    int best = 0, start = 0;
    for (int end = 0; end < s.length(); end++) {
        char c = s.charAt(end);
        if (last.containsKey(c) && last.get(c) >= start) {
            start = last.get(c) + 1;                  // 중복이 풀리도록 시작점을 이동
        }
        last.put(c, end);
        best = Math.max(best, end - start + 1);
    }
    return best;
}
```

고정 길이 k의 최대 합도 같은 방식이다. 새 원소를 더하고 맨 앞 원소를 빼 상수 시간에 갱신한다. 서버 쪽 [슬라이딩 윈도우 Rate Limiting]({% post_url 2026-12-12-rate-limiting-슬라이딩-윈도우와-redis %})도 "최근 N초 구간"을 유지한다는 같은 발상이다.

## 어떤 패턴을 쓸까

| 상황 | 패턴 |
|------|------|
| 정렬된 데이터에서 값·경계 찾기, 답이 단조적 | 이분 탐색 |
| 정렬된 배열에서 두 값의 조건 | 투 포인터 |
| 연속 구간의 합·길이·중복 조건 | 슬라이딩 윈도우 |

## 스스로 점검 질문

1. 이분 탐색에서 `mid = (low + high) / 2`가 위험할 수 있는 이유는?
2. 이분 탐색 루프에서 `low = mid`처럼 `+1`을 빼면 어떻게 되는가?
3. 정렬되지 않은 "답의 범위"를 이분 탐색할 수 있는 조건은?
4. 투 포인터로 쌍의 합을 찾는 방법이 정렬을 필요로 하는 이유는?
5. 슬라이딩 윈도우가 부분 구간을 매번 재계산하는 방법보다 빠른 이유는?

## 참고

- Cormen 외, Introduction to Algorithms
- Oracle Java API 문서: Arrays.binarySearch
- Sedgewick, Wayne, Algorithms, 4th Edition (Searching)
