---
layout: post
title: "FastAPI 핵심 정리: async, Pydantic 검증, Depends 의존성 주입, lifespan"
date: 2026-12-16 00:00:00 +0900
categories: [Python]
section: "custom-python--fastapi"
section_parent: "custom-python"
section_parent_label: "Python"
section_label: "FastAPI"
tags: [Python, FastAPI, ASGI, Pydantic, asyncio, uvicorn]
---

FastAPI는 파이썬 타입 힌트를 바탕으로 요청 검증, 문서화, 의존성 주입을 한꺼번에 해 주는 웹 프레임워크다. 비동기(`async`)를 기본으로 지원해서, AI 모델 추론 서버나 실시간 스트림 서버처럼 I/O가 많은 서비스에 자주 쓰인다. 이 글에서는 FastAPI의 기본 구조(ASGI), 경로 함수와 Pydantic 검증, `Depends`로 하는 의존성 주입, 공통 오류 처리, 서버 시작과 종료를 다루는 `lifespan`을 정리했다.

## ASGI와 uvicorn

예전 파이썬 웹 프레임워크(Flask, Django의 전통 방식)는 WSGI 규약을 따른다. WSGI는 요청 하나가 들어오면 스레드 하나가 응답이 끝날 때까지 잡고 있는 **동기** 모델이다. WebSocket이나 서버가 오래 연결을 유지하는 방식에는 맞지 않는다.

**ASGI**는 비동기를 위한 후속 규약이다. 하나의 이벤트 루프가 많은 연결을 번갈아 처리한다. FastAPI는 ASGI 앱이고, 이를 실제로 띄우는 서버가 uvicorn이다.

```text
브라우저 → uvicorn(ASGI 서버) → FastAPI 앱 → 경로 함수
```

실행은 이렇게 한다.

```text
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`app.main:app`은 "`app/main.py` 모듈의 `app` 객체"라는 뜻이다.

## 첫 엔드포인트

```python
from fastapi import FastAPI

app = FastAPI()

@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}
```

데코레이터가 HTTP 메서드와 경로를 지정하고, 반환한 딕셔너리는 자동으로 JSON이 된다. 개발 중에는 `/docs`에서 Swagger UI, `/redoc`에서 ReDoc 문서가 자동으로 만들어진다. 운영에서 문서를 열고 싶지 않다면 앱을 만들 때 끈다.

```python
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
```

## async def와 def 중 무엇을 쓸까

핵심 규칙은 하나다. **이벤트 루프를 막지 않는다.**

- `async def`: 이벤트 루프 위에서 직접 실행된다. 안에서는 `await`로 기다리는 I/O(비동기 HTTP 클라이언트, 비동기 DB 드라이버)만 써야 한다. 여기서 `time.sleep()`이나 동기 `requests.get()`처럼 **블로킹 호출**을 하면 그동안 서버 전체가 멈춘다
- `def`: FastAPI가 별도 스레드 풀에서 실행한다. 블로킹 라이브러리를 써도 다른 요청을 막지 않는다

```python
@app.get("/a")
async def a():
    await asyncio.sleep(1)        # 좋다: 기다리는 동안 다른 요청을 처리한다
    # time.sleep(1)               # 나쁘다: 이벤트 루프 전체가 1초 멈춘다

@app.get("/b")
def b():
    time.sleep(1)                 # 괜찮다: 스레드 풀에서 돌아간다
```

무거운 CPU 연산(이미지 추론 등)은 스레드 풀이라도 GIL 때문에 병렬화에 한계가 있다. 별도 프로세스(`ProcessPoolExecutor`)나 전용 작업자로 빼는 것을 고려한다.

## Pydantic으로 요청과 응답 검증

경로 매개변수, 쿼리 매개변수, 요청 본문은 타입 힌트로 선언한다. FastAPI가 자동으로 변환하고 검증한다.

```python
from pydantic import BaseModel, Field

class SessionCreate(BaseModel):
    exam_id: str = Field(min_length=1, max_length=64)
    fps: int = Field(default=2, ge=1, le=10)

class SessionOut(BaseModel):
    session_id: str
    fps: int

@app.post("/sessions", response_model=SessionOut, status_code=201)
async def create_session(body: SessionCreate) -> SessionOut:
    return SessionOut(session_id=new_id(), fps=body.fps)

@app.get("/sessions/{session_id}")
async def get_session(session_id: str, verbose: bool = False):
    ...
```

- `{session_id}`는 경로 매개변수, `verbose: bool = False`는 쿼리 매개변수(`?verbose=true`), `body: SessionCreate`는 JSON 본문이다
- 검증에 실패하면 FastAPI가 자동으로 422 응답과 오류 목록을 돌려준다
- `response_model`은 응답에서 **내보낼 필드를 걸러 준다.** 내부 필드를 실수로 노출하지 않게 해 준다

## Depends: 의존성 주입

`Depends`는 경로 함수가 필요로 하는 값을 **다른 함수가 만들어서 넣어 주는** 기능이다. 인증, DB 연결, 설정 같은 공통 준비 작업을 한 곳에 모은다.

```python
from fastapi import Depends, Request

class Core:
    ...                           # 설정, 모델, 레지스트리 등 앱 전체가 공유하는 객체 묶음

def get_core(request: Request) -> Core:
    return request.app.state.core

def require_auth(request: Request, core: Core = Depends(get_core)) -> None:
    if not core.verifier.verify(request.headers.get("authorization")):
        raise ApiError(401, "UNAUTHORIZED", "Invalid or missing bearer token.")

@app.get("/readyz", dependencies=[Depends(require_auth)])
async def readyz(core: Core = Depends(get_core)):
    return {"ready": core.models_loaded}
```

- `require_auth`가 의존성이라 예외를 던지면 경로 함수는 실행되지 않는다
- 반환값이 필요 없는 검사(인증)는 `dependencies=[Depends(...)]`로 붙이고, 값이 필요하면 매개변수로 받는다
- 의존성이 또 다른 의존성을 가질 수 있다(`require_auth`가 `get_core`에 의존). FastAPI가 그래프를 풀어서 한 요청 안에서 같은 의존성은 한 번만 계산한다
- 테스트에서 `app.dependency_overrides[get_core] = fake_core`로 **가짜로 갈아 끼울 수** 있어 테스트가 쉽다

관련 있는 라우트는 `APIRouter`로 묶어 파일을 나눈다.

```python
# api/health.py
router = APIRouter()

@router.get("/healthz")
async def healthz(): ...

# api/app.py
app.include_router(health.router)
app.include_router(sessions.router)
```

## 공통 오류 응답

서비스 전체에서 오류 응답 형태를 통일하면 클라이언트가 다루기 쉽다. 직접 예외 클래스를 만들고 핸들러를 등록한다.

```python
class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: dict[str, str] | None = None):
        super().__init__(code)
        self.status, self.code, self.message = status, code, message
        self.headers = headers or {}

    def response(self) -> JSONResponse:
        return JSONResponse({"code": self.code, "message": self.message},
                            status_code=self.status, headers=self.headers)

@app.exception_handler(ApiError)
async def api_error(_: Request, exc: ApiError) -> JSONResponse:
    return exc.response()

@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse({"code": "BAD_REQUEST", "message": "Invalid request body."}, status_code=400)
```

기본 검증 오류(422)는 필드 이름과 값 정보를 자세히 돌려주는데, 외부에 공개하는 API라면 `RequestValidationError` 핸들러로 일반적인 메시지로 바꾸는 것도 방법이다. 인증 실패는 401과 함께 `WWW-Authenticate: Bearer` 헤더를 붙이는 것이 규약이다.

## lifespan: 시작과 종료 처리

서버가 시작될 때 모델을 올리고 백그라운드 작업을 띄우고, 종료될 때 정리해야 한다. 예전의 `@app.on_event("startup")`은 지금은 권장되지 않고, `lifespan` 컨텍스트 매니저를 쓴다.

```python
import asyncio, contextlib
from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(app: FastAPI):
    # ── 시작 ──
    core = build_core(settings)
    core.detector.load()
    core.models_loaded = True
    app.state.core = core

    tasks = [
        asyncio.create_task(core.pipeline.run()),
        asyncio.create_task(core.pipeline.state_loop(settings.state_interval_s)),
    ]
    try:
        yield                                      # ← 여기서 서버가 요청을 받는다
    finally:
        # ── 종료 ──
        for t in tasks:
            t.cancel()
        for t in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await t
        core.detector.close()

app = FastAPI(lifespan=lifespan)
```

- `yield` 앞은 시작 코드, 뒤(`finally`)는 종료 코드다
- 무거운 객체(모델, 커넥션 풀)는 요청마다 만들지 않고 여기서 한 번 만들어 `app.state`에 둔다. 의존성 함수가 이를 꺼낸다
- 백그라운드 루프는 `asyncio.create_task`로 띄우고, 종료할 때 **취소하고 끝나기를 기다린다.** `CancelledError`는 정상적인 종료 신호이므로 삼킨다
- 시작이 끝나기 전에는 요청을 받지 않으므로, 모델 로딩이 오래 걸리면 `/readyz` 같은 준비 확인 엔드포인트와 함께 쓴다

## WebSocket

같은 앱에서 WebSocket도 받을 수 있다.

```python
@router.websocket("/ws/stream")
async def stream(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            frame = await ws.receive_bytes()
            await handle(frame)
    except WebSocketDisconnect:
        pass
```

연결마다 코루틴이 하나 돈다. `receive`가 `await`이므로 연결이 수백 개여도 이벤트 루프가 막히지 않는다. 단, `handle` 안에서 무거운 동기 연산을 하면 모든 연결이 멈추므로 스레드나 프로세스로 넘긴다.

## 테스트

`TestClient`로 서버를 띄우지 않고 앱을 호출할 수 있다.

```python
from fastapi.testclient import TestClient

def test_healthz():
    with TestClient(app) as client:        # with 를 쓰면 lifespan 이 실행된다
        res = client.get("/healthz")
        assert res.status_code == 200
```

의존성은 `dependency_overrides`로 가짜로 바꿔서 인증이나 외부 연동 없이 로직만 검증한다.

## 자주 하는 실수

- **`async def` 안에서 블로킹 호출을 한다.** 서버 전체 지연의 가장 흔한 원인이다
- **요청마다 무거운 객체를 만든다.** `lifespan`에서 한 번 만들어 공유한다
- **백그라운드 작업의 예외를 놓친다.** `create_task`로 띄운 코루틴의 예외는 기다리지 않으면 조용히 사라질 수 있다. 종료 때 `await`하고 로그를 남긴다
- **운영에서 `/docs`를 그대로 연다.** 내부 API 구조가 노출된다
- **응답 모델 없이 내부 객체를 그대로 반환한다.** 비밀 필드가 새어 나갈 수 있다

## 정리

- FastAPI는 ASGI 앱이고 uvicorn이 실행한다. `async def`에서는 블로킹 호출을 하지 않는다
- 타입 힌트와 Pydantic 모델로 요청, 응답을 검증하고 문서를 자동으로 만든다
- `Depends`로 인증, 설정 같은 공통 준비를 주입하고, 테스트에서는 `dependency_overrides`로 바꾼다
- 오류 응답은 예외 클래스와 핸들러로 통일하고, 시작과 종료 작업은 `lifespan`에 둔다
