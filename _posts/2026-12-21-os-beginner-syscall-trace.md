---
layout: post
title: "[OS 입문 16] 파일 읽기 한 줄이 실행되기까지: 시스템 콜과 커널을 따라가 보기"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "입문", "시스템 콜", "파일 입출력", "strace", "페이지 캐시"]
---

지금까지 배운 사용자 모드, 시스템 콜, 인터럽트, 프로세스 상태, 파일 시스템을 **하나의 예**로 엮어 보는 종합편이다. 예는 Java의 `Files.readString(path)`다.

## 코드 한 줄

```java
String text = Files.readString(Path.of("/home/kim/notes.txt"));
```

이 한 줄이 운영체제 안에서 어떻게 움직이는지 단계별로 따라가자.

## 1. JVM이 시스템 콜을 부른다 (사용자 모드 → 커널 모드)

Java 코드 자체는 파일을 읽을 수 없다. JVM이 운영체제의 시스템 콜로 변환한다.

```text
openat("/home/kim/notes.txt", O_RDONLY)  → 파일 디스크립터 3 반환
read(3, 버퍼, 8192)                       → 읽은 바이트 수 반환
close(3)
```

시스템 콜을 호출하면 CPU가 **커널 모드로 전환**되고, 커널이 요청을 처리한다([OS 입문 1편]({% post_url 2026-12-21-os-beginner-what-is-os %})).

## 2. open: 경로를 찾고 권한을 확인한다

커널은 경로 `/home/kim/notes.txt`를 **디렉터리를 따라 내려가며** 찾는다. `/` → `home` → `kim` → `notes.txt`. 각 디렉터리는 "이름 → inode 번호" 표다. 마지막에 파일의 inode를 얻으면 다음을 확인한다.

- 파일이 존재하는가(없으면 `ENOENT`, Java의 `NoSuchFileException`)
- 이 프로세스의 사용자에게 읽기 권한이 있는가(없으면 `Permission denied`)

통과하면 커널이 이 프로세스의 **열린 파일 목록(파일 디스크립터 표)**에 항목을 추가하고 번호(3)를 돌려준다. 0, 1, 2는 표준 입력·출력·에러로 이미 쓰고 있다. 파일 시스템 구조는 [파일 시스템 입문 글]({% post_url 2026-12-21-os-beginner-file-system %})에 있다.

## 3. read: 먼저 캐시를 본다

`read` 요청이 오면 커널은 **페이지 캐시**(파일 내용을 담아 두는 메모리)를 먼저 확인한다.

```text
캐시에 있음(히트) ─→ 메모리에서 프로그램 버퍼로 복사 → 끝 (마이크로초 단위)
캐시에 없음(미스) ─→ 디스크에서 읽어 와야 한다 (아래 4단계)
```

최근에 읽은 파일을 다시 읽으면 빠른 이유다([파일 시스템 기초 글]({% post_url 2026-12-21-os-filesystem-inode-page-cache %}), [메모리 계층 글]({% post_url 2026-12-21-arch-memory-hierarchy-locality %})).

## 4. 캐시 미스: 디스크 읽기 중에는 기다린다

```text
(a) 커널이 디스크 컨트롤러에 "이 블록들을 읽어서 메모리의 이 위치에 놓아 줘" 요청 (DMA)
(b) 이 프로세스(스레드)를 "대기" 상태로 바꾼다   ← 디스크는 느리다
(c) 스케줄러가 CPU를 다른 프로세스에게 준다       ← CPU는 놀지 않는다
(d) 디스크가 DMA로 데이터를 메모리에 옮기고 인터럽트를 보낸다
(e) 커널이 인터럽트를 처리하고, 기다리던 프로세스를 "준비" 상태로 깨운다
(f) 스케줄러가 다시 CPU를 주면 read가 데이터를 가지고 반환된다
```

이 흐름에 앞서 배운 개념이 모두 들어 있다. 대기 상태와 준비 상태([프로세스 입문 글]({% post_url 2026-12-21-os-beginner-process-basics %})), 스케줄러가 CPU를 넘김([CPU 스케줄링 글]({% post_url 2026-12-21-os-cpu-scheduling %})), DMA와 인터럽트([인터럽트 글]({% post_url 2026-12-21-os-beginner-interrupt-io %})). 이처럼 한 스레드가 결과를 기다리며 멈추는 방식이 **블로킹 I/O**다([I/O 모델 글]({% post_url 2026-12-21-io-models-select-poll-epoll %})).

## 5. 데이터가 메모리에 도착해 프로그램으로 복사된다

커널은 페이지 캐시의 데이터를 **프로세스의 메모리 버퍼로 복사**하고, 커널 모드에서 사용자 모드로 돌아간다. JVM이 바이트를 문자열로 변환(UTF-8 디코딩)해서 `text` 변수에 담는다. 문자열 객체는 힙에 생긴다([스택과 힙 글]({% post_url 2026-12-21-os-beginner-stack-heap-java %})).

## 6. close: 정리

`close(3)`으로 파일 디스크립터를 반환한다. 닫지 않으면 열린 파일 개수가 계속 늘어 `Too many open files` 오류가 난다. Java의 `try-with-resources`가 자동으로 닫아 주는 이유다.

## 직접 눈으로 확인하기 (Linux)

```bash
strace -e trace=openat,read,close java -version 2>&1 | head -20   # JVM이 부르는 시스템 콜
strace -c cat notes.txt             # 시스템 콜 횟수와 시간 요약
```

작은 크기로 `read`를 수없이 반복하면 시스템 콜 비용(모드 전환)이 누적된다. 큰 버퍼로 한 번에 읽는 편이 빠르다. Java의 `BufferedReader`가 이 시스템 콜 횟수를 줄여 준다.

## 한 장으로 정리

```text
Java 코드 ─→ JVM ─→ [시스템 콜: 사용자→커널 모드]
   → 경로 탐색·권한 확인(파일 시스템)
   → 페이지 캐시 확인
       ├ 히트: 메모리 복사
       └ 미스: DMA 요청 → 프로세스 대기 → (다른 프로세스 실행) → 인터럽트 → 깨움
   → 커널→사용자 모드 복귀 → 프로그램의 버퍼에 데이터
```

## 정리

- 파일 읽기 같은 평범한 작업에도 **모드 전환, 파일 시스템, 캐시, 스케줄링, 인터럽트**가 모두 동원된다.
- 디스크 대기 중에는 해당 프로세스가 **대기 상태**가 되고 CPU는 다른 프로세스가 쓴다.
- 시스템 콜 횟수를 줄이는 것(버퍼링)과 캐시를 활용하는 것이 I/O 성능의 기본이다.

## 스스로 점검 질문

1. `Files.readString`이 호출하는 시스템 콜은 무엇이고, 그 호출은 어떤 모드 전환을 일으키는가?
2. 파일을 열 때 커널은 어떤 확인을 하는가? 파일 디스크립터는 무엇인가?
3. 페이지 캐시 히트와 미스일 때의 흐름은 어떻게 다른가?
4. 디스크를 읽는 동안 CPU가 놀지 않는 이유를 프로세스 상태와 인터럽트로 설명해 보라.
5. 파일을 닫지 않으면 어떤 문제가 생기는가?

## 참고

- Linux man pages: `open(2)`, `read(2)`, `strace(1)`
- Bryant, O'Hallaron, Computer Systems: A Programmer's Perspective (시스템 수준 I/O)
