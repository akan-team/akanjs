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
(`auth`, `rate_limit`, `quota`, `overloaded`, `network`, `context`, `other`)와 상위 서비스의 HTTP `status`,
`code`가 실립니다. SIGINT나 SIGTERM은 진행 중인 턴을 `aborted`로 끝내고 세션은 남깁니다.

실행할 곳에 Bun도 `node_modules`도 필요 없는 한 파일로 컴파일하거나,
`bun node_modules/@akanjs/code/host/office.ts`로 소스에서 바로 실행합니다.

```bash
bun build --compile --splitting --minify --external react-devtools-core \
  node_modules/@akanjs/code/host/office.ts --outfile akan-office
```
