---
layout: post
title: "Rate Limiting 알고리즘 비교와 Redis 슬라이딩 윈도우 구현"
date: 2026-12-12 00:00:00 +0900
categories: [Backend]
section: "custom-backend--api-보호-보안"
section_parent: "backend"
section_parent_label: "Backend"
section_label: "API 보호 / 보안"
tags: [Rate Limit, Redis, Sorted Set, Lua, "429"]
---

Rate Limiting은 일정 시간 동안 한 사용자나 IP가 보낼 수 있는 요청 수를 제한하는 기법이다. 로그인 무차별 대입 공격을 늦추고, 비용이 드는 API(AI 호출, 코드 실행 등)를 보호하고, 한 사용자가 서버 자원을 독점하지 못하게 한다. 이 글에서는 대표적인 알고리즘 네 가지를 비교하고, Redis 정렬 집합(Sorted Set)으로 슬라이딩 윈도우를 구현하는 방법을 정리했다.

## 제한이 필요한 이유

제한 없이 열려 있는 엔드포인트는 다음 문제를 만든다.

- 로그인 API에 비밀번호를 초당 수천 번 시도하는 무차별 대입 공격
- 비용이 요청 수에 비례하는 외부 API(LLM 호출 등)를 반복 호출해 비용이 폭증하는 일
- 버그가 있는 클라이언트의 무한 재시도가 서버 전체를 느리게 만드는 일

제한에 걸린 요청에는 HTTP **429 Too Many Requests** 를 돌려주고, 언제 다시 시도할 수 있는지 `Retry-After` 헤더(초 단위)로 알려 주는 것이 표준적인 방법이다.

## 알고리즘 네 가지

### 1. 고정 윈도우 카운터 (Fixed Window)

시간을 1분 단위 칸으로 나누고 칸마다 카운터를 둔다.

```text
12:00:00 ~ 12:00:59  → count = 0..limit
12:01:00 ~ 12:01:59  → count 초기화
```

구현은 `INCR key` 후 `EXPIRE key 60` 정도로 아주 단순하다. 문제는 **경계 폭주**다. 한도가 분당 100회일 때 12:00:59에 100번, 12:01:00에 100번을 보내면 2초 사이에 200번이 통과한다.

### 2. 슬라이딩 윈도우 로그 (Sliding Window Log)

요청 시각을 모두 기록하고, 매번 "지금부터 윈도우 길이만큼 이전"까지의 기록만 센다.

```text
지금 = 12:01:30, 윈도우 = 60초
기록: 12:00:20, 12:00:45, 12:01:10, 12:01:25
→ 12:00:30 이후만 센다: 12:00:45, 12:01:10, 12:01:25 = 3개
```

경계 폭주가 없고 정확하다. 대신 요청마다 기록이 한 줄씩 쌓여서 메모리를 더 쓴다. 한도가 작은 로그인 제한이나 AI 호출 제한처럼 "한도 자체가 작은" 곳에 잘 맞는다.

### 3. 슬라이딩 윈도우 카운터

고정 윈도우 두 칸의 카운터를 시간 비율로 섞어 근사한다. 메모리는 적게 쓰고 경계 폭주도 많이 줄지만, 정확한 값이 아닌 추정치다.

### 4. 토큰 버킷 (Token Bucket)

버킷에 토큰이 일정 속도로 채워지고, 요청마다 토큰을 하나 쓴다. 토큰이 없으면 거절한다.

```text
용량 10, 초당 1개 충전
→ 평소엔 초당 1회, 쌓아 둔 토큰으로 순간 10회까지 허용
```

순간적인 몰림(burst)을 허용하면서 평균 속도를 제한할 수 있어 API 게이트웨이에서 많이 쓴다.

| 알고리즘 | 정확도 | 메모리 | burst 허용 |
| --- | --- | --- | --- |
| 고정 윈도우 | 낮음(경계 폭주) | 매우 적음 | 경계에서 의도치 않게 허용 |
| 슬라이딩 로그 | 정확 | 한도에 비례 | 윈도우 안에서만 허용 |
| 슬라이딩 카운터 | 근사 | 적음 | 근사 |
| 토큰 버킷 | 평균 속도 기준 | 적음 | 용량만큼 허용 |

## Redis 정렬 집합으로 슬라이딩 로그 구현

정렬 집합은 "멤버 + 점수"를 점수 순서로 저장한다. 점수를 요청 시각(밀리초)으로 쓰면 슬라이딩 로그가 된다.

```text
키: rate:login:203.0.113.5
멤버: 요청 ID (겹치지 않는 값), 점수: 요청 시각 ms
```

한 번의 요청에서 하는 일은 세 가지다.

1. `ZREMRANGEBYSCORE key -inf (now - window)`: 윈도우 밖의 오래된 기록 삭제
2. `ZCARD key`: 남은 기록 수 확인
3. 한도 미만이면 `ZADD key now id`로 기록하고 `PEXPIRE key window`로 키 수명 설정

이 세 단계 사이에 다른 요청이 끼어들면 한도를 넘겨 통과시킬 수 있다. 그래서 **Lua 스크립트 하나로 묶어 원자적으로 실행**한다.

```lua
-- KEYS: 제한 키들, ARGV[1]=now(ms), ARGV[2]=window(ms), ARGV[3]=기록 id, ARGV[4..]=키별 한도
local now = tonumber(ARGV[1])
local win = tonumber(ARGV[2])
local blocked = {}
for i, key in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - win)
  if redis.call('ZCARD', key) >= tonumber(ARGV[3 + i]) then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    table.insert(blocked, i)
    table.insert(blocked, tonumber(oldest[2]))
  end
end
if #blocked > 0 then return blocked end     -- 하나라도 넘었으면 아무것도 세지 않고 돌려준다
for _, key in ipairs(KEYS) do
  redis.call('ZADD', key, now, ARGV[3])
  redis.call('PEXPIRE', key, win)
end
return {}
```

이 스크립트에는 세 가지 설계가 들어 있다.

- **여러 키를 한 번에 확인한다.** 예를 들어 "IP당 분당 20회"와 "계정당 분당 5회"를 함께 걸 때, 둘 다 한도 안일 때만 둘 다 센다
- **막힌 요청은 세지 않는다.** 한도를 넘긴 뒤에도 계속 누르는 사용자가 있을 때 기록을 계속 추가하면 대기 시간이 끝없이 늘어난다. 막힌 요청을 세지 않으면 "가장 오래된 기록이 윈도우를 벗어나는 시각"까지만 기다리면 된다
- **가장 오래된 기록의 점수로 대기 시간을 계산한다.** `Retry-After = (가장 오래된 기록 시각 + 윈도우 - 지금)`이다

## Spring에서 인터셉터로 적용하기

제한은 컨트롤러마다 코드를 넣기보다 인터셉터에서 공통으로 처리하는 편이 낫다.

```java
@Component
public class IpRateLimitInterceptor implements HandlerInterceptor {
    private final RateCounter counter;

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
        String ip = clientIp(req);
        var result = counter.tryAcquire(Map.of("ip:" + ip, 20), Duration.ofMinutes(1));
        if (!result.allowed()) {
            res.setHeader("Retry-After", String.valueOf(result.maxWait()));
            throw new TooManyRequestsException(result.maxWait());   // → 429
        }
        return true;
    }
}
```

IP를 키로 쓸 때는 **실제 클라이언트 IP를 정확히 찾아야** 한다. 서버 앞에 프록시나 로드 밸런서가 있으면 `request.getRemoteAddr()`은 프록시의 IP다. 이때는 `X-Forwarded-For` 헤더를 읽는데, 이 헤더는 클라이언트가 임의로 채워서 보낼 수 있으므로 **신뢰할 프록시 단계 수**를 설정해 두고, 오른쪽(서버에 가까운 쪽)에서 그 수만큼 건너뛴 주소를 클라이언트 IP로 본다. 단계 수를 틀리면 모든 사용자가 같은 IP로 보이거나, 공격자가 헤더를 위조해 제한을 피할 수 있다.

## Redis가 멈췄을 때

제한 기능 때문에 서비스 전체가 멈추면 안 된다. Redis 장애에 대비해 다음 전략을 쓴다.

- **fail-open**: Redis를 쓸 수 없으면 서버 메모리의 카운터로 대신 센다. 제한이 서버마다 따로 돌 뿐 요청은 막지 않는다
- **빠른 우회**: Redis가 응답 없이 멈추면 요청마다 시간 초과를 기다리게 된다. 한 번 실패하면 30초 동안은 Redis를 건너뛰고 메모리로만 센다
- **시험 요청 하나만 보낸다**: 우회 기간이 끝나면 요청 하나만 Redis로 보내 상태를 확인하고, 나머지는 계속 메모리로 센다
- **지표를 남긴다**: "지금 Redis로 세는 중인가"를 게이지로 내보내 알림에 연결한다

반대로 로그인 제한처럼 보안이 우선인 곳은 fail-closed(Redis 장애 시 거절)를 고려할 수도 있다. 어떤 쪽이 맞는지는 "제한이 풀렸을 때의 피해"와 "서비스가 막혔을 때의 피해"를 비교해서 정한다.

## 자주 하는 실수

- **고정 윈도우의 경계 폭주를 모른다.** 한도의 최대 2배가 짧은 시간에 통과할 수 있다
- **체크와 기록을 별도 명령으로 한다.** 동시 요청이 몰리면 한도를 넘겨 통과한다. Lua나 트랜잭션으로 묶어야 한다
- **서버 메모리 카운터만 쓴다.** 서버가 두 대면 한도가 사실상 두 배가 되고, 재시작하면 카운터가 사라진다
- **429에 `Retry-After`를 안 준다.** 클라이언트가 즉시 재시도해 부하가 오히려 늘어난다
- **IP만 키로 쓴다.** 같은 공유기를 쓰는 여러 사용자가 함께 막힐 수 있다. 로그인 같은 곳은 IP와 계정을 함께 키로 건다

## 정리

- 제한 알고리즘은 고정 윈도우, 슬라이딩 로그, 슬라이딩 카운터, 토큰 버킷이 대표적이다
- 한도가 작고 정확해야 하면 Redis 정렬 집합(점수 = 시각)으로 슬라이딩 로그를 구현한다
- 확인과 기록은 Lua로 묶어 원자적으로 하고, 여러 키를 함께 확인하되 막힌 요청은 세지 않는다
- 429와 `Retry-After`로 응답하고, 프록시 뒤에서는 클라이언트 IP를 찾는 규칙을 정확히 둔다
- Redis 장애 때의 동작(fail-open인지 fail-closed인지)을 미리 정해 둔다
