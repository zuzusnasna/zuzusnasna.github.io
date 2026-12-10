---
layout: post
title: "WebRTC의 동작 원리: NAT 통과(STUN·TURN)와 시그널링"
date: 2026-12-11 00:00:00 +0900
categories: [Backend]
section: backend-messaging
tags: [WebRTC, STUN, TURN, ICE, NAT, 시그널링]
---

## 1. WebRTC란?

**WebRTC(Web Real-Time Communication)** 는 브라우저끼리 서버를 거치지 않고 **영상·음성·데이터를 P2P로 직접 주고받는** 표준 기술이다. 화상 통화, 화면 공유, 파일 전송 등에 쓰인다.

| 구분 | WebSocket | WebRTC |
|------|-----------|--------|
| 통신 구조 | 클라이언트 ↔ 서버 | 클라이언트 ↔ 클라이언트 (P2P) |
| 전송 프로토콜 | TCP | 주로 UDP (SRTP, SCTP) |
| 주 용도 | 채팅, 알림 | 영상·음성, 저지연 데이터 |
| 서버 부하 | 모든 메시지가 서버를 통과 | 미디어는 서버를 통과하지 않음 |

다만 P2P 연결을 맺으려면 **서로의 주소를 알아야** 하고, 이 과정에 서버가 필요하다. 이것이 WebRTC에서 가장 어려운 부분이다.

## 2. 전체 연결 흐름

```text
        ┌────────── 시그널링 서버 (WebSocket) ──────────┐
        │   SDP(Offer/Answer), ICE Candidate 전달      │
        ▼                                               ▼
   [Peer A] ◀──────── STUN: 내 공인 주소는? ────────▶ [Peer B]
        │                                               │
        └───────── 직접 연결 (P2P) ─────────────────────┘
                   실패 시 → TURN 서버 중계
```

1. 두 Peer가 시그널링 서버로 연결 정보를 교환한다.
2. 각자 STUN 서버로 자신의 공인 주소를 알아낸다.
3. 가능한 연결 경로를 모두 시도해 가장 좋은 경로를 선택한다(ICE).
4. 직접 연결이 불가능하면 TURN 서버가 데이터를 중계한다.

## 3. 시그널링 (Signaling)

WebRTC 표준은 **시그널링 방법을 정의하지 않는다.** 연결 정보를 교환할 수단은 개발자가 직접 구현한다. 보통 WebSocket(Spring에서는 STOMP)을 쓴다.

교환하는 정보는 두 가지다.

| 정보 | 내용 |
|------|------|
| SDP (Session Description) | 사용할 코덱, 미디어 종류 등 세션 정보. Offer/Answer 형태로 교환 |
| ICE Candidate | 상대가 나에게 접속할 수 있는 후보 주소(IP:포트) |

```text
A → 서버 → B : Offer (SDP)
B → 서버 → A : Answer (SDP)
A ⇄ 서버 ⇄ B : ICE Candidate (여러 개, 수시로)
```

시그널링이 끝나면 서버는 연결에서 빠지고, 이후 미디어는 Peer 사이로 직접 흐른다.

## 4. NAT가 문제인 이유

대부분의 기기는 공유기 뒤의 **사설 IP**(192.168.x.x)를 쓴다. 외부에서는 이 주소로 직접 접속할 수 없다.

```text
[Peer A 192.168.0.5] ── 공유기(NAT, 공인 IP 203.0.113.1) ── 인터넷
```

NAT는 **안에서 밖으로 나가는 연결만** 허용하고, 밖에서 먼저 들어오는 연결은 막는 것이 기본이다. 두 Peer가 모두 NAT 뒤에 있으면 서로 먼저 접속할 수 없다. 이를 해결하는 기술이 NAT 통과(NAT Traversal)이고, 흔히 말하는 터널링 개념이 여기에 해당한다.

## 5. STUN 서버

**STUN(Session Traversal Utilities for NAT)** 은 "인터넷에서 본 내 공인 IP와 포트가 무엇인지" 알려주는 서버다.

```text
Peer A → STUN 서버 : 내 주소 알려줘
STUN 서버 → Peer A : 당신은 203.0.113.1:54321 로 보입니다
```

- 알아낸 공인 주소를 ICE Candidate로 상대에게 전달해 **홀 펀칭(Hole Punching)** 을 시도한다.
- 주소만 알려주는 가벼운 서버라 비용이 낮고, Google 등의 공개 STUN 서버를 써도 된다.
- 미디어는 중계하지 않는다.

```text
stun:stun.l.google.com:19302
```

### 홀 펀칭

양쪽이 서로의 공인 주소로 **동시에** 패킷을 보내면, 각 NAT가 "내가 먼저 보낸 연결의 응답"으로 인식해 통과시켜 준다.

하지만 NAT 종류에 따라 실패한다. 특히 **대칭형 NAT(Symmetric NAT)** 는 목적지마다 외부 포트를 다르게 할당해, STUN으로 알아낸 포트를 상대가 쓸 수 없다. 기업망, 일부 이동통신망이 이에 해당한다.

## 6. TURN 서버

**TURN(Traversal Using Relays around NAT)** 은 직접 연결이 불가능할 때 **미디어 데이터를 대신 전달(Relay)** 하는 서버다.

```text
Peer A ──▶ TURN 서버 ──▶ Peer B
```

| 구분 | STUN | TURN |
|------|------|------|
| 역할 | 내 공인 주소 확인 | 데이터 중계 |
| 미디어 통과 | 통과하지 않음 | 모두 통과 |
| 서버 비용 | 매우 낮음 | 높음 (대역폭 부담) |
| 연결 성공률 | NAT 종류에 따라 실패 | 거의 항상 성공 |
| 사용 시점 | 항상 먼저 시도 | 직접 연결 실패 시 최후 수단 |

TURN은 모든 영상 트래픽을 서버가 받아 다시 보내므로 **대역폭 비용이 가장 큰 부분**이다. 보통 전체 연결의 10~20% 정도가 TURN을 사용한다고 알려져 있다.

TURN은 인증이 필요하다. 아무나 쓰게 두면 남의 트래픽 중계에 악용되므로, 사용자명과 비밀번호(또는 시간 제한이 있는 임시 자격 증명)를 발급한다.

## 7. ICE: 최적의 경로 선택

**ICE(Interactive Connectivity Establishment)** 는 가능한 경로를 모두 수집해 시도하고 가장 좋은 것을 고르는 프레임워크다.

| Candidate 종류 | 설명 | 우선순위 |
|----------------|------|----------|
| host | 내 로컬(사설) 주소 | 높음 (같은 네트워크일 때) |
| srflx | STUN으로 알아낸 공인 주소 | 중간 |
| relay | TURN 서버가 할당한 중계 주소 | 낮음 (최후 수단) |

```text
같은 공유기 안      → host 로 직접 연결
서로 다른 일반 NAT  → srflx 로 홀 펀칭
대칭형 NAT·방화벽   → relay (TURN) 로 중계
```

TURN은 비용이 들기 때문에 **host → srflx → relay 순으로 시도**하고, 앞 단계가 실패했을 때만 사용한다.

## 8. 브라우저 코드 예 (RTCPeerConnection)

```javascript
const pc = new RTCPeerConnection({
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    {
      urls: 'turn:turn.example.com:3478',
      username: 'user',
      credential: 'pass'
    }
  ]
});

// 내 영상·음성 추가
const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
stream.getTracks().forEach(track => pc.addTrack(track, stream));

// ICE Candidate가 생길 때마다 시그널링 서버로 전달
pc.onicecandidate = e => {
  if (e.candidate) signaling.send({ type: 'candidate', candidate: e.candidate });
};

// 상대 영상 수신
pc.ontrack = e => { remoteVideo.srcObject = e.streams[0]; };

// 호출하는 쪽: Offer 생성
const offer = await pc.createOffer();
await pc.setLocalDescription(offer);
signaling.send({ type: 'offer', sdp: offer });
```

받는 쪽은 Offer를 `setRemoteDescription`으로 적용한 뒤 `createAnswer`로 Answer를 만들어 돌려보낸다.

## 9. coturn으로 TURN 서버 구축

오픈소스 **coturn**이 사실상 표준이다. Docker로 간단히 띄울 수 있다.

```bash
docker run -d --name coturn --network=host coturn/coturn \
  -n --realm=example.com \
  --listening-port=3478 \
  --min-port=49152 --max-port=65535 \
  --lt-cred-mech --user=user:pass \
  --fingerprint --no-cli
```

```text
# 방화벽(보안 그룹)에서 열어야 하는 포트
3478        (TCP/UDP)  STUN/TURN 시그널
49152-65535 (UDP)      중계용 미디어 포트 범위
5349        (TCP)      TLS(TURNS), 사용 시
```

- 서버는 **공인 IP**를 가져야 한다. AWS EC2라면 탄력적 IP를 연결하고, 보안 그룹에서 위 포트를 열어 준다.
- `--user=user:pass`처럼 고정 계정은 테스트용이다. 운영에서는 `use-auth-secret`으로 **만료되는 임시 자격 증명**을 서버에서 발급한다.
- 방화벽이 UDP를 모두 막는 환경에서는 TCP 443 기반의 TURNS(TLS)로 우회할 수 있다.

## 10. 규모가 커질 때: P2P 한계와 SFU

P2P 구조는 참여자가 늘면 부담이 커진다.

| 구조 | 설명 | 특징 |
|------|------|------|
| Mesh (P2P) | 모든 참가자가 서로 직접 연결 | N명이면 각자 N-1개 연결. 4~5명이 한계 |
| SFU | 서버가 받은 영상을 선택적으로 전달 | 업로드는 1개, 다자간 회의에 적합 (mediasoup, Janus, LiveKit) |
| MCU | 서버가 영상을 합성해 하나로 전달 | 클라이언트 부담은 작지만 서버 CPU 비용이 큼 |

3명 이상의 화상 회의는 대부분 SFU 구조를 쓴다.

## 11. 정리

| 항목 | 내용 |
|------|------|
| WebRTC | 브라우저 간 P2P 실시간 영상·음성·데이터 통신 |
| 시그널링 | SDP와 ICE Candidate 교환. 표준 외 영역이라 직접 구현 (WebSocket) |
| NAT 문제 | 사설 IP 뒤에 있어 외부에서 먼저 접속 불가 |
| STUN | 내 공인 주소를 알려줌. 홀 펀칭으로 직접 연결 시도 |
| TURN | 직접 연결 실패 시 데이터 중계. 비용이 크지만 성공률이 높음 |
| ICE | host → srflx → relay 순으로 최적 경로 선택 |
| 다자간 | Mesh는 소규모만 가능, 보통 SFU 사용 |
