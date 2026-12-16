---
layout: post
title: "Micrometer, Prometheus, Grafana로 만드는 모니터링과 알림 규칙"
date: 2026-12-14 00:00:00 +0900
categories: [Infra]
section: "custom-infra--모니터링"
section_parent: "infra"
section_parent_label: "Infra"
section_label: "모니터링"
tags: [Prometheus, Grafana, Micrometer, Actuator, Alertmanager, PromQL]
---

서비스가 느려졌을 때 "어디가 느린지"를 로그만으로 찾기는 어렵다. 로그는 사건의 기록이고, 서비스의 상태 변화(요청 수, 오류율, 메모리, 대기열 길이)를 보려면 **지표(metric)** 가 필요하다. 이 글에서는 Spring Boot 앱이 지표를 내보내는 방법(Micrometer + Actuator), Prometheus가 지표를 수집하는 방식, PromQL의 기본, 알림 규칙을 작성하는 방법을 정리했다.

## 로그, 지표, 추적

관측 가능성(Observability)은 보통 세 가지 신호로 나눈다.

| 신호 | 질문 | 예 |
| --- | --- | --- |
| 로그 | 무슨 일이 일어났나 | 특정 요청의 예외 스택 |
| **지표** | 지금 시스템이 얼마나 건강한가 | 5분간 오류율, 힙 사용량 |
| 추적(Trace) | 요청이 어떤 경로로 흘렀나 | 서비스 A → B → DB의 시간 분해 |

지표는 숫자 하나가 시간에 따라 변하는 시계열 데이터라서 저장 비용이 작고, 그래프와 알림에 적합하다.

## 구성 요소

```text
[Spring Boot 앱]                [Prometheus]               [Grafana]
 Micrometer가 지표 기록   ←(15초마다 수집/pull)   저장 + 질의    → 그래프(대시보드)
 /actuator/prometheus                              ↓ 규칙 평가
                                            [Alertmanager] → Slack/메일
```

- **Micrometer**: 자바 애플리케이션의 지표 수집 추상화 라이브러리. 여러 모니터링 시스템(Prometheus 등)에 맞춰 내보내는 "지표계의 SLF4J"다
- **Actuator**: Spring Boot의 운영 기능 모듈. 지표 엔드포인트를 연다
- **Prometheus**: 지표를 주기적으로 **가져가서(pull)** 시계열 DB에 저장하고 질의와 경고 규칙을 평가한다
- **Grafana**: Prometheus에 질의해 대시보드를 그린다
- **Alertmanager**: Prometheus가 발생시킨 경고를 묶고 중복을 제거해 Slack 등으로 보낸다

Prometheus는 앱이 지표를 밀어 넣는(push) 방식이 아니라 Prometheus가 앱의 HTTP 엔드포인트를 주기적으로 읽어 가는 **pull 방식**이다. 앱은 현재 값을 노출하기만 하면 되고, 어떤 대상을 읽을지는 Prometheus 설정이 정한다.

## Spring Boot에서 지표 내보내기

의존성 두 개면 된다.

```groovy
implementation 'org.springframework.boot:spring-boot-starter-actuator'
implementation 'io.micrometer:micrometer-registry-prometheus'
```

```yaml
management:
  server:
    port: 8181                      # 관리 포트를 서비스 포트와 분리
  endpoints:
    web:
      exposure:
        include: health,prometheus
```

관리 포트를 서비스 포트와 **분리**하는 것이 중요하다. 서비스 포트로 `/actuator/prometheus`를 열면 외부 사용자가 내부 지표를 볼 수 있다. 관리 포트는 내부 네트워크에서만 접근되게 하고 방화벽이나 Docker 네트워크로 막는다.

`/actuator/prometheus`를 열어 보면 다음과 같은 텍스트가 나온다.

```text
# HELP http_server_requests_seconds Duration of HTTP server request handling
# TYPE http_server_requests_seconds summary
http_server_requests_seconds_count{method="GET",status="200",uri="/api/tasks"} 1532
http_server_requests_seconds_sum{method="GET",status="200",uri="/api/tasks"} 41.7
jvm_memory_used_bytes{area="heap",id="G1 Old Gen"} 1.2e+08
hikaricp_connections_pending 0
```

Spring Boot는 HTTP 요청 시간, JVM 메모리와 GC, 스레드, DB 커넥션 풀(HikariCP) 같은 지표를 자동으로 내보낸다. 단, HTTP 요청 시간은 기본적으로 횟수(`_count`), 합계(`_sum`), 최댓값(`_max`)만 나오고 **구간별 분포(`_bucket`)는 나오지 않는다.** 아래에서 다룰 p95 같은 백분위를 Prometheus에서 계산하려면 분포를 켜야 한다.

```yaml
management:
  metrics:
    distribution:
      percentiles-histogram:
        http.server.requests: true
```

## 지표의 종류

| 타입 | 설명 | 예 |
| --- | --- | --- |
| Counter | 증가만 하는 누적값 (재시작하면 0) | 요청 총 수, 오류 총 수 |
| Gauge | 올랐다 내렸다 하는 현재값 | 힙 사용량, 대기열 길이 |
| Histogram | 값의 분포를 구간별로 센다 | 응답 시간 분포 → 백분위 계산 |
| Summary | 클라이언트에서 계산한 분위수 | (Micrometer는 주로 Histogram/Timer 사용) |

직접 만들 때는 `MeterRegistry`를 쓴다.

```java
@Component
public class QueueMetrics implements MeterBinder {
    private final QueueRepository queue;

    @Override
    public void bindTo(MeterRegistry registry) {
        // Gauge: 값을 읽을 때마다 함수를 호출한다
        Gauge.builder("app_job_pending", queue, QueueRepository::countPending)
             .description("처리 대기 작업 수")
             .register(registry);
    }
}

@Service
public class SandboxService {
    private final Counter rejected;
    private final Timer runTimer;

    public SandboxService(MeterRegistry registry) {
        this.rejected = Counter.builder("app_sandbox_busy_total")
                .description("동시 실행 한도 초과로 거절한 횟수").register(registry);
        this.runTimer = Timer.builder("app_sandbox_run_seconds").register(registry);
    }

    public Result run(Request req) {
        return runTimer.record(() -> doRun(req));      // 실행 시간을 기록
    }
}
```

**라벨(태그)은 값의 종류가 적어야 한다.** `uri`, `status`처럼 값이 수십 개 안쪽인 라벨은 괜찮지만 사용자 ID나 요청 ID를 라벨로 넣으면 시계열이 수만 개로 폭발해서 Prometheus가 느려지고 메모리를 다 쓴다(카디널리티 폭발). 사용자별 정보는 지표가 아니라 로그로 남긴다.

## Prometheus 설정

```yaml
global:
  scrape_interval: 15s            # 15초마다 수집
  evaluation_interval: 15s        # 15초마다 경고 규칙 평가

rule_files:
  - /etc/prometheus/alerts.yml

alerting:
  alertmanagers:
    - static_configs:
        - targets: ["alertmanager:9093"]

scrape_configs:
  - job_name: app-backend
    metrics_path: /actuator/prometheus
    static_configs:
      - targets: ["backend-blue:8181"]
        labels: { color: blue }
      - targets: ["backend-green:8181"]
        labels: { color: green }
```

블루그린처럼 같은 앱이 두 벌 떠 있으면 `labels`로 구분해 두고, 질의에서는 `sum`으로 합쳐 본다.

## PromQL 기본

Prometheus의 질의 언어다. 자주 쓰는 패턴만 알아도 대부분의 대시보드를 만들 수 있다.

**Counter는 `rate`로 본다.** 누적값 자체는 의미가 적고, 단위 시간당 증가율이 의미가 있다.

```text
# 최근 5분 평균 초당 요청 수
sum(rate(http_server_requests_seconds_count[5m]))

# 5xx 오류 비율
sum(rate(http_server_requests_seconds_count{status=~"5.."}[5m]))
  / sum(rate(http_server_requests_seconds_count[5m]))

# 최근 5분 동안의 증가량 (경고에 자주 쓴다)
sum(increase(app_sandbox_busy_total[5m]))
```

**Histogram으로 백분위를 구한다.**

```text
# 응답 시간 p95
histogram_quantile(0.95,
  sum by (le) (rate(http_server_requests_seconds_bucket[5m])))
```

**Gauge는 그대로 쓰거나 `max`, `avg`로 묶는다.**

```text
max(hikaricp_connections_pending)
```

`sum by (color)`처럼 `by`로 어떤 라벨을 남길지 정한다. 평균 응답 시간처럼 평균만 보면 느린 요청이 가려지므로 p95, p99를 함께 본다.

## 경고 규칙

```yaml
groups:
  - name: app
    rules:
      - alert: HighServerErrorRate
        expr: |
          sum(rate(http_server_requests_seconds_count{status=~"5.."}[5m]))
            / clamp_min(sum(rate(http_server_requests_seconds_count[5m])), 0.001) > 0.05
        for: 5m
        annotations:
          summary: "5xx 오류 비율이 5분 넘게 5%를 넘었습니다"

      - alert: DbConnectionWait
        expr: max(hikaricp_connections_pending) > 0
        for: 2m
        annotations:
          summary: "DB 연결을 기다리는 요청이 2분 넘게 있습니다"

      - alert: BackendDown
        expr: max(up{job="app-backend"}) == 0
        for: 1m
```

- `expr`: 참이 되면 경고 후보가 되는 PromQL
- `for`: 조건이 **계속 참인 시간**. 일시적인 튐에 매번 울리지 않게 한다. 이 시간 동안은 `pending` 상태다
- `annotations`: 경고에 붙는 설명. "무엇을 확인할지"까지 적어 두면 새벽에 받은 사람이 바로 움직일 수 있다
- `clamp_min(x, 0.001)`: 분모가 0이 되어 NaN이 되는 것을 막는 방어

`up`은 Prometheus가 자동으로 만드는 지표로, 수집에 성공하면 1, 실패하면 0이다. 두 색이 모두 꺼졌을 때만 울리게 하려면 `max(up) == 0`처럼 쓴다.

경고는 **원인이 아니라 증상(사용자가 겪는 문제)** 기준으로 거는 것이 좋다. CPU가 80%라는 사실보다 "오류율이 올랐다"가 더 의미 있는 알림이다. 경고가 너무 잦으면 사람들이 무시하게 되므로, 울릴 때마다 사람이 해야 할 일이 있는 규칙만 남긴다.

## Alertmanager로 Slack에 보내기

```yaml
route:
  receiver: slack
  group_by: [alertname]
  group_wait: 30s
  repeat_interval: 4h

receivers:
  - name: slack
    slack_configs:
      - api_url_file: /etc/alertmanager/slack_webhook
        channel: "#alerts"
        send_resolved: true
        text: "{{ range .Alerts }}{{ .Annotations.summary }}\n{{ end }}"
```

웹훅 주소는 비밀 값이므로 설정 파일에 직접 쓰지 않고 파일이나 환경 변수로 주입한다. `group_by`와 `repeat_interval`로 같은 문제가 반복해서 쏟아지는 것을 줄인다.

## 자주 하는 실수

- **관리 포트를 외부에 연다.** 지표에는 내부 구조 정보가 들어 있다
- **사용자 ID 같은 고유값을 라벨로 쓴다.** 시계열이 폭증한다
- **Counter 값을 그대로 그래프에 올린다.** `rate`나 `increase`로 변환해서 본다
- **`for` 없이 경고를 건다.** 순간 튐에 계속 울린다
- **평균만 본다.** 느린 소수의 요청은 p95, p99에서만 보인다
- **경고 규칙을 한 번도 시험하지 않는다.** 실제로 조건을 만들어 알림이 오는지 확인한다

## 정리

- 지표는 시계열 숫자라 상태 변화와 경고에 적합하고, 로그와 추적을 보완한다
- Micrometer와 Actuator가 지표를 `/actuator/prometheus`로 노출하고, Prometheus가 주기적으로 읽어 간다(pull)
- PromQL에서 Counter는 `rate`/`increase`, 응답 시간은 Histogram의 `histogram_quantile`로 본다
- 경고 규칙은 증상 중심으로 쓰고 `for`로 오탐을 줄이며, Alertmanager로 묶어 Slack 등에 보낸다
- 관리 포트 분리와 라벨 카디널리티에 주의한다
