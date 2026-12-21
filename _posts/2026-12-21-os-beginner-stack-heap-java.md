---
layout: post
title: "[OS 입문 13] 스택과 힙을 Java 코드로 이해하기: 지역 변수, 객체, 참조와 오류"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "입문", "스택", "힙", "Java", "StackOverflowError"]
---

[메모리 관리 기초 글]({% post_url 2026-12-21-os-beginner-memory-basics %})에서 프로세스의 메모리가 스택과 힙 등으로 나뉜다고 했다. 이 글은 Java 코드를 한 줄씩 따라가며 **어떤 값이 어디에 생기는지** 보여 준다.

## 스택: 함수 호출의 작업대

함수를 호출하면 그 함수의 **스택 프레임**이 쌓인다. 프레임에는 지역 변수, 매개변수, 돌아갈 위치가 들어간다. 함수가 끝나면 프레임이 **통째로 사라진다.** 접시를 쌓았다가 맨 위부터 치우는 것과 같다(LIFO).

```java
public static void main(String[] args) {
    int a = 10;
    int result = add(a, 5);
    System.out.println(result);
}

static int add(int x, int y) {
    int sum = x + y;
    return sum;
}
```

```text
add 호출 중의 스택            add 종료 후
┌──────────────────┐          ┌──────────────────┐
│ add:  x=10 y=5   │ ← 위     │ main: a=10       │
│       sum=15     │          │       result=15  │
├──────────────────┤          └──────────────────┘
│ main: a=10       │
│       result=?   │
└──────────────────┘
```

특징: 할당과 해제가 매우 빠르고 개발자가 관리하지 않는다. 대신 크기가 **작고 고정적**이다(JVM 옵션 `-Xss`로 스레드별 크기 조절). 그리고 **스레드마다 자기 스택을 가진다**([스레드 입문 글]({% post_url 2026-12-21-os-beginner-thread-basics %})).

## 힙: 객체가 사는 공용 창고

`new`로 만든 객체는 **힙**에 생긴다. 힙은 크고, 스레드들이 공유하며, 함수가 끝나도 **객체가 남는다.** 언제 정리할지는 가비지 컬렉터(GC)가 판단한다.

```java
User u = new User("kim");   // 객체는 힙, 변수 u(참조)는 스택
```

```text
스택                      힙
┌───────────┐            ┌─────────────────────┐
│ u ─────────┼───────────→│ User { name="kim" } │
└───────────┘            └─────────────────────┘
```

**기본형 지역 변수**(`int`, `boolean`)는 값 자체가 스택에, **참조형 변수**는 스택에 "객체의 주소"가 있고 실제 객체는 힙에 있다.

### 참조를 복사하면 객체는 하나다

```java
User u1 = new User("kim");
User u2 = u1;          // 주소만 복사. 객체는 여전히 1개
u2.setName("lee");
System.out.println(u1.getName());   // "lee" — 같은 객체를 가리키므로
```

메서드에 객체를 넘길 때도 **참조 값이 복사**되어 넘어간다(Java는 항상 값 전달이고, 참조형은 "참조 값"을 전달한다). 그래서 메서드 안에서 객체의 필드를 바꾸면 호출한 쪽에서도 바뀌어 보인다.

## GC는 언제 객체를 치우는가

스택의 변수 등에서 **더 이상 도달할 수 없는** 객체를 치운다.

```java
void test() {
    User u = new User("kim");   // 힙에 객체 생성, u가 가리킴
}                               // test 종료 → 스택 프레임 사라짐 → 객체를 가리키는 참조 없음 → GC 대상
```

"도달 가능성"과 GC 알고리즘은 [GC Roots 글]({% post_url 2026-10-30-java-jvm-gc-roots %})과 [Java Garbage Collection 글]({% post_url 2026-10-30-java-garbage-collection %})에 있다.

## 비교

| | 스택 | 힙 |
|---|---|---|
| 저장 | 지역 변수, 매개변수, 호출 정보 | `new`로 만든 객체, 배열 |
| 소유 | 스레드마다 따로 | 모든 스레드가 공유 |
| 해제 | 함수 종료 시 자동 | GC가 나중에 |
| 크기 | 작다 | 크다 |
| 속도 | 매우 빠르다 | 상대적으로 느리다 |
| 대표 오류 | `StackOverflowError` | `OutOfMemoryError` |

## 두 가지 대표 오류

### StackOverflowError

종료 조건 없는 재귀가 대표적이다. 호출할 때마다 프레임이 쌓이다가 스택이 가득 찬다.

```java
static int count(int n) {
    return count(n + 1);   // 끝나지 않는 재귀 → 스택 프레임이 계속 쌓인다
}
```

해결: 종료 조건을 점검하고, 깊이가 큰 재귀는 반복문으로 바꾼다. 재귀의 원리는 [재귀와 동적 계획법 글]({% post_url 2026-12-21-algo-recursion-dp %})에 있다.

### OutOfMemoryError: Java heap space

힙에 더 올릴 공간이 없다. 원인은 (1) 정말로 필요한 데이터가 너무 많거나, (2) **메모리 누수**(쓰지 않는 객체를 계속 참조해서 GC가 못 치움)다. 예를 들어 `static List`에 계속 추가만 하는 코드가 위험하다.

```java
static final List<byte[]> cache = new ArrayList<>();
void leak() { cache.add(new byte[1024 * 1024]); }   // 계속 쌓이면 결국 OOM
```

원인 분석은 힙 덤프를 보는 방법이 [메모리 누수 글]({% post_url 2026-10-30-java-jvm-memory-leak %})에 있다.

## 확인해 보기

```bash
java -Xss512k -Xmx256m App      # 스택 크기 512KB, 최대 힙 256MB로 실행
jcmd <PID> GC.heap_info         # 실행 중인 JVM의 힙 상태
```

## 정리

- **스택**: 함수 호출마다 쌓이고 끝나면 사라지는 지역 변수 공간. 스레드마다 있다.
- **힙**: `new` 객체가 사는 공유 공간. GC가 도달할 수 없는 객체를 치운다.
- 참조 변수는 스택에, 객체는 힙에 있다. 참조를 복사해도 객체는 복사되지 않는다.

## 스스로 점검 질문

1. 다음 코드에서 `a`, `list`, 리스트 객체는 각각 어디에 있는가? `int a = 1; List<Integer> list = new ArrayList<>();`
2. 스택이 스레드마다 있고 힙은 공유되는 이유와 결과는?
3. `User u2 = u1;` 이후 객체는 몇 개인가? `u2`를 바꾸면 `u1`에도 보이는 이유는?
4. StackOverflowError와 OutOfMemoryError의 원인은 각각 무엇인가?
5. 메서드가 끝나면 그 안에서 만든 객체는 바로 사라지는가?

## 참고

- The Java Virtual Machine Specification (런타임 데이터 영역)
- Joshua Bloch, Effective Java (메모리 누수 항목)
