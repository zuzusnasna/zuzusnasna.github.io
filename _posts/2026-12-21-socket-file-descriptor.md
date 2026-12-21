---
layout: post
title: "소켓과 파일 디스크립터: 소켓이 파일처럼 다뤄지는 이유와 ss, lsof로 확인하기"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "소켓", "파일 디스크립터", "Linux"]
---

서버가 "Too many open files" 오류를 내며 새 연결을 받지 못하는 상황이 있다. 파일을 연 것이 아닌데 왜 파일 얘기가 나올까? Unix 계열 운영체제에서는 소켓도 **파일 디스크립터(file descriptor, fd)**로 다루기 때문이다. 이 글은 fd의 개념, 소켓의 생애, 확인 명령어를 정리한다.

## 파일 디스크립터란

fd는 **프로세스가 열어 둔 입출력 대상을 가리키는 작은 정수**다. 일반 파일, 디렉터리, 파이프, 터미널, 소켓이 모두 fd로 표현된다. 프로세스마다 fd 테이블이 있고, 0은 표준 입력, 1은 표준 출력, 2는 표준 에러다.

```text
프로세스의 fd 테이블        커널
 0 ─→ 터미널(stdin)
 1 ─→ 터미널(stdout)
 3 ─→ 일반 파일 /var/log/app.log
 4 ─→ 소켓(LISTEN 0.0.0.0:8080)
 5 ─→ 소켓(ESTABLISHED 10.0.0.5:8080 ↔ 203.0.113.9:51234)
```

"모든 것을 파일로 본다"는 설계 덕분에 `read`, `write`, `close` 같은 같은 시스템 콜로 파일과 소켓을 모두 다룰 수 있다. 다만 소켓은 일반 파일과 달라서 `lseek`(위치 이동)은 되지 않는다.

## 소켓의 생애(TCP 서버)

```text
socket()  → fd 생성
bind()    → IP:포트 지정
listen()  → 연결 대기 상태(LISTEN)로 전환
accept()  → 완료된 연결 하나를 꺼내 "새 fd"를 반환
read()/write()  → 새 fd로 데이터 송수신
close()   → fd 반납
```

핵심은 `accept()`가 **새 fd를 돌려준다**는 점이다. 8080 포트를 기다리는 소켓(리스닝 소켓) 하나와, 클라이언트마다 하나씩 생기는 연결 소켓은 별개다. 따라서 동시 연결이 1,000개면 서버는 대략 1,000개 이상의 fd를 쓴다. 연결은 4-tuple(출발지 IP·포트, 목적지 IP·포트)로 구분하므로 서버 포트 하나로 많은 연결을 받을 수 있다.

## fd 한도

- 프로세스당 열 수 있는 fd 수에는 한도가 있다. `ulimit -n`으로 확인하며, 흔한 기본값은 1024다. 넘으면 `EMFILE`(Too many open files)이 난다.
- 시스템 전체 한도는 별도로 있다(`ENFILE`).
- 소켓을 `close()`하지 않고 방치하면 fd가 누수된다. 앞 글의 `CLOSE_WAIT` 누적과 같은 원인에서 나오는 경우가 많다.
- systemd 서비스나 컨테이너에서는 `LimitNOFILE`, `--ulimit nofile` 등으로 따로 정해진다.

## 확인하는 방법

```bash
# 리스닝 중인 TCP 소켓과 프로세스 (l: listen, n: 숫자, t: tcp, p: 프로세스)
sudo ss -lntp

# 연결 상태별 개수
ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c

# 특정 포트를 쓰는 프로세스
sudo lsof -i :8080

# 프로세스 하나가 연 fd 목록과 개수
ls -l /proc/<PID>/fd | head
ls /proc/<PID>/fd | wc -l

# 그 프로세스의 한도
grep "open files" /proc/<PID>/limits
```

`ss`는 소켓 상태에 초점을 두고, `lsof`는 "이 프로세스가 연 모든 것(파일 포함)"에 초점을 둔다. 포트 충돌을 추적하는 순서는 [Linux 포트 충돌과 프로세스를 찾는 방법]({% post_url 2026-10-30-linux-process-port %}) 글에서 정리했고, 이 글은 그 아래에서 일어나는 일을 설명한다.

## Java에서는

Java의 `ServerSocket`, `Socket`, NIO의 `SocketChannel`도 결국 OS의 소켓 fd를 감싼 객체다. 스트림이나 채널을 닫지 않으면 fd가 반납되지 않는다. try-with-resources가 필요한 이유가 메모리뿐 아니라 fd 한도에도 있다. NIO에서 많은 채널을 한 스레드가 감시하는 방식은 [I/O 모델과 멀티플렉싱]({% post_url 2026-12-21-io-models-select-poll-epoll %}) 글에서 다룬다.

## 내 프로젝트와 연결

pAIr의 WebSocket처럼 오래 열려 있는 연결은 접속자 수만큼 fd를 점유한다. 20명 부하 시험 수준에서는 한도가 문제 되지 않겠지만, 접속자가 수천~수만이 되면 fd 한도와 연결당 메모리가 설계 조건이 된다. 이 계산은 직접 측정하기 전에는 추정일 뿐이다.

## 스스로 점검 질문

1. 파일 디스크립터란 무엇이고 0, 1, 2는 무엇인가?
2. `accept()`가 반환하는 fd와 `listen()`을 건 fd는 어떻게 다른가?
3. 서버 포트 하나로 수천 개 클라이언트를 받을 수 있는 이유는?
4. "Too many open files"가 나면 무엇을 어떤 순서로 확인하겠는가?
5. `ss`와 `lsof`는 각각 언제 쓰는가?

## 참고

- Linux man-pages: socket(7), socket(2), accept(2), ss(8), lsof(8), proc(5), getrlimit(2)
- W. Richard Stevens, UNIX Network Programming
