---
layout: post
title: "수의 표현: 2의 보수와 오버플로, 부동소수점 오차, BigDecimal, 문자 인코딩"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--컴퓨터-구조"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "컴퓨터 구조"
tags: ["CS", "컴퓨터 구조", "2의 보수", "부동소수점", "BigDecimal", "UTF-8"]
---

컴퓨터는 모든 값을 비트로 저장한다. 그 표현 방식 때문에 `int`가 갑자기 음수가 되고, `0.1 + 0.2`가 `0.3`이 아니고, 한글 길이가 `String.length()`와 바이트 수에서 다르게 나온다. 백엔드에서 금액, ID, 문자열을 다루다 만나는 문제들의 원인이다.

## 정수와 2의 보수

n비트 부호 있는 정수는 **2의 보수**로 표현한다. 최상위 비트가 부호이고, 음수는 "비트를 뒤집고 1을 더한 값"이다. 덧셈 회로 하나로 양수와 음수를 같이 처리할 수 있어서 쓴다.

| 자료형 | 비트 | 범위 |
|--------|------|------|
| byte | 8 | -128 ~ 127 |
| int | 32 | -2,147,483,648 ~ 2,147,483,647 |
| long | 64 | -2⁶³ ~ 2⁶³-1 |

범위를 넘으면 **오버플로**가 나는데 Java는 예외 없이 값이 한 바퀴 돈다.

```java
int max = Integer.MAX_VALUE;
System.out.println(max + 1);                    // -2147483648
System.out.println(Math.addExact(max, 1));      // ArithmeticException 발생
```

범위가 아슬아슬한 값(합계, ID, 카운터)은 `long`을 쓰거나 `Math.addExact` 계열로 오버플로를 검출한다. 평균 인덱스를 `(low + high) / 2`로 계산하다 `int`가 넘치는 이진 탐색 버그가 유명하다. `low + (high - low) / 2`로 쓰면 피한다.

## 부동소수점

`double`은 IEEE 754 64비트 형식으로 **부호 1비트, 지수 11비트, 가수 52비트**다. `float`는 32비트(1, 8, 23)다. 2진수로 정확히 표현되지 않는 소수가 많아서 오차가 생긴다. 10진수 0.1이 2진수에서는 무한 소수가 되기 때문이다(1/3을 10진수로 못 쓰는 것과 같다).

```java
System.out.println(0.1 + 0.2);          // 0.30000000000000004
System.out.println(0.1 + 0.2 == 0.3);   // false
```

- 부동소수점 값은 `==`로 비교하지 않고 허용 오차 이내인지로 비교한다.
- `double`은 정수를 약 2⁵³까지만 정확히 표현한다. 그보다 큰 정수 ID를 `double`에 넣으면 값이 틀어진다. JavaScript의 `Number`가 `double`이라서 64비트 ID를 JSON으로 JS 클라이언트에 줄 때 문제가 되는 이유다. 큰 ID는 문자열로 내려준다.

## 금액은 BigDecimal

돈 계산에 `double`을 쓰지 않는다. 정확한 10진 연산이 필요하면 `BigDecimal`을 쓰거나, 금액을 가장 작은 단위의 정수(원, 센트)로 `long`에 저장한다.

```java
import java.math.BigDecimal;

BigDecimal a = new BigDecimal("0.1");          // 문자열 생성자를 쓴다
BigDecimal b = new BigDecimal("0.2");
System.out.println(a.add(b));                  // 0.3
System.out.println(new BigDecimal(0.1));       // 0.1000000000000000055511151231257827... (double의 오차가 그대로)
System.out.println(new BigDecimal("1.0").equals(new BigDecimal("1.00")));      // false (scale이 다름)
System.out.println(new BigDecimal("1.0").compareTo(new BigDecimal("1.00")));   // 0
```

- `BigDecimal`은 `double`로 만들지 않고 **문자열**로 만든다.
- 값이 같은지는 `equals`가 아니라 `compareTo`로 비교한다(`equals`는 소수 자릿수까지 같아야 한다).
- 나눗셈은 무한 소수가 나올 수 있으므로 자릿수와 반올림 모드를 지정한다.
- DB의 금액 컬럼은 `FLOAT`/`DOUBLE`이 아니라 `DECIMAL`을 쓴다.

## 문자 인코딩

문자를 바이트로 바꾸는 규칙이 인코딩이다. UTF-8은 문자마다 1~4바이트를 쓰는 가변 길이이고, ASCII는 1바이트, 한글은 보통 3바이트다.

```java
String s = "가나다";
System.out.println(s.length());                                       // 3 (UTF-16 코드 단위 수)
System.out.println(s.getBytes(java.nio.charset.StandardCharsets.UTF_8).length);  // 9
```

- Java `String`은 내부적으로 UTF-16이라 `length()`는 문자 수가 아니라 **UTF-16 코드 단위 수**다. 이모지 같은 보조 문자는 2개로 센다.
- 파일을 읽고 쓰거나 HTTP 본문을 바꿀 때 인코딩을 명시하지 않으면 환경 기본값에 따라 한글이 깨질 수 있다. `StandardCharsets.UTF_8`을 명시한다.
- DB 컬럼 길이가 "문자 수"인지 "바이트 수"인지도 DBMS와 설정마다 다르다.

## 스스로 점검 질문

1. 2의 보수에서 음수를 표현하는 방법과 `int` 오버플로가 한 바퀴 도는 이유는?
2. `0.1 + 0.2 != 0.3`인 이유를 2진수 표현으로 설명해 보라.
3. 금액 계산에 `double`을 쓰면 안 되는 이유와 대안은?
4. `new BigDecimal(0.1)`과 `new BigDecimal("0.1")`의 차이와 `equals` 대신 `compareTo`를 쓰는 이유는?
5. `"가나다".length()`와 UTF-8 바이트 수가 다른 이유는?

## 참고

- IEEE 754 표준, What Every Computer Scientist Should Know About Floating-Point Arithmetic (Goldberg)
- Oracle Java API 문서: BigDecimal, Math.addExact, String
- RFC 3629 (UTF-8)
