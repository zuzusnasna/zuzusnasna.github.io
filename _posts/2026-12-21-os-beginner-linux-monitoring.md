---
layout: post
title: "[OS 입문 10] 명령어로 운영체제 들여다보기: ps, top, free, df, vmstat 읽는 법"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "입문", "Linux", "top", "free", "모니터링"]
---

지금까지 배운 프로세스, 메모리, 디스크를 **실제 서버에서 눈으로 확인하는** 방법이다. 서버가 느릴 때 "무엇이 CPU를 먹는가, 메모리가 부족한가, 디스크가 찼는가"를 구분하는 것이 첫걸음이다.

## 1. 프로세스 보기: ps

```bash
ps aux                  # 모든 프로세스 (USER, PID, %CPU, %MEM, COMMAND)
ps aux | grep java      # java 프로세스 찾기
ps -ef --forest         # 부모-자식 관계를 트리로
```

`ps aux`의 주요 칸:

| 칸 | 의미 |
|---|---|
| PID | 프로세스 번호 |
| %CPU, %MEM | CPU와 메모리 사용률 |
| VSZ | 가상 메모리 크기(예약한 주소 공간, 실제 사용량이 아님) |
| RSS | **실제 RAM에 올라와 있는** 메모리 |
| STAT | 상태: `R` 실행·준비, `S` 대기(깨어날 수 있음), `D` 입출력 대기, `Z` 좀비 |

메모리 사용량을 볼 때는 VSZ가 아니라 **RSS**를 본다. [메모리 입문 글]({% post_url 2026-12-21-os-beginner-memory-basics %})의 가상/물리 주소 구분이 여기서 쓰인다. 상태 `D`가 많으면 디스크나 네트워크 파일 시스템 응답을 기다리는 프로세스가 많다는 뜻이다. `Z`(좀비)는 이미 끝났는데 부모가 종료 상태를 아직 회수하지 않은 프로세스다.

## 2. 실시간 현황: top

```bash
top                     # 실시간 갱신. q로 종료
```

```text
top - 10:00:01 up 12 days,  load average: 0.52, 0.48, 0.45
Tasks: 180 total,   1 running, 179 sleeping,   0 zombie
%Cpu(s):  5.0 us,  2.0 sy,  0.0 ni, 92.0 id,  1.0 wa
MiB Mem :  7900.0 total,  1200.0 free,  4100.0 used,  2600.0 buff/cache
```

### CPU 줄 읽는 법

| 값 | 의미 | 높으면 |
|---|---|---|
| `us` | 사용자 모드(내 애플리케이션) | 애플리케이션 연산이 무겁다 |
| `sy` | 커널 모드(시스템 콜, 컨텍스트 스위칭) | 시스템 콜·스위칭이 많다 |
| `id` | 놀고 있음 | (높을수록 여유) |
| `wa` | **I/O 대기** | 디스크·네트워크가 병목이다 |

CPU 100%가 `us`인지 `wa`인지에 따라 해결 방향이 완전히 다르다.

### load average

최근 1분, 5분, 15분 동안의 **실행 중이거나 실행을 기다리는 프로세스 수의 평균**이다. 기준은 **CPU 코어 수**다. 4코어 서버에서 load가 4면 꽉 찬 것이고, 8이면 일이 밀려 있다. `nproc`으로 코어 수를 확인한다. 1분 값이 15분 값보다 크면 부하가 늘어나는 중이다.

`top` 안에서 `M`은 메모리순, `P`는 CPU순 정렬, `1`은 코어별 표시다.

## 3. 메모리: free

```bash
free -h
```

```text
              total   used   free  shared  buff/cache  available
Mem:           7.7Gi  4.0Gi  1.2Gi  120Mi       2.5Gi      3.3Gi
Swap:          2.0Gi    0B   2.0Gi
```

- **free가 작다고 걱정할 필요는 없다.** 리눅스는 남는 메모리를 **파일 캐시(buff/cache)**로 활용해서 디스크 읽기를 빠르게 한다([파일 시스템 기초 글]({% post_url 2026-12-21-os-filesystem-inode-page-cache %})). 캐시는 프로그램이 메모리가 필요하면 바로 내놓는다.
- 진짜 여유는 **available**이다(바로 쓸 수 있는 메모리 추정값).
- **Swap 사용량이 계속 늘고 있다면** 메모리가 부족하다는 신호다([페이지 교체 글]({% post_url 2026-12-21-os-beginner-page-replacement %})의 스래싱).

## 4. 디스크: df, du

```bash
df -h                   # 파티션별 전체/사용/남은 용량
du -sh /var/log/*       # 폴더별 용량 (큰 것 찾기)
```

서버에서 갑자기 쓰기가 실패하면 **로그 파일이 디스크를 가득 채운 경우**가 흔하다. `df -h`로 `Use%`가 100%인 파티션을 찾고 `du`로 큰 폴더를 좁혀 간다. `df -i`는 inode 사용량을 보여 주며, 작은 파일이 너무 많아 inode가 바닥나는 경우도 있다.

## 5. 한눈에: vmstat

```bash
vmstat 1                # 1초마다 출력
```

```text
procs  ----memory----  --swap--  --io--  -system-  ---cpu---
 r  b   free   cache    si  so    bi  bo   in   cs  us sy id wa
 1  0  1200  2600       0   0    10  20  300  500   5  2 92  1
```

- `r`: 실행을 기다리는 프로세스 수(CPU 부족 신호), `b`: I/O 대기로 막힌 프로세스 수
- `si`/`so`: 스왑 인·아웃(0이 아니면 메모리 부족)
- `bi`/`bo`: 디스크 읽기·쓰기 블록 수
- `in`: 초당 인터럽트 수, `cs`: 초당 **컨텍스트 스위칭** 수([인터럽트 글]({% post_url 2026-12-21-os-beginner-interrupt-io %}) 참고)

## "서버가 느려요" 진단 순서

```text
1. top으로 CPU 줄 확인
   us 높음  → 애플리케이션이 CPU를 쓴다 → 프로파일링, 해당 프로세스 확인
   wa 높음  → I/O 병목 → 디스크(df, vmstat bi/bo), DB, 네트워크 확인
   id 높음인데 느림 → CPU 문제가 아니다 → 락 대기, 외부 호출 지연, 커넥션 풀 확인
2. free -h로 available, Swap 확인 → 메모리 부족 여부
3. df -h로 디스크 가득 찼는지 확인
4. 범인 프로세스를 ps/top에서 PID로 특정
```

Java 프로세스라면 여기에 더해 GC와 힙 상태를 본다([Java 메모리 누수 글]({% post_url 2026-10-30-java-jvm-memory-leak %})).

## 정리

- **ps**: 프로세스 목록과 상태, **top**: 실시간 CPU·메모리, **free**: 메모리, **df/du**: 디스크, **vmstat**: 시스템 전반의 흐름.
- CPU는 `us`/`sy`/`wa`를 구분해서 읽고, 메모리는 `free`가 아니라 `available`과 스왑을 본다.
- load average는 코어 수와 비교해서 해석한다.

## 스스로 점검 질문

1. `ps aux`에서 VSZ와 RSS의 차이는? 메모리 사용량을 볼 때 무엇을 보는가?
2. top의 `us`, `sy`, `wa`가 높을 때 각각 무엇을 의심하는가?
3. 4코어 서버에서 load average가 8이면 무슨 뜻인가?
4. `free`가 거의 0인데도 정상일 수 있는 이유는?
5. 서버에 쓰기가 갑자기 실패한다. 어떤 명령으로 어떻게 원인을 좁히는가?

## 참고

- Linux man pages: `ps(1)`, `top(1)`, `free(1)`, `df(1)`, `vmstat(8)`
- Brendan Gregg, Systems Performance
