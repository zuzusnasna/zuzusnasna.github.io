---
layout: post
title: "무중단 배포와 블루그린(Blue-Green) 배포"
date: 2026-12-10 00:00:00 +0900
categories: [Infra]
section: infra-cicd
tags: [무중단 배포, Blue-Green, Nginx, Docker, DevOps]
---

## 1. 무중단 배포란?

**무중단 배포(Zero-Downtime Deployment)** 는 서비스를 멈추지 않고 새 버전을 배포하는 방식이다.

단순 배포는 아래처럼 중단 구간이 생긴다.

```text
기존 서버 종료 → 새 버전 빌드/기동 → 서비스 재개
                 └─ 이 구간 동안 요청 실패 (다운타임)
```

무중단 배포의 핵심은 **새 버전이 요청을 받을 준비가 된 뒤에 트래픽을 넘기는 것**이다.

| 구분 | 단순 배포 | 무중단 배포 |
|------|-----------|-------------|
| 서비스 중단 | 발생 | 없음 |
| 서버 자원 | 1대분 | 배포 중 일시적으로 2배 필요 |
| 롤백 | 이전 버전 재배포 필요 | 트래픽만 되돌리면 됨 |
| 복잡도 | 낮음 | 높음 |

## 2. 무중단 배포 방식 비교

| 방식 | 동작 | 특징 |
|------|------|------|
| 롤링(Rolling) | 서버를 한 대씩 순서대로 교체 | 추가 자원이 적지만, 배포 중 신/구 버전이 섞여 있음 |
| 블루그린(Blue-Green) | 신/구 환경 두 벌을 두고 한 번에 전환 | 롤백이 빠르고 단순, 자원이 2배 필요 |
| 카나리(Canary) | 일부 트래픽만 새 버전으로 보내 검증 후 확대 | 위험이 작지만 트래픽 제어 구성이 복잡 |

## 3. 블루그린 배포란?

운영 환경을 **Blue(현재 운영)** 와 **Green(새 버전)** 두 벌로 준비하고, 새 버전 검증이 끝나면 **트래픽을 한 번에 전환**하는 방식이다.

```text
        ┌──────────┐
요청 → │  Nginx   │ ──→ Blue  (v1, 운영 중)
        └──────────┘     Green (v2, 배포·검증 중)

[전환 후]
요청 → Nginx ──→ Green (v2, 운영 중)
                 Blue  (v1, 대기 → 롤백용)
```

### 배포 순서

1. 비활성 환경(Green)에 새 버전을 배포한다.
2. 헬스 체크로 Green이 정상인지 확인한다.
3. 로드 밸런서(Nginx 등)의 대상을 Blue → Green으로 바꾼다.
4. 문제가 생기면 대상을 다시 Blue로 돌린다(롤백).
5. 안정화되면 Blue를 종료하거나, 다음 배포의 Green으로 재사용한다.

### 장단점

| 장점 | 단점 |
|------|------|
| 다운타임이 없다 | 배포 중 서버 자원이 2배 필요 |
| 롤백이 트래픽 전환만으로 끝나 빠르다 | DB 스키마 변경 시 신/구 버전 호환을 직접 챙겨야 함 |
| 전환 전에 운영과 같은 환경에서 검증 가능 | 세션·캐시·배치 같은 상태 관리를 따로 고려해야 함 |

## 4. Nginx + Docker로 구현하는 예

Nginx가 앞단에서 트래픽을 받고, 뒤에 Blue(8081)·Green(8082) 컨테이너를 둔다.

### Nginx 설정

```nginx
# /etc/nginx/conf.d/service-url.inc
set $service_url http://127.0.0.1:8081;   # 현재 운영: Blue
```

```nginx
server {
    listen 80;

    include /etc/nginx/conf.d/service-url.inc;

    location / {
        proxy_pass $service_url;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

전환은 `service-url.inc`의 포트만 바꾸고 `nginx -s reload`로 설정을 다시 읽으면 된다. reload는 기존 연결을 끊지 않고 새 설정을 적용하므로 다운타임이 없다.

### 배포 스크립트

```bash
#!/bin/bash
set -e

INC=/etc/nginx/conf.d/service-url.inc

# 1. 현재 운영 포트 확인
if grep -q 8081 "$INC"; then
  CURRENT=8081; NEXT=8082; NEXT_NAME=green
else
  CURRENT=8082; NEXT=8081; NEXT_NAME=blue
fi

# 2. 비활성 환경에 새 버전 기동
docker rm -f "app-$NEXT_NAME" 2>/dev/null || true
docker run -d --name "app-$NEXT_NAME" -p "$NEXT:8080" myapp:latest

# 3. 헬스 체크 (최대 30초)
for i in $(seq 1 10); do
  if curl -fs "http://127.0.0.1:$NEXT/actuator/health" | grep -q UP; then
    OK=1; break
  fi
  sleep 3
done
[ "$OK" = "1" ] || { echo "헬스 체크 실패, 전환 중단"; docker rm -f "app-$NEXT_NAME"; exit 1; }

# 4. 트래픽 전환
echo "set \$service_url http://127.0.0.1:$NEXT;" > "$INC"
nginx -s reload
echo "전환 완료: $CURRENT → $NEXT"
```

헬스 체크에 실패하면 **전환하지 않고 중단**하므로, 운영 중인 버전은 영향을 받지 않는다.

### 롤백

```bash
echo 'set $service_url http://127.0.0.1:8081;' > /etc/nginx/conf.d/service-url.inc
nginx -s reload
```

이전 버전 컨테이너를 남겨 두었다면 reload 한 번으로 즉시 복구된다.

## 5. 실무에서 주의할 점

- **헬스 체크는 필수**: 프로세스가 떠 있는 것과 요청을 받을 수 있는 것은 다르다. Spring Boot라면 `/actuator/health`를 사용한다.
- **DB 스키마 호환**: 전환 직후 롤백할 수도 있으므로, 컬럼 삭제·이름 변경은 한 번에 하지 않고 `추가 → 코드 전환 → 삭제` 단계로 나눈다.
- **Graceful Shutdown**: 구 버전을 종료할 때 처리 중인 요청이 끊기지 않도록 한다. Spring Boot는 `server.shutdown=graceful`로 설정한다.
- **세션 공유**: 서버 메모리에 세션을 두면 전환 시 로그인이 풀린다. Redis 같은 외부 저장소나 JWT를 사용한다.
- **배치·스케줄러 중복 실행**: Blue와 Green이 동시에 떠 있는 동안 같은 스케줄 작업이 두 번 돌지 않게 한다.

## 6. 정리

| 항목 | 내용 |
|------|------|
| 무중단 배포 | 서비스 중단 없이 새 버전을 반영하는 배포 방식 |
| 블루그린 | 신/구 환경 두 벌을 두고 트래픽을 한 번에 전환 |
| 핵심 장점 | 다운타임 없음, 즉시 롤백 |
| 핵심 비용 | 자원 2배, DB·세션 호환 관리 |
| 구현 포인트 | 헬스 체크 통과 후 전환, Nginx reload로 대상 변경 |
