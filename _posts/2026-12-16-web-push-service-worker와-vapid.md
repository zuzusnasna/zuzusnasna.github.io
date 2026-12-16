---
layout: post
title: "Web Push 알림 구조: Service Worker, Push API, VAPID 키"
date: 2026-12-16 00:00:00 +0900
categories: [Frontend]
section: frontend-html
tags: [Web Push, Service Worker, VAPID, PWA, Notification]
---

브라우저를 닫아 두었는데도 "채점이 끝났습니다" 같은 알림이 뜨는 것을 본 적이 있을 것이다. 이것이 Web Push다. 웹 페이지가 열려 있지 않아도 알림을 받을 수 있는 이유는 **Service Worker**가 브라우저 백그라운드에서 이벤트를 기다리기 때문이다. 이 글에서는 Web Push에 참여하는 구성 요소(브라우저, 푸시 서비스, 우리 서버), 구독 과정, VAPID 키의 역할, 서버에서 보내는 방법, 만료된 구독 처리를 정리했다.

## 알림 관련 API 구분

비슷해 보이는 용어가 여러 개라서 먼저 정리한다.

| API | 하는 일 |
| --- | --- |
| **Notification API** | 화면 위에 알림을 **표시**한다. 사용자 권한(허용/차단)이 필요하다 |
| **Service Worker** | 페이지와 별개로 브라우저 백그라운드에서 도는 스크립트. 네트워크 요청 가로채기, 푸시 수신을 맡는다 |
| **Push API** | 서버가 보낸 메시지를 Service Worker가 **받는** 통로 |

```text
서버가 메시지를 보냄 → (푸시 서비스) → 브라우저 → Service Worker의 push 이벤트 → showNotification() → 알림 표시
```

## 구성 요소

```text
 [우리 서버] ──(암호화된 메시지 + VAPID 서명)──→ [푸시 서비스] ──→ [사용자 브라우저]
                                           (FCM, Mozilla autopush 등)     └ Service Worker
```

**푸시 서비스**는 브라우저 제조사가 운영하는 중계 서버다(크롬은 FCM, 파이어폭스는 Mozilla의 푸시 서비스). 우리 서버는 사용자 브라우저에 직접 연결하지 않고 이 푸시 서비스로 보낸다. 브라우저는 푸시 서비스와 연결을 유지하고 있어서 메시지가 오면 Service Worker를 깨운다. 이 구조 덕분에 앱이 꺼져 있어도 배터리를 크게 쓰지 않고 알림이 온다.

## 구독 과정

1. 페이지가 알림 권한을 요청한다
2. Service Worker를 등록한다
3. 푸시 서비스에 **구독(subscribe)** 해서 `PushSubscription`을 받는다
4. 그 구독 정보를 우리 서버에 보내 저장한다

```ts
export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function enablePush(publicKey: string) {
  if (Notification.permission === 'denied')
    throw new Error('브라우저에서 이 사이트의 알림이 차단되어 있습니다.')
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('알림을 허용해야 받을 수 있습니다.')

  const reg = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready

  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,                              // 푸시를 받을 때 반드시 알림을 보여 준다는 약속
      applicationServerKey: urlBase64ToUint8Array(publicKey),   // 서버의 VAPID 공개 키
    }))

  await fetch('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub.toJSON()),
  })
}
```

주의할 점이 있다.

- 권한 요청(`requestPermission`)은 **사용자의 클릭 같은 행동에 반응해서** 호출해야 한다. 페이지를 열자마자 띄우면 사용자가 거절하는 경우가 많고, 한 번 차단하면 코드로 다시 물을 수 없다. 알림이 왜 필요한지 설명한 뒤 버튼으로 켜게 한다
- `userVisibleOnly: true`는 대부분의 브라우저에서 필수다
- Service Worker는 **HTTPS(또는 localhost)** 에서만 동작한다
- 이미 구독이 있으면 `getSubscription()`으로 재사용한다. 중복 구독을 만들지 않는다

`sub.toJSON()`은 대략 이런 모양이다.

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/abc...",
  "expirationTime": null,
  "keys": { "p256dh": "BNc...", "auth": "k8J..." }
}
```

- `endpoint`: 이 브라우저로 보내기 위한 **푸시 서비스의 고유 주소**
- `p256dh`, `auth`: 메시지 암호화에 쓰는 키. 푸시 서비스가 내용을 볼 수 없도록 end-to-end로 암호화한다(RFC 8291)

서버는 사용자와 구독 정보(endpoint, keys)를 연결해 저장한다. 한 사용자가 여러 기기와 브라우저를 쓸 수 있으므로 **사용자 한 명에 구독 여러 개**다.

## VAPID 키의 역할

누구나 구독의 `endpoint`를 알면 푸시 서비스에 메시지를 보낼 수 있다면 스팸을 막을 수 없다. **VAPID**(Voluntary Application Server Identification, RFC 8292)는 "이 메시지는 이 구독을 만든 바로 그 서버가 보낸 것"임을 증명하는 방식이다.

- 서버가 **타원 곡선(P-256) 키 쌍**(공개 키, 비공개 키)을 한 번 만들어 둔다
- 공개 키를 구독할 때 `applicationServerKey`로 넘긴다. 푸시 서비스는 구독을 이 공개 키와 묶어 둔다
- 메시지를 보낼 때 서버가 **비공개 키로 서명한 JWT**를 `Authorization` 헤더에 싣는다
- 푸시 서비스는 서명을 공개 키로 검증해 같은 서버인지 확인한다

VAPID 비공개 키는 비밀 값이다. 코드에 넣지 않고 환경 변수나 비밀 설정으로 주입한다. **키를 바꾸면 기존 구독이 모두 무효가 되므로** 한번 정하면 바꾸지 않는 것이 원칙이다. 공개 키는 프런트가 알아야 하므로 `GET /api/push/config` 같은 API로 내려 준다.

## Service Worker에서 받기

`public/sw.js` 같은 파일에서 `push` 이벤트를 처리한다.

```js
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: '알림', body: '' }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      data: { url: data.url || '/' },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data.url

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.includes(url))
      return open ? open.focus() : clients.openWindow(url)
    })
  )
})
```

- `event.waitUntil()`로 비동기 작업이 끝날 때까지 Service Worker가 종료되지 않게 붙잡는다. 빼먹으면 알림이 안 뜰 수 있다
- 푸시를 받으면 **반드시 알림을 보여 줘야 한다.** 보여 주지 않으면 브라우저가 "사용자가 모르게 백그라운드에서 동작했다"며 기본 알림을 대신 띄우거나 권한을 제한한다
- `notificationclick`에서 이미 열린 탭이 있으면 그 탭으로 이동하고, 없으면 새로 연다

## 서버에서 보내기 (Java)

암호화와 VAPID 서명은 직접 구현하지 않고 라이브러리를 쓴다. 자바에는 `web-push` 라이브러리가 있다.

```java
PushService pushService = new PushService(vapidPublicKey, vapidPrivateKey, "mailto:admin@example.com");

String payload = objectMapper.writeValueAsString(Map.of(
        "title", "채점이 끝났습니다",
        "body", "결과 리포트를 확인해 보세요",
        "url", "/reports/101"));

Notification notification = new Notification(
        sub.endpoint(), sub.p256dh(), sub.auth(), payload);

HttpResponse response = pushService.send(notification);
int status = response.getStatusLine().getStatusCode();
```

세 번째 인자(subject)는 문제가 생겼을 때 푸시 서비스가 연락할 수 있는 `mailto:`나 `https:` 주소다. 이 라이브러리는 BouncyCastle 같은 암호 라이브러리를 필요로 한다.

## 만료된 구독 정리

구독은 영원하지 않다. 사용자가 사이트 알림을 차단하거나 브라우저 데이터를 지우면 구독이 무효가 된다. 이때 푸시 서비스는 **404나 410(Gone)** 으로 응답한다. 이 응답을 받으면 서버 DB에서 그 구독을 **삭제**해야 한다. 안 지우면 보낼 때마다 실패하고, 쌓인 죽은 구독이 발송 시간을 늘린다.

```java
if (status == 404 || status == 410) {
    subscriptionRepository.deleteByEndpoint(sub.endpoint());
} else if (status >= 500 || status == 429) {
    // 일시적 오류: 나중에 재시도
}
```

알림을 보내는 일은 사용자 요청과 별개로 **비동기**로 처리한다. 푸시 서비스 응답이 느리거나 실패해도 본래 작업(채점 완료 처리)이 영향을 받으면 안 된다.

## 플랫폼별 주의점

- 데스크톱 크롬, 엣지, 파이어폭스, 안드로이드 크롬은 잘 지원한다
- **iOS 사파리**는 웹 푸시를 **홈 화면에 추가한 웹 앱(PWA)** 에서만 받을 수 있다 (iOS 16.4 이상)
- 브라우저 푸시 서비스마다 메시지 크기 제한이 있다(보통 약 4KB). 본문에는 요약만 싣고, 상세는 클릭 후 서버에서 조회한다
- 개인정보(이름, 점수 같은 내용)를 푸시 본문에 그대로 싣지 않는 것이 안전하다. 잠금 화면에 표시될 수 있다

## 자주 하는 실수

- **페이지 로드 시 바로 권한을 요청한다.** 거절률이 높고 되돌리기 어렵다
- **`event.waitUntil`을 쓰지 않는다.** 알림이 뜨기 전에 Service Worker가 종료된다
- **VAPID 키를 바꾼다.** 기존 구독이 전부 무효가 된다
- **410 응답을 무시한다.** 죽은 구독이 계속 쌓인다
- **HTTP 환경에서 테스트한다.** Service Worker가 등록되지 않는다 (localhost는 예외)

## 정리

- Web Push는 Service Worker가 브라우저 백그라운드에서 push 이벤트를 받아 알림을 표시하는 구조다
- 서버는 푸시 서비스(FCM 등)에 암호화된 메시지를 보내고, 브라우저가 이를 받아 Service Worker를 깨운다
- 구독 정보(endpoint, p256dh, auth)를 서버에 저장하며, 사용자 한 명이 구독 여러 개를 가질 수 있다
- VAPID는 서버가 비공개 키로 서명해 "이 서버가 보낸 것"임을 증명하며, 키는 바꾸지 않는다
- 410/404 응답의 구독은 삭제하고, 발송은 비동기로 처리한다
