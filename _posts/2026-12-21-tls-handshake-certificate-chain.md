---
layout: post
title: "TLS 1.3 핸드셰이크와 인증서 체인: 키 교환, 포워드 시크리시, 검증 과정"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "TLS", "HTTPS", "인증서", "포워드 시크리시"]
---

[Caddy로 HTTPS 적용하기]({% post_url 2026-12-14-caddy-자동-https와-리버스-프록시 %}) 글은 TLS의 개요와 인증서 발급을 다뤘다. 이 글은 연결 과정 자체를 TLS 1.3 기준으로 조금 더 정확하게 정리한다. 앞서 본 [암호화 기초]({% post_url 2026-12-21-security-crypto-basics %})의 도구들이 어떻게 조합되는지 보는 글이다.

## TLS가 하는 일과 위치

TLS는 TCP 위, HTTP 아래에서 동작한다. TCP 연결이 맺어진 뒤([TCP 글]({% post_url 2026-12-21-tcp-connection-reliability %})) TLS 핸드셰이크를 하고, 그 뒤에 HTTP 메시지를 암호화해서 보낸다. 보장하는 것은 기밀성, 무결성, 서버 인증이다.

## TLS 1.3 핸드셰이크 (단순화)

```text
클라이언트                                      서버
  │ ClientHello                                   │
  │  (지원 암호 스위트, 키 교환 공개값(key_share), │
  │   SNI=접속할 도메인, ALPN=h2,http/1.1)  ────→ │
  │                                               │
  │ ←── ServerHello (선택한 스위트, 서버의 key_share)
  │     ── 여기서부터 암호화 ──
  │ ←── Certificate (인증서 체인)
  │ ←── CertificateVerify (개인키로 서명)
  │ ←── Finished
  │ Finished ───────────────────────────────→ │
  │ ═══ 애플리케이션 데이터(HTTP) 암호화 전송 ═══ │
```

- 클라이언트가 ClientHello에서 **키 교환용 공개값을 미리** 보내므로 TLS 1.3은 핸드셰이크가 왕복 1회(1-RTT)로 끝난다. 1.2는 일반적으로 2회였다.
- 키 교환은 **ECDHE**(임시 키를 쓰는 타원곡선 디피-헬만)다. 양쪽이 공개값만 주고받고도 같은 비밀을 계산해, 그것에서 세션 키를 만든다. 비밀 자체는 네트워크에 오가지 않는다.
- **포워드 시크리시**: 세션마다 임시 키를 쓰므로 나중에 서버의 개인키가 유출되어도 과거에 녹화해 둔 통신은 복호화할 수 없다.
- **SNI**: 한 IP에서 여러 도메인을 운영하는 서버가 어느 도메인의 인증서를 줄지 알도록 클라이언트가 도메인을 알린다.
- **ALPN**: 위에서 쓸 프로토콜(`h2`, `http/1.1`)을 협상한다. [HTTP/2 글]({% post_url 2026-12-21-http1-http2-keep-alive %})에서 본 협상이 여기서 일어난다.
- 이전에 연결한 서버에는 세션 재개(PSK)로 핸드셰이크를 줄일 수 있고, 0-RTT 데이터는 **재전송 공격에 취약**해서 멱등한 요청에만 써야 한다.

## 인증서 검증

서버는 **인증서 체인**을 보낸다.

```text
루트 CA 인증서 (브라우저/OS의 신뢰 저장소에 이미 있음)
   └─ 중간 CA 인증서 (루트가 서명)
        └─ 서버 인증서 (중간 CA가 서명, 도메인과 공개키 포함)
```

클라이언트는 다음을 확인한다.

1. 서버 인증서의 서명이 중간 CA로, 중간 CA의 서명이 신뢰하는 루트로 이어지는가.
2. 인증서 이름(SAN)에 접속한 도메인이 들어 있는가.
3. 유효 기간 안인가.
4. 폐기되지 않았는가(CRL, OCSP 등의 방식이 있고 클라이언트별 동작이 다르다).
5. `CertificateVerify`의 서명이 인증서의 공개키로 검증되는가. 이로써 서버가 그 공개키의 **개인키를 실제로 가졌음**이 증명된다.

서버가 **중간 CA 인증서를 빼고** 서버 인증서만 보내면, 일부 클라이언트(특히 Java, curl, 오래된 단말)는 체인을 완성하지 못해 오류가 난다. 브라우저에서는 되는데 서버끼리 호출하면 실패하는 흔한 원인이다.

## 직접 확인

```bash
openssl s_client -connect example.com:443 -servername example.com -showcerts
curl -v https://example.com 2>&1 | grep -E "TLS|subject|issuer|expire"
```

출력에서 협상된 TLS 버전, 암호 스위트, 체인의 발급자 순서를 볼 수 있다.

## 스스로 점검 질문

1. TLS 1.3 핸드셰이크에서 왕복이 1회로 줄 수 있는 이유는?
2. ECDHE가 포워드 시크리시를 주는 원리는?
3. 클라이언트는 서버 인증서의 신뢰를 어떤 단계로 판단하는가?
4. SNI와 ALPN은 각각 무엇을 위한 확장인가?
5. 브라우저는 되는데 서버 간 호출에서 인증서 오류가 난다면 무엇을 의심하겠는가?

## 참고

- RFC 8446, The Transport Layer Security (TLS) Protocol Version 1.3
- RFC 5280 (X.509 인증서), RFC 7301 (ALPN), RFC 6066 (SNI)
- OpenSSL 문서: s_client
