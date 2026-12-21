---
layout: post
title: "I/O 모델: 블로킹과 논블로킹, select·poll·epoll, Java NIO·Netty·Nginx의 방식"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--운영체제"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "운영체제"
tags: ["CS", "운영체제", "I/O 모델", "epoll", "NIO", "Netty", "Nginx"]
---

연결이 수천 개인 서버를 "연결당 스레드 하나"로 만들면 대부분의 스레드는 데이터를 기다리며 잠들어 있다. 이 낭비를 줄이는 방법이 I/O 멀티플렉싱이다. Java NIO의 `Selector`, Netty, Nginx가 모두 이 원리를 쓴다.

## I/O에는 두 단계가 있다

소켓에서 읽는 경우를 보면 다음 두 단계다.

1. **데이터가 준비될 때까지 대기**(네트워크에서 도착해 커널 버퍼에 쌓임)
2. **커널 버퍼에서 사용자 버퍼로 복사**

I/O 모델은 이 두 단계에서 호출한 스레드가 어떻게 행동하느냐로 나뉜다.

## 모델 비교

| 모델 | 동작 | 특징 |
|------|------|------|
| 블로킹 | `read()`가 데이터가 올 때까지 스레드를 재운다 | 단순하지만 연결당 스레드가 필요 |
| 논블로킹 | 데이터가 없으면 `EAGAIN`/`EWOULDBLOCK`을 즉시 반환 | 계속 물어보면(busy polling) CPU 낭비 |
| I/O 멀티플렉싱 | 여러 fd를 한꺼번에 감시하다 준비된 것만 알려 줌 | 스레드 하나로 많은 연결 처리 |
| 비동기 I/O | 요청만 하고 완료 시 통보(복사까지 커널이 수행) | Linux의 `io_uring` 등. 구현·성숙도 차이가 있다 |

여기서 "비동기"와 "논블로킹"은 다르다. 논블로킹은 준비 여부를 호출자가 확인해야 하고, 비동기는 완료를 통보받는다.

## select, poll, epoll

모두 "어떤 fd가 읽기/쓰기 준비가 됐는가"를 알려 주는 시스템 콜이다.

- **select**: fd 집합을 비트맵(`fd_set`)으로 넘긴다. 감시 가능한 fd 번호가 `FD_SETSIZE`(보통 1024) 미만으로 제한되고, 호출마다 집합을 커널로 복사하며 결과를 찾으려고 전체를 훑는다.
- **poll**: `pollfd` 배열을 넘겨 개수 제한은 없지만, 호출마다 배열 전체를 전달·순회하는 O(n) 구조는 그대로다.
- **epoll**(Linux): 감시 대상을 커널에 한 번 등록하고(`epoll_ctl`), `epoll_wait`는 **준비된 fd만** 돌려준다. 연결이 많고 활성 연결이 적을수록 유리하다.

```text
int ep = epoll_create1(0);
epoll_ctl(ep, EPOLL_CTL_ADD, listen_fd, &event);      // 등록은 한 번
while (1) {
    n = epoll_wait(ep, events, MAX, -1);              // 준비된 것만 반환
    for (i = 0; i < n; i++) { /* accept 또는 read 처리 */ }
}
```

epoll에는 두 가지 통지 방식이 있다. **레벨 트리거**(기본)는 읽을 데이터가 남아 있는 한 계속 알려 주고, **엣지 트리거**(`EPOLLET`)는 상태가 바뀔 때 한 번만 알려 주므로 논블로킹 fd를 `EAGAIN`이 나올 때까지 모두 읽어야 한다.

주의할 점: epoll은 소켓, 파이프 등에는 쓸 수 있지만 **일반 파일에는 등록할 수 없다**. 디스크 파일 읽기는 이벤트 루프를 막을 수 있어, 이벤트 기반 서버도 파일 I/O는 별도 스레드 풀에 맡기는 경우가 많다.

## 실제 구현에서

- **Java NIO**: `Selector`가 이 역할을 한다. Linux의 JDK는 내부적으로 epoll을 쓴다. 채널을 논블로킹으로 바꿔 `Selector`에 등록하고 `select()`로 준비된 채널만 처리한다. 파일 쪽 NIO는 [Java NIO 글]({% post_url 2026-10-30-java-nio %})과 [FileChannel 글]({% post_url 2026-10-30-java-nio-filechannel %})에 정리했다.
- **Netty**: NIO 위에 이벤트 루프(소수 스레드가 여러 채널을 담당)와 파이프라인을 얹은 프레임워크다. Linux 전용 네이티브 epoll 전송도 제공한다. Spring WebFlux의 서버 기본 구현이 Netty라서 [WebFlux 동작 원리]({% post_url 2026-11-03-Spring-WebFlux의-동작-원리와-실습 %})와 이어진다.
- **Nginx**: 마스터 프로세스와 소수의 워커 프로세스로 구성되고, 각 워커가 이벤트 기반으로 많은 연결을 처리한다. Linux에서는 epoll을 쓴다. [Nginx 리버스 프록시 글]({% post_url 2026-10-30-nginx-reverse-proxy %})의 앞단 배치가 가능한 이유다.
- **Tomcat(Spring MVC 기본)**: NIO 커넥터가 연결 감시는 소수 스레드가 하고, 요청 처리는 스레드 풀에서 한다(Spring Boot의 `server.tomcat.threads.max` 기본값이 200으로 알려져 있으며, 사용 버전의 설정 문서로 확인한다). 처리 중 블로킹 호출(DB, 외부 API)을 하면 그 워커 스레드가 묶인다.

이벤트 루프 모델의 약점도 알아야 한다. 핸들러 안에서 오래 걸리거나 블로킹하는 작업을 하면 그 루프가 담당하는 모든 연결이 지연된다.

## 내 프로젝트와 연결

pAIr 비전 서버는 WebSocket으로 여러 응시자의 사진을 받고 "큐 길이 1, 밀리면 오래된 사진 버림"으로 처리량을 조절했다. 오래 열린 많은 연결을 소수 스레드로 감시하는 이벤트 기반 모델과, 처리가 밀릴 때 대기열을 제한하는 설계는 같은 문제의식(대기하는 자원을 줄이고 과부하를 제어)에서 나온다. 다만 이 서버가 내부적으로 어떤 이벤트 루프 구현을 쓰는지는 이 글에서 검증하지 않았다.

## 스스로 점검 질문

1. 블로킹, 논블로킹, 비동기의 차이를 "데이터 준비 대기"와 "복사" 두 단계로 설명해 보라.
2. select의 한계와 epoll이 이를 개선한 방식은?
3. 레벨 트리거와 엣지 트리거의 차이는? 엣지 트리거에서 왜 `EAGAIN`까지 읽어야 하는가?
4. 이벤트 루프 안에서 블로킹 호출을 하면 어떤 문제가 생기는가?
5. Tomcat 스레드 풀 모델과 Netty 이벤트 루프 모델은 어떤 상황에서 각각 유리한가?

## 참고

- Linux man-pages: select(2), poll(2), epoll(7), fcntl(2)
- Nginx 문서: Connection processing methods, https://nginx.org/en/docs/events.html
- Netty 프로젝트 문서: https://netty.io
- W. Richard Stevens, UNIX Network Programming, I/O Models 장
