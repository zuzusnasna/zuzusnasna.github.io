---
layout: post
title: "[네트워크 입문 16] SSH와 이메일 프로토콜: 서버에 안전하게 접속하고 메일이 전달되는 길"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--네트워크"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "네트워크"
tags: ["CS", "네트워크", "입문", "SSH", "SMTP", "IMAP", "이메일"]
---

HTTP 말고도 개발자가 자주 만나는 응용 계층 프로토콜이 있다. 서버를 관리할 때 쓰는 **SSH**와, 서비스에서 인증 메일을 보낼 때 쓰는 **이메일 프로토콜**을 정리한다.

## SSH: 원격 서버를 안전하게 조종한다

**SSH(Secure Shell)**는 원격 컴퓨터의 터미널에 **암호화된 통신**으로 접속하는 프로토콜이다. 기본 포트는 22번이다. 예전의 `telnet`은 비밀번호까지 평문으로 보냈지만, SSH는 모든 내용을 암호화한다([HTTPS 입문 글]({% post_url 2026-12-21-net-beginner-https-basics %})과 같은 원리).

```bash
ssh kim@203.0.113.5              # 서버에 접속 (사용자 kim)
ssh -p 2222 kim@203.0.113.5      # 포트가 22가 아닐 때
ssh kim@server 'df -h'           # 접속해서 명령 한 줄만 실행하고 종료
scp app.jar kim@server:/opt/app/ # 파일을 암호화해서 복사
```

### 인증 방법 두 가지

1. **비밀번호**: 간단하지만 무차별 대입 공격에 취약하다. 인터넷에 열린 서버에서는 하루에도 수천 건의 로그인 시도가 들어온다.
2. **공개키 인증(권장)**: 키 쌍을 만들어 **공개키는 서버에, 개인키는 내 PC에** 둔다.

```bash
ssh-keygen -t ed25519 -C "my-laptop"     # 키 쌍 생성 (~/.ssh/id_ed25519, id_ed25519.pub)
ssh-copy-id kim@server                    # 공개키를 서버의 ~/.ssh/authorized_keys에 등록
ssh kim@server                            # 이후 비밀번호 없이 접속
```

동작 원리: 서버가 무작위 값을 보내면 클라이언트가 **개인키로 서명**해서 돌려주고, 서버가 등록된 공개키로 검증한다. 개인키는 네트워크로 전송되지 않는다. **개인키(`id_ed25519`)는 절대 공유하거나 저장소에 올리지 않는다.**

### 처음 접속할 때의 경고

```text
The authenticity of host '203.0.113.5' can't be established.
ED25519 key fingerprint is SHA256:xxxx...
Are you sure you want to continue connecting (yes/no)?
```

처음 만나는 서버의 **호스트 키 지문**이 맞는지 확인하라는 뜻이다(사칭 서버 방지). 한번 수락하면 `~/.ssh/known_hosts`에 저장되고, 이후 지문이 바뀌면 "중간자 공격 가능성" 경고가 뜬다. 서버를 재설치해서 바뀐 경우가 아니라면 무시하지 않는다.

### 서버 보안 설정(운영 기본)

- `PasswordAuthentication no`로 비밀번호 로그인을 막고 공개키만 허용한다.
- `PermitRootLogin no`로 root 직접 로그인을 막고, 일반 사용자 + `sudo`를 쓴다.
- 보안 그룹/방화벽에서 **22번 포트는 내 IP 대역에만** 연다([방화벽 글]({% post_url 2026-12-21-net-beginner-firewall-proxy-vpn %})).

### SSH 터널링

SSH 연결을 이용해 다른 포트를 안전하게 이어 줄 수 있다. 외부에 DB 포트를 열지 않고 접속할 때 유용하다.

```bash
# 내 PC의 3307 포트 → SSH 서버를 거쳐 → 서버 쪽의 DB(localhost:3306)
ssh -L 3307:localhost:3306 kim@server
# 이제 내 PC에서 localhost:3307로 MySQL에 접속하면 암호화된 터널로 서버의 DB에 닿는다
```

## 이메일: 세 가지 프로토콜의 역할

이메일은 보내는 프로토콜과 받는 프로토콜이 **나뉘어** 있다.

| 프로토콜 | 역할 | 포트 |
|---|---|---|
| **SMTP** | **보낼 때** 쓴다. 메일 서버끼리 전달할 때도 사용 | 25(서버 간), 587(제출, STARTTLS), 465(TLS) |
| **IMAP** | **받을 때** 서버에 메일을 두고 여러 기기에서 동기화 | 143, 993(TLS) |
| **POP3** | 받아서 **내려받고** 보통 서버에서 지운다 | 110, 995(TLS) |

### 메일이 전달되는 길

```text
kim@a.com 이 lee@b.com 에게 보낸다

1. kim의 메일 프로그램 ──SMTP──→ a.com의 메일 서버
2. a.com 서버가 DNS에서 b.com의 MX 레코드로 b.com의 메일 서버를 찾는다
3. a.com 서버 ──SMTP──→ b.com의 메일 서버 (lee의 우편함에 저장)
4. lee의 메일 프로그램 ──IMAP──→ b.com 서버에서 메일을 가져온다
```

**MX 레코드**가 메일 서버를 알려 준다는 점이 [DNS 입문 글]({% post_url 2026-12-21-net-beginner-dns-basics %})과 이어진다.

### 서비스에서 메일을 보낼 때

회원가입 인증, 비밀번호 재설정 메일을 보내는 코드(Spring의 `JavaMailSender` 등)는 SMTP로 메일 서버에 **제출**한다. 직접 메일 서버를 운영하면 스팸으로 분류되기 쉬워서, 보통 **SES, SendGrid, Gmail SMTP** 같은 발송 서비스를 쓴다.

메일이 스팸함으로 가지 않으려면 **발신 도메인 인증**을 DNS에 설정한다. 모두 **TXT 레코드**로 등록한다.

- **SPF**: 이 도메인의 메일을 보낼 수 있는 서버(IP) 목록
- **DKIM**: 메일에 전자서명을 붙이고 공개키를 DNS에 둔다(위·변조 확인)
- **DMARC**: SPF/DKIM 검증에 실패한 메일을 어떻게 처리할지 정책

주의할 점: 발송은 **느리고 실패할 수 있다.** 요청 처리 중 동기적으로 보내지 말고 큐나 비동기 처리로 분리하며 재시도를 설계한다([멱등성 글]({% post_url 2026-10-31-spring-rest-idempotency %})). 코드에 SMTP 비밀번호를 하드코딩하지 말고 환경 변수로 주입한다.

## 정리

- **SSH**는 원격 서버에 암호화된 터미널로 접속한다. 비밀번호 대신 **공개키 인증**을 쓰고, 개인키는 지킨다.
- 이메일은 **SMTP(보내기)**, **IMAP(받기, 동기화)**로 나뉘며, 수신 서버는 **MX 레코드**로 찾는다.
- 발송 서비스를 쓰고 SPF, DKIM, DMARC로 신뢰를 확보한다.

## 스스로 점검 질문

1. SSH가 telnet과 다른 점은? 공개키 인증은 어떻게 개인키를 보내지 않고 신원을 증명하는가?
2. `known_hosts`의 지문 경고는 무엇을 막으려는 것인가?
3. 운영 서버의 SSH 기본 보안 설정 세 가지는?
4. SMTP와 IMAP의 역할 차이는? 메일 서버는 어떻게 수신 서버를 찾는가?
5. 서비스가 보낸 인증 메일이 스팸으로 가는 것을 줄이려면 무엇을 설정하는가?

## 참고

- OpenSSH 공식 문서, `ssh(1)`, `ssh-keygen(1)`, `sshd_config(5)`
- RFC 5321 (SMTP), RFC 9051 (IMAP), RFC 7208 (SPF), RFC 6376 (DKIM)
