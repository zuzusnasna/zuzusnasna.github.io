---
layout: post
title: "Git 동작 원리: 객체 모델, 브랜치와 HEAD, merge와 rebase, reset의 세 가지 모드"
date: 2026-12-21 00:00:00 +0900
categories: ["CS 학습"]
section: "custom-cs-학습--개발-도구"
section_parent: "custom-cs-학습"
section_parent_label: "CS 학습"
section_label: "개발 도구"
tags: ["CS", "Git", "merge", "rebase", "reset"]
---

Git 명령은 외워서 쓰면 사고가 났을 때 되돌릴 수 없다. 내부 모델을 알면 `rebase`가 왜 위험한지, `reset --hard` 뒤에도 왜 복구할 수 있는지 설명할 수 있다.

## 객체 모델

Git은 **내용 기반 저장소**다. `.git/objects`에 네 종류의 객체를 저장하고, 각각 내용의 해시로 식별한다(기본은 SHA-1, 새 저장소는 SHA-256 선택도 가능).

| 객체 | 담는 것 |
|------|---------|
| blob | 파일 내용(파일 이름은 없음) |
| tree | 디렉터리. 이름 → blob 또는 하위 tree 목록 |
| commit | 최상위 tree, **부모 커밋**, 작성자, 메시지 |
| tag | 특정 객체에 붙인 이름(주석 태그) |

커밋은 변경분(diff)이 아니라 **그 시점 전체 스냅샷**(tree)을 가리킨다. 바뀌지 않은 파일은 같은 blob을 재사용하므로 공간을 아낀다. 커밋이 부모를 가리키는 구조 전체가 방향 있는 비순환 그래프(DAG)다([그래프 글]({% post_url 2026-12-21-ds-graph-bfs-dfs %})).

```bash
git cat-file -p HEAD            # 최신 커밋 객체의 내용(tree, parent, author, 메시지)
git cat-file -p HEAD^{tree}     # 그 시점의 루트 디렉터리
```

## 브랜치와 HEAD

- **브랜치**는 특정 커밋을 가리키는 **포인터**일 뿐이다(`.git/refs/heads/<이름>`에 커밋 해시 한 줄). 만드는 비용이 거의 없다.
- **HEAD**는 지금 체크아웃한 브랜치(또는 커밋)를 가리킨다. 커밋하면 현재 브랜치 포인터가 새 커밋으로 이동한다.
- 작업 영역(working tree), **스테이징 영역(index)**, 저장소(commit)의 세 곳이 있고 `git add`는 작업 영역 → 스테이징, `git commit`은 스테이징 → 저장소다.

## merge와 rebase

두 브랜치의 변경을 합치는 방법이 둘이다.

```text
      A---B---C   feature
     /
D---E---F---G     main
```

- **merge**: 두 브랜치의 공통 조상(E)과 양쪽 끝을 비교하는 3-way 병합으로 **병합 커밋**을 만든다. 기존 커밋은 그대로고 이력은 분기와 합류를 보여 준다. 한쪽이 다른 쪽의 조상이면 포인터만 옮기는 fast-forward가 된다.
- **rebase**: feature의 커밋 A, B, C를 G 뒤에 **다시 적용**해 일직선 이력을 만든다. 이때 커밋이 **새로 만들어져 해시가 바뀐다**(A', B', C').

```bash
git switch feature
git rebase main          # feature를 main 위로 옮김
```

**이미 공유한(push한) 브랜치를 rebase하면 안 된다.** 다른 사람이 가진 커밋과 해시가 달라져 이력이 갈라지기 때문이다. 내 로컬 작업을 정리할 때만 쓰고 공유 브랜치에는 merge를 쓰는 것이 기본 원칙이다. 충돌이 나면 양쪽 코드를 읽고 결정하는 것은 사람의 몫이다.

## reset의 세 가지 모드

`git reset <커밋>`은 현재 브랜치 포인터를 옮긴다. 무엇까지 되돌리는지가 모드마다 다르다.

| 모드 | 브랜치 포인터 | 스테이징 | 작업 영역 |
|------|-------------|---------|-----------|
| `--soft` | 이동 | 유지 | 유지 |
| `--mixed`(기본) | 이동 | 되돌림 | 유지 |
| `--hard` | 이동 | 되돌림 | **되돌림(변경 삭제)** |

`--hard`는 커밋하지 않은 변경을 지우므로 위험하다. 커밋은 되돌려도 `git reflog`에 HEAD의 이동 기록이 남아 있어 한동안 복구할 수 있다. 이미 공유한 커밋을 취소할 때는 이력을 고치는 reset 대신 반대 변경을 새 커밋으로 만드는 `git revert`를 쓴다.

## 협업에서 자주 쓰는 것

- 브랜치 전략과 PR 단위를 작게 유지하면 충돌이 줄어든다.
- 비밀 값이 커밋에 들어가면 이후 커밋에서 지워도 **이력에 남는다.** 키를 즉시 폐기하는 것이 먼저다.
- CI에서 푸시마다 빌드와 테스트를 돌리는 흐름은 [GitHub Actions 글]({% post_url 2026-11-02-github-actions와-ci-cd %})에 있다.
- `git log --graph --oneline --all`로 이력 모양을 확인하는 습관이 도움이 된다.

## 스스로 점검 질문

1. Git의 네 가지 객체와 커밋이 가리키는 것은?
2. 브랜치가 "포인터"라는 말의 의미와 브랜치를 만드는 비용이 낮은 이유는?
3. merge와 rebase의 이력 모양과 해시 변화의 차이는?
4. 공유한 브랜치를 rebase하면 안 되는 이유는?
5. `reset --soft`, `--mixed`, `--hard`의 차이와, 실수로 `--hard`를 했을 때 복구 방법은?

## 참고

- Pro Git (Scott Chacon), 10장 Git Internals: https://git-scm.com/book
- Git 문서: git-rebase, git-reset, git-reflog
