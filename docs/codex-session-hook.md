# codex 세션 훅 설치 (재부팅 자동 재개용)

whosup은 herdr 칸에서 도는 codex의 대화 id를 codex가 직접 알려 준 기록으로 확정한다. 이 기록은 codex의 `SessionStart` 훅이 쓴다. 훅이 없거나 codex를 공용 데몬 모드로 띄우면 대화 id를 확정하지 못한다. 그때 재부팅 복구는 그 폴더에 대화형 codex 대화(exec·하위 에이전트 제외)가 하나뿐일 때만 그 대화를 '확인 필요'로 올리고, 나머지는 대상에서 뺀다.

## 1. codex는 `--no-daemon`으로 띄운다

```sh
codex --no-daemon
```

공용 데몬 모드(`--no-daemon` 없음)에서는 훅을 칸의 codex가 아니라 공용 데몬이 띄운다. 그래서 훅 기록이 어느 칸 것인지 믿을 수 없다. 데몬이 넘겨받는 `HC_TERMINAL_ID`도 데몬을 처음 띄운 칸의 값이다(실측 `/tmp/resume-e2e/codex2`).

재부팅 뒤 whosup이 넣는 재개 명령도 같은 방식이다. 전역 플래그는 `resume` 앞에 둔다.

```sh
cd -- '<대화 폴더>' && codex --no-daemon resume <id>
```

이 명령은 설정 `resume_cmd:codex`(기본 `codex --no-daemon resume {id}`)로 바꿀 수 있다.

## 2. `~/.codex/hooks.json`의 `SessionStart` 배열에 한 묶음을 더한다

이미 있는 묶음은 그대로 두고 아래 묶음을 배열 끝에 붙인다. `matcher`는 넣지 않는다. 처음 시작할 때(`startup`), `resume`, `/new` 모두에서 기록을 새로 써야 하기 때문이다.

```json
{
  "hooks": [
    {
      "type": "command",
      "command": "[ -f <whosup 설치 경로>/scripts/codex-session-hook.mjs ] && /opt/homebrew/bin/node <whosup 설치 경로>/scripts/codex-session-hook.mjs || true"
    }
  ]
}
```

- 경로는 whosup을 설치한 곳(예: `~/whosup`)이다. 이 브랜치가 병합된 뒤에야 그 자리에 파일이 생긴다. 앞의 `[ -f … ]` 검사가 그 전에는 훅을 조용히 건너뛰게 한다.
- `node`는 절대경로로 쓴다. codex를 띄운 셸의 PATH에 기대지 않으려는 것이다.
- codex는 검토(승인)하지 않은 훅을 돌리지 않는다("hooks need review before they can run."). 승인은 `~/.codex/config.toml`에 `[hooks.state."<hooks.json 경로>:session_start:<묶음 번호>:<훅 번호>"]`의 `trusted_hash`로 저장된다. 그래서 반영한 뒤에는 꼭 다음을 한다.
  1. codex를 한 번 대화형으로 띄운다(`codex --no-daemon`).
  2. 시작 화면의 hooks review에서 새 훅을 승인한다. 지금 `SessionStart`에 묶음이 5개라면 끝에 붙인 새 묶음의 열쇠는 `session_start:5:0`이다.
  3. 5절의 기록 파일 확인을 한다. 검토를 건너뛰면 기록이 생기지 않고 모든 codex 칸이 `codex_no_record`로 떨어진다.
- 묶음을 배열 중간에 끼우지 않는다. 열쇠가 묶음 번호로 정해져서, 뒤의 기존 훅들의 번호가 밀려 승인을 다시 받아야 한다.
- 훅은 stdout·stderr에 아무것도 쓰지 않는다. 늘 0으로 끝나고, 3초가 넘으면 스스로 끝난다. 그래서 codex의 동작은 바뀌지 않는다.

## 3. 훅이 쓰는 것

받는 것은 두 가지다. 하나는 stdin JSON `{ session_id, transcript_path, cwd, hook_event_name, source, … }`이고, 다른 하나는 herdr가 칸에 넣어 주는 환경 변수 `HC_SESSION`·`HC_TERMINAL_ID`다.

쓰는 곳은 다음과 같다.

```
~/.local/state/whosup-agent-sessions/codex/<HC_SESSION>/<HC_TERMINAL_ID>.json
{ "session_id", "cwd", "transcript_path", "source", "event", "at", "ppid", "hook_ppid" }
```

- 임시 파일에 쓴 뒤 이름을 바꾼다(원자적 쓰기). 같은 칸에서 `/new`나 `resume`을 하면 덮어쓴다.
- `ppid`는 훅을 띄운 codex 프로세스다. 사이에 `sh -c`가 끼면 그 셸의 부모를 적는다.
- 훅을 띄운 프로세스가 공용 데몬(`codex app-server … --managed-daemon`)이나 `codex exec`이면 적지 않는다. 데몬은 처음 띄운 칸의 환경을 물려받아 다른 칸의 대화도 그 칸 기록으로 보내고, `codex exec`(칸 안에서 에이전트 도구가 돌린 것 포함)는 칸의 대화가 아니다.
- `HC_SESSION`·`HC_TERMINAL_ID`가 없거나 경로로 쓸 수 없는 값이면 아무것도 쓰지 않는다. herdr 밖에서 띄운 codex가 이 경우다.
- 저장 위치는 `WHOSUP_AGENT_SESSIONS_DIR`로 바꿀 수 있다. 바꾸면 보드도 같은 값을 써야 한다.

## 4. whosup이 확정하는 조건

`src/runtime/sessions.mjs`의 `codex` 해석기가 다음 셋을 모두 확인하면 그 대화 id를 확정한다(재부팅 복구 표의 출처 '훅 기록으로 확정').

1. 그 칸(코어 이름·터미널 주소)의 기록이 있다.
2. 기록의 `ppid`가 그 칸의 프로세스(fg와 자손 6단)이고 지금 살아 있다.
3. 기록 시각이 그 프로세스가 시작된 뒤다. 앞선 codex의 기록이 pid 재사용으로 맞아 보이는 일을 막는다.
4. `ppid`의 실행 인자가 대화형 codex다(`app-server`·`--managed-daemon`·`exec`가 아니다). 공용 데몬은 처음 띄운 칸의 codex TUI 자식으로 남아 2번을 통과하기 때문이다.
5. 그 대화의 `threads` 행이 대화형이다: `source`가 `cli`(제자리 TUI) 또는 `vscode`(데몬을 거친 TUI)이고 하위 에이전트(`thread_source='subagent'`)가 아니다. 행이 아직 없으면(첫 요청 전) id만 알리고 확정은 미룬다.

대화 있음은 `first_user_message`가 비어 있지 않은지로 본다. codex 0.172는 `has_user_event`를 채우지 않는다(운영 12196행 모두 0).

확정하지 못하면 이렇게 처리한다.

- fg 실행 인자가 `codex … resume <id>`이면 그 id를 쓰되 '확인 필요'로 둔다.
- 그것도 없으면 까닭을 남긴다. `daemon`은 `--no-daemon` 없이 띄웠거나 기록을 데몬이 쓴 경우이고, `no_record`는 훅 기록이 없는 경우다. 재부팅 표에는 이 까닭이 "codex가 공용 데몬 모드…" 또는 "codex 세션 기록이 없어…"로 보인다.

## 5. 설치 확인

1. herdr 칸에서 `codex --no-daemon`을 띄운다.
2. 그 칸의 기록 파일이 생겼는지 본다.

```sh
ls ~/.local/state/whosup-agent-sessions/codex/*/
```

3. 보드에서 그 칸의 대화 id가 확정됐는지 본다. 재부팅 복구 표의 출처가 '훅 기록으로 확정'이면 된다.
