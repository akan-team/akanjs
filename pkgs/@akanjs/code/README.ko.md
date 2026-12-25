# @akanjs/code

[English](https://github.com/akan-team/akanjs/blob/main/pkgs/@akanjs/code/README.md) | [Docs](https://akanjs.com/docs) | [npm](https://www.npmjs.com/package/@akanjs/code) | [CLI](https://www.npmjs.com/package/@akanjs/cli)

`akan code` 뒤의 코딩 에이전트입니다. 엔진, 에이전트가 쓰는 도구, 터미널 UI가 들어 있습니다.

`akan code` 명령은 `@akanjs/cli`에 있지만, 에이전트와 에이전트가 쓰는 LLM 공급자 SDK는 이 패키지로 배포됩니다.
그래서 `akan code`를 쓰지 않는 워크스페이스는 그 SDK를 설치하지 않습니다.

## 설치

워크스페이스에 `@akanjs/cli`와 정확히 같은 버전으로 설치합니다.

```bash
bun add -d @akanjs/code@<akan 버전>
```

패키지가 없거나 버전이 다르면 `akan code`가 이 명령을 알려 주고, 터미널에서는 대신 실행할지 묻고, 그 밖에는 이
명령과 함께 종료합니다.

## 사용

```ts
import { CodeAgent } from "@akanjs/code";
```

`@akanjs/code`는 에이전트를 직접 품는 SDK 진입점이며, 가져오면 엔진이 로드됩니다. `@akanjs/code/host`는
`akan code`가 먼저 로드하는 가벼운 진입점으로, 실행 모드에 필요한 엔진만 띄웁니다.

함께 배포되는 akan 스킬은 `@akanjs/devkit`(`@akanjs/devkit/codeAgent`)에 남아 있으므로 `akan agent install`은 이
패키지 없이도 동작합니다.

## 한 번 실행의 종료 코드

`akan code "<프롬프트>"`와 `akan-office "<프롬프트>"`는 스크립트가 읽을 수 있는 코드로 끝납니다. `--json`이면 마지막
`turn_end`에도 같은 내용이 있습니다.

| 코드 | 의미 |
| --- | --- |
| `0` | 턴이 끝났거나, 답을 기다리려고 턴을 닫았습니다. 글이 없는 답도 끝난 턴이며, stderr에 그렇게 적습니다. |
| `1` | 재시도 뒤에도 모델 호출이 실패했거나, 답이 출력 한도에서 잘렸거나, 실행을 시작하지 못했습니다. 이유는 stderr에 나옵니다. |
| `130`, `143` | SIGINT나 SIGTERM이 실행을 끝냈습니다. 세션은 남습니다. |

## office 프로필

`akan code --profile office`는 워크스페이스가 아닌 아무 폴더에서나 에이전트를 실행합니다. akan 도구와
`akan verify`가 없고, 아무것도 묻지 않으며, 에이전트 자신의 파일을 그 폴더에 쓰지 않습니다. 이 패키지의
`host/office.ts`는 나머지 CLI를 거치지 않고 같은 프로필을 띄우며 같은 플래그를 받습니다. 아래처럼 컴파일하면
`akan-office`가 됩니다.

```bash
akan-office "<프롬프트>" --json --session-dir <dir> --system-prompt-file <file> --model <provider>/<id>
akan-office "<프롬프트>" --json --session-dir <dir> --resume <세션 id>
akan-office --rpc --session-dir <dir>
```

`--add-dir <dir>`는 파일 도구가 다른 디렉터리에도 닿게 하고, `--append-system-prompt-file`은 에이전트의 지시를
바꾸는 대신 뒤에 덧붙입니다. `turn_end`에는 그 턴의 `usage`가, 모델 호출이 실패했으면 종류가 붙은 `error`
(`auth`, `rate_limit`, `quota`, `overloaded`, `network`, `context`, `malformed_output`, `other`)와 상위 서비스의
HTTP `status`, `code`가 실립니다. SIGINT나 SIGTERM은 진행 중인 턴을 `aborted`로 끝내고 세션은 남깁니다.

프롬프트 하나가 재시도까지 포함해 한 턴입니다. 출력 한도에 잘린 답은 두 번까지 이어 쓰게 하고, 그래도 잘리면
`truncated`로 끝납니다. 도구 호출을 본문에 글로 쓴 답은 한 번 되돌려 보내고, 또 그러면 `malformed_output`으로
끝납니다. `--resume` 뒤 결과 없이 남은 호출은 "결과를 알 수 없으니 실제 상태를 확인하라"로 읽힙니다.

압축은 정해진 절로 나뉜 요약, 첫 사람 메시지와 최근 사람 메시지, 다룬 파일 목록을 남깁니다. 압축 전 대화는
`<session dir>/transcripts/<session id>/compaction-<n>.txt`에 쓰이고, 에이전트는 읽을 수만 있습니다. 이 파일은
아무것도 지우지 않으니 세션과 함께 폴더를 지우세요.

## `--rpc`의 백그라운드 작업

`--subagents <n>`은 서브에이전트를 동시에 그만큼 돌릴 수 있게 하고(office 프로필은 기본이 없음),
`--subagent-budget <tokens>`는 서브에이전트 전체가 쓸 토큰 상한이며 `0`은 상한 없음입니다.
`--compact-at-tokens <n>`은 압축 기준을 `--compact-at <percent>` 대신 토큰 수로 줍니다.

`--subagent-model <provider>/<id>`는 모든 서브에이전트를 메인 세션의 모델 대신 그 모델로 돌립니다. 자기 `model`을
적은 사용자 정의 에이전트는 그 모델을 씁니다. `--append-subagent-system-prompt-file <path>`는 파일 내용을 모든
서브에이전트의 지시 뒤에 붙입니다. 메인 세션의 `--system-prompt-file`과 `--append-system-prompt-file`은
서브에이전트에 가지 않습니다. `--coordinator`는 메인 세션에 `task`, `task_list`, `task_message`, `task_stop`만
남겨, 일이 도는 동안에도 바로 답할 수 있게 합니다. 서브에이전트는 여전히 프로필 전체로 만들어지고, `explore`는
읽기 전용 그대로입니다. `--subagents 1` 이상이 필요합니다.

`task`를 `background: true`로 부르면 바로 돌아오고, 서브에이전트는 턴이 끝난 뒤에도 일합니다. 메인 세션은
`task_stop`, `task_message`(실행 중인 작업은 도구 호출 사이에 답하고, 끝난 작업은 같은 id로 다시 시작),
`task_list`도 받습니다. 서브에이전트 자신의 이벤트는 스트림에 나오지 않습니다.

| 프레임 | 의미 |
| --- | --- |
| `task_start { task }` | 작업이 시작됐거나 다시 시작됐습니다. `task.run`이 시작 횟수입니다. |
| `task_end { task, status, reason?, report }` | `finished`, `failed`, `stopped`. 멈춘 경우의 `reason`: `task_stop`, `abort`, `shutdown`, `unfinished_at_resume`. |
| `tasks { tasks }` | 실행 중인 작업 전체. 바뀔 때마다 보냅니다. |
| `turn_start { turnId, cause }` | `cause.kind`: `prompt`(요청 프레임의 `requestId` 포함), `task_end`·`task_message`(`taskId` 포함), `peer`, `answer`, `system`. |
| `message { role: "user", text, origin }` | 모든 입력을 그 턴의 `turn_end` 전에 그대로 되돌려 줍니다. 턴 도중에 온 입력은 그 턴에 합류합니다. |

끝났거나 실패한 작업은 메인 세션의 턴을 스스로 엽니다. 멈춘 작업은 열지 않고, 메인 세션이 다음 턴에 읽습니다.

| 명령 | 의미 |
| --- | --- |
| `abort { all: true }` | 턴과 모든 작업을 멈추고 항상 `idle`을 보냅니다. 응답에 멈춘 id가 실립니다. |
| `task_stop { taskId }` | 작업 하나를 멈춥니다. |
| `shutdown { drain: true }` | 턴, 모든 작업, 작업이 여는 턴이 끝나기를 기다린 뒤 0으로 종료합니다. |
| `set_auto_compact { tokens }` | 토큰 수로 주는 압축 기준입니다. |

drain 없이 입력이 끝나면 SIGINT·SIGTERM과 마찬가지로 전부 멈추므로, 호스트가 죽어도 작업이 남지 않습니다.
`--resume`은 이전 프로세스와 함께 죽은 작업을 `unfinished_at_resume`의 `task_end`로 알리며, 그런 작업은 다시
시작할 수 없습니다.

실행할 곳에 Bun도 `node_modules`도 필요 없는 한 파일로 컴파일하거나,
`bun node_modules/@akanjs/code/host/office.ts`로 소스에서 바로 실행합니다.

```bash
bun build --compile --splitting --minify --external react-devtools-core \
  node_modules/@akanjs/code/host/office.ts --outfile akan-office
```
