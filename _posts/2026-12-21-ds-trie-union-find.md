---
layout: post
title: "트라이와 유니온 파인드: 접두사 검색과 집합 병합을 빠르게 하는 자료구조"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--자료구조와-알고리즘"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "자료구조와 알고리즘"
tags: ["CS", "자료구조", "트라이", "유니온 파인드", "Disjoint Set", "자동완성"]
---

배열·해시·트리로 풀리지 않는 두 가지 문제가 있다. "접두사가 같은 문자열을 빨리 찾고 싶다"와 "두 원소가 같은 그룹인지 빨리 알고 싶다"다. 앞은 **트라이**, 뒤는 **유니온 파인드**가 맡는다.

## 트라이(Trie)

### 구조

문자열의 문자를 한 글자씩 간선으로 삼아 내려가는 트리다. 루트에서 어떤 노드까지의 경로가 하나의 접두사가 되고, 단어가 끝나는 노드에는 종료 표시를 한다.

```text
        (root)
        /    \
       c      d
       |      |
       a      o
      / \     |
     r   t    g*
     |   |
     d*  *          저장된 단어: card, cat, dog
```

### 구현

```java
class Trie {
    private static class Node {
        Node[] next = new Node[26];   // 소문자 영어만 가정
        boolean end;
    }
    private final Node root = new Node();

    void insert(String word) {
        Node cur = root;
        for (char ch : word.toCharArray()) {
            int i = ch - 'a';
            if (cur.next[i] == null) cur.next[i] = new Node();
            cur = cur.next[i];
        }
        cur.end = true;
    }

    boolean startsWith(String prefix) {
        Node cur = root;
        for (char ch : prefix.toCharArray()) {
            cur = cur.next[ch - 'a'];
            if (cur == null) return false;
        }
        return true;
    }
}
```

### 비용과 선택

- 삽입·검색은 **단어 길이 L에 비례**한다. 저장된 단어 수 N과 무관하다. 해시는 평균 O(L)이지만 접두사 검색을 못 하고, 정렬된 배열의 이진 탐색은 O(L log N)이다.
- 단점은 메모리다. 노드마다 자식 배열을 두면 낭비가 크다. 문자 종류가 많으면(한글 등) 배열 대신 `HashMap<Character, Node>`를 쓰고, 공통 경로를 압축한 라딕스 트리(radix tree)를 쓰기도 한다.
- 쓰임: 자동완성, 사전 검색, IP 라우팅 테이블의 최장 접두사 매칭, 금칙어 검사(Aho-Corasick는 트라이를 확장한 것).

## 유니온 파인드(Union-Find, Disjoint Set)

### 하는 일

원소들이 서로소 집합(겹치지 않는 그룹)으로 나뉘어 있을 때 두 연산을 지원한다.

- `find(x)`: x가 속한 집합의 대표(루트)를 반환한다.
- `union(a, b)`: a와 b가 속한 두 집합을 하나로 합친다.

두 원소가 같은 집합인지는 `find(a) == find(b)`로 안다.

### 구현과 두 가지 최적화

각 집합을 트리로 표현하고, 배열 `parent[x]`에 부모를 저장한다.

```java
class UnionFind {
    private final int[] parent;
    private final int[] rank;

    UnionFind(int n) {
        parent = new int[n];
        rank = new int[n];
        for (int i = 0; i < n; i++) parent[i] = i;   // 처음엔 각자 자기 집합
    }

    int find(int x) {
        if (parent[x] != x) parent[x] = find(parent[x]);   // 경로 압축
        return parent[x];
    }

    boolean union(int a, int b) {
        int ra = find(a), rb = find(b);
        if (ra == rb) return false;              // 이미 같은 집합
        if (rank[ra] < rank[rb]) { int t = ra; ra = rb; rb = t; }
        parent[rb] = ra;                         // 낮은 트리를 높은 트리 밑에 붙인다
        if (rank[ra] == rank[rb]) rank[ra]++;
        return true;
    }
}
```

- **경로 압축**: `find` 중에 지나간 노드를 루트에 직접 붙여 다음 탐색을 빠르게 한다.
- **랭크(크기) 기준 합치기**: 작은 트리를 큰 트리에 붙여 트리가 깊어지는 것을 막는다.
- 둘을 함께 쓰면 연산당 평균 비용이 **역아커만 함수 α(n)**에 비례해 사실상 상수로 본다.
- `find`의 재귀는 트리가 매우 깊으면 스택을 쓸 수 있다. 두 최적화를 쓰면 깊이가 매우 얕아 보통 문제없다.

### 쓰임

- 연결 요소 개수, "친구의 친구" 같은 그룹 판정
- **크루스칼 알고리즘**(최소 신장 트리): 간선을 가중치순으로 보며, 두 끝점이 이미 같은 집합이면(사이클이 생기므로) 건너뛴다. 그래프의 기본은 [그래프 기초 글]({% post_url 2026-12-21-ds-graph-bfs-dfs %})에 있다.
- 그래프에 간선을 추가하며 사이클이 생기는지 감지

한계: 합치기만 지원한다. 집합에서 원소를 **분리**하는 연산은 효율적으로 지원하지 못한다.

## 스스로 점검 질문

1. 트라이의 검색 시간이 단어 수와 무관한 이유는? 해시 테이블과 비교하면 무엇이 다른가?
2. 트라이의 메모리 문제를 줄이는 방법은?
3. 유니온 파인드에서 경로 압축과 랭크 기준 합치기는 각각 무엇을 막는가?
4. 크루스칼 알고리즘에서 유니온 파인드가 하는 역할은?
5. 유니온 파인드로 "두 원소를 다른 집합으로 분리"하기 어려운 이유는?

## 참고

- Cormen 외, Introduction to Algorithms (서로소 집합 자료구조 장)
- Sedgewick, Wayne, Algorithms (트라이, 유니온 파인드)
