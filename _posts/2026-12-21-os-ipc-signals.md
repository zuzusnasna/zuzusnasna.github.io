---
layout: post
title: "프로세스 간 통신(IPC)과 시그널: 파이프, 공유 메모리, 소켓, SIGTERM과 SIGKILL"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "IPC", "파이프", "공유 메모리", "시그널"]
---

프로세스는 주소 공간이 분리되어 있어 서로의 메모리를 직접 읽을 수 없다([프로세스와 스레드 글]({% post_url 2026-12-21-process-thread-context-switch-syscall %})). 프로세스끼리 데이터를 주고받으려면 커널이 제공하는 통로가 필요하다. 이것이 **IPC(Inter-Process Communication)**다.

## 주요 IPC 방식

| 방식 | 특징 | 예 |
|------|------|----|
| 파이프 | 한 방향 바이트 스트림. 부모-자식 등 관련 프로세스 사이 | 셸의 `\|` 연결 |
| 이름 있는 파이프(FIFO) | 파일 시스템에 이름이 있어 무관한 프로세스도 사용 | `mkfifo` |
| 메시지 큐 | 메시지 단위로 주고받음 | POSIX/System V 메시지 큐 |
| 공유 메모리 | 같은 물리 메모리를 여러 프로세스의 주소 공간에 매핑 | `mmap`, `shm_open` |
| 소켓 | 네트워크와 같은 API. 같은 호스트에서는 **Unix 도메인 소켓** | Docker 데몬 소켓, DB 로컬 접속 |
| 시그널 | 짧은 비동기 알림 | `SIGTERM` |

- **공유 메모리**는 데이터를 커널을 거쳐 복사하지 않아 가장 빠르다. 대신 동시에 접근하므로 [세마포어나 뮤텍스]({% post_url 2026-12-21-os-synchronization-deadlock %})로 직접 동기화해야 한다.
- 파이프·메시지 큐·소켓은 커널이 버퍼링과 동기화를 해 주어 안전하지만 데이터 복사 비용이 든다.
- 같은 호스트 안의 통신도 소켓으로 하면 [소켓과 fd]({% post_url 2026-12-21-socket-file-descriptor %})와 같은 방식으로 다룰 수 있다. Unix 도메인 소켓은 네트워크 스택(TCP/IP 처리)을 거치지 않는다.

셸의 파이프를 예로 보면 두 프로세스가 파이프로 연결된다.

```bash
ps aux | grep java | wc -l
# ps의 stdout → grep의 stdin, grep의 stdout → wc의 stdin
```

앞 프로세스의 출력이 커널의 파이프 버퍼를 거쳐 뒤 프로세스의 입력이 된다. 버퍼가 차면 쓰는 쪽이, 비면 읽는 쪽이 블로킹된다.

## 시그널

시그널은 커널이나 다른 프로세스가 프로세스에 보내는 짧은 비동기 알림이다. 프로세스는 핸들러로 받아 처리하거나 기본 동작(종료 등)을 따른다.

| 시그널 | 번호(Linux) | 의미 | 잡을 수 있는가 |
|--------|------------|------|---------------|
| SIGINT | 2 | 터미널의 Ctrl+C | 가능 |
| SIGTERM | 15 | 정상 종료 요청 (`kill`의 기본) | 가능 |
| SIGKILL | 9 | 강제 종료 | **불가** |
| SIGHUP | 1 | 터미널 끊김, 설정 재로드 관례 | 가능 |

`kill <PID>`는 SIGTERM을 보내고, `kill -9 <PID>`는 SIGKILL을 보낸다. SIGKILL은 프로세스가 처리할 기회 없이 커널이 즉시 종료시키므로 진행 중이던 요청 처리, 파일 닫기, 트랜잭션 정리를 하지 못한다. 그래서 먼저 SIGTERM으로 정리할 시간을 주고 그래도 안 끝날 때만 SIGKILL을 쓴다.

## 서버 종료에 적용하기

- Docker는 `docker stop` 때 컨테이너의 PID 1 프로세스에 SIGTERM을 보내고, 기본 10초 안에 끝나지 않으면 SIGKILL을 보낸다.
- JVM은 SIGTERM을 받으면 셧다운 훅을 실행하고 종료한다. Spring Boot는 `server.shutdown=graceful` 설정으로 처리 중인 요청을 마친 뒤 종료하도록 할 수 있다.
- 컨테이너에서 셸 스크립트가 PID 1이면 시그널이 자식(JVM)에게 전달되지 않을 수 있어, `exec`로 실행하거나 JSON 형식의 `ENTRYPOINT`를 쓴다. 배포 시 종료가 항상 10초씩 걸린다면 이를 의심한다.
- 무중단 배포의 연결 정리는 [Blue-Green 배포 글]({% post_url 2026-12-10-zero-downtime-blue-green-deployment %})과 이어진다.

## 스스로 점검 질문

1. 프로세스끼리 메모리를 직접 공유하지 못하는 이유와 IPC가 필요한 이유는?
2. 파이프, 공유 메모리, 소켓의 차이와 각각이 적합한 경우는?
3. 공유 메모리가 가장 빠르지만 위험한 이유는?
4. SIGTERM과 SIGKILL의 차이와, 왜 SIGTERM을 먼저 보내야 하는가?
5. 컨테이너가 종료될 때 항상 10초가 걸린다면 어떤 원인을 의심하겠는가?

## 참고

- Linux man-pages: pipe(7), signal(7), shm_overview(7), unix(7), kill(1)
- Docker 문서: docker stop
- Spring Boot 문서: Graceful Shutdown
