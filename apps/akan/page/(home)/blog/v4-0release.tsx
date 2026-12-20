import { usePage } from "@apps/akan/client";
import { Code, DocsToc, JellyKicker, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { badgeRecipe, Link } from "akanjs/ui";
import { BsArrowRight } from "react-icons/bs";

type Phrase = Record<"en" | "ko", string>;

interface Glance {
  href: string;
  value: string;
  label: Phrase;
}

interface Feature {
  id: string;
  nav: Phrase;
  title: Phrase;
  lead: Phrase;
  body: Phrase[];
  snippet?: { title: string; code: string };
  links: { href: string; label: Phrase }[];
}

interface Improvement {
  title: Phrase;
  desc: Phrase;
  href: string;
}

interface BreakingRow {
  name: string | Phrase;
  change: Phrase;
  action: Phrase;
}

interface Stat {
  value: string;
  label: Phrase;
  detail: string;
}

interface UpgradeCheck {
  title: Phrase;
  desc: Phrase;
  href?: string;
}

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";

const glance: Glance[] = [
  {
    href: "#v40-bun",
    value: "1.5",
    label: { en: "the lowest Bun Akan.js runs on", ko: "Akan.js가 지원하는 가장 낮은 Bun 버전" },
  },
  {
    href: "#v40-performance",
    value: "−74%",
    label: { en: "akan lint-all on a large workspace", ko: "큰 워크스페이스에서 akan lint-all 시간" },
  },
  {
    href: "#v40-check",
    value: "0.8 s",
    label: {
      en: "a typecheck with bun check, where the default took 23.2 s",
      ko: "bun check 타입 검사. 기본 검사는 23.2초",
    },
  },
];

const breaking: BreakingRow[] = [
  {
    name: "Bun 1.5",
    change: {
      en: "Bun 1.4 is no longer supported. akan and create-akan-workspace refuse to start on it.",
      ko: "Bun 1.4는 더 이상 지원하지 않습니다. akan과 create-akan-workspace가 시작을 거부합니다.",
    },
    action: {
      en: "Run bun upgrade on every machine, CI included.",
      ko: "CI를 포함한 모든 곳에서 bun upgrade를 실행합니다.",
    },
  },
  {
    name: "bun lint",
    change: {
      en: "Lint reads oxlint.config.ts. akan lint and akan verify refuse a workspace without one.",
      ko: "lint는 oxlint.config.ts를 읽습니다. 없으면 akan lint와 akan verify가 거부합니다.",
    },
    action: { en: "Run akan repair lint.", ko: "akan repair lint를 실행합니다." },
  },
  {
    name: "bun fmt",
    change: {
      en: "Formatting reads the [fmt] table in bunfig.toml. Biome and biome.json leave the workspace.",
      ko: "포맷은 bunfig.toml의 [fmt] 테이블을 읽습니다. Biome과 biome.json은 워크스페이스에서 빠집니다.",
    },
    action: {
      en: "Run bun fmt --no-script once and commit it alone.",
      ko: "bun fmt --no-script를 한 번 실행하고 따로 커밋합니다.",
    },
  },
  {
    name: { en: "Suppressions", ko: "suppression" },
    change: {
      en: "A biome-ignore comment becomes eslint-disable-next-line akan/<rule> or // prettier-ignore.",
      ko: "biome-ignore 주석은 eslint-disable-next-line akan/<rule> 또는 // prettier-ignore가 됩니다.",
    },
    action: { en: "akan repair lint rewrites them.", ko: "akan repair lint가 고쳐 줍니다." },
  },
  {
    name: { en: "Removed names", ko: "사라진 이름" },
    change: {
      en: "Names deprecated in 3.2 or earlier are gone from akanjs, and 3.3's from @akanjs/devkit.",
      ko: "3.2 이전에 deprecated된 이름이 akanjs에서, 3.3의 이름이 @akanjs/devkit에서 사라졌습니다.",
    },
    action: { en: "Typecheck points at each use.", ko: "타입 검사가 쓰인 곳을 짚어 줍니다." },
  },
  {
    name: { en: "Render cap", ko: "렌더 상한" },
    change: {
      en: "The render worker's concurrency cap, its two env variables and its metrics are gone.",
      ko: "render worker의 동시 실행 상한과 env 변수 두 개, metric이 사라졌습니다.",
    },
    action: { en: "Nothing, unless you set them: remove them.", ko: "설정했다면 지우세요. 아니면 할 일이 없습니다." },
  },
];

const features: Feature[] = [
  {
    id: "bun",
    nav: { en: "Bun 1.5", ko: "Bun 1.5" },
    title: { en: "Akan.js runs on what Bun 1.5 ships", ko: "Bun 1.5가 주는 것 위에서 돌아갑니다" },
    lead: {
      en: "Bun 1.5 is the floor: lint, format and an optional typecheck are Bun's own commands.",
      ko: "Bun 1.5가 최소 버전입니다. lint, 포맷, 선택형 타입 검사가 모두 Bun의 명령입니다.",
    },
    body: [
      {
        en: "akan and create-akan-workspace stop on Bun 1.4 and say to run bun upgrade. The default Docker image is oven/bun:1.5.0-slim, pinned by digest; an app that sets docker.image keeps its own.",
        ko: "akan과 create-akan-workspace는 Bun 1.4에서 멈추고 bun upgrade를 안내합니다. 기본 Docker 이미지는 digest로 고정한 oven/bun:1.5.0-slim이고, docker.image를 정한 앱은 그 이미지를 그대로 씁니다.",
      },
      {
        en: "Bun 1.5 builds for production unless told otherwise, so akan start now asks every bundle for development. NODE_ENV is read when akan runs: NODE_ENV=production akan start builds production bundles, as it did from source.",
        ko: "Bun 1.5는 따로 지정하지 않으면 프로덕션용으로 빌드하므로, akan start가 이제 모든 번들을 development로 만듭니다. NODE_ENV는 akan을 실행할 때 읽습니다. NODE_ENV=production akan start는 소스에서 실행할 때처럼 프로덕션 번들을 만듭니다.",
      },
    ],
    links: [{ href: "/docs/intro/upgrade", label: { en: "Upgrade guide", ko: "업그레이드 가이드" } }],
  },
  {
    id: "lint",
    nav: { en: "bun lint", ko: "bun lint" },
    title: { en: "Lint runs on bun lint", ko: "lint는 bun lint가 맡습니다" },
    lead: {
      en: "One file, oxlint.config.ts, names the rules; the workspace's own rules ride along.",
      ko: "oxlint.config.ts 파일 하나가 규칙을 정하고, 워크스페이스 고유의 규칙도 함께 실립니다.",
    },
    body: [
      {
        en: "akan.base holds the built-in and akan rules with their path scoping, and akan.typeAware the rules that read types. Those run in akan verify, not in akan lint or the commit hook. The GritQL plugin files are gone; the same rules are a bun lint plugin.",
        ko: "akan.base는 내장 규칙과 경로 범위가 정해진 akan 규칙을, akan.typeAware는 타입을 읽는 규칙을 담습니다. 타입을 읽는 규칙은 akan lint와 커밋 훅이 아니라 akan verify에서 돌아갑니다. GritQL 플러그인 파일은 없어졌고, 같은 규칙이 bun lint 플러그인으로 제공됩니다.",
      },
      {
        en: "A suppression names its rule: // eslint-disable-next-line akan/<rule> -- <reason>, covering the one line below it. An unused import is reported, not removed. Three rules were split so each has one level.",
        ko: "suppression은 규칙 이름을 적습니다. // eslint-disable-next-line akan/<rule> -- <reason>이 바로 아래 한 줄을 다룹니다. 쓰지 않는 import는 지우지 않고 알려 줍니다. 규칙 세 개는 둘로 나뉘어 각각 수준이 하나입니다.",
      },
    ],
    snippet: {
      title: "oxlint.config.ts",
      code: `import { akan } from "@akanjs/devkit/lint";

export default akan.compose(akan.base, akan.typeAware);`,
    },
    links: [{ href: "/conventions/workspace/lint", label: { en: "Lint", ko: "Lint" } }],
  },
  {
    id: "fmt",
    nav: { en: "bun fmt", ko: "bun fmt" },
    title: { en: "Formatting runs on bun fmt", ko: "포맷은 bun fmt가 맡습니다" },
    lead: {
      en: "The [fmt] table in bunfig.toml holds 120 columns, Bun's import order and Tailwind's class order.",
      ko: "bunfig.toml의 [fmt] 테이블에 120열, Bun의 import 순서, Tailwind의 class 순서가 있습니다.",
    },
    body: [
      {
        en: "akan lint, akan verify, the commit hook and the editor all format through it, and a workspace with a biome.json or no [fmt] table is refused. Classes sort from one stylesheet, so run bun install first: without node_modules they stay as written.",
        ko: "akan lint, akan verify, 커밋 훅, 에디터가 모두 이것으로 포맷하고, biome.json이 있거나 [fmt] 테이블이 없는 워크스페이스는 거부됩니다. class는 스타일시트 하나로 정렬되므로 bun install을 먼저 실행하세요. node_modules가 없으면 그대로 남습니다.",
      },
      {
        en: "Only TypeScript and JSON are formatted, as before, and env files holding secrets never are. The commit hook no longer stages a whole file it formatted: it stops the commit if the staged part is not formatted.",
        ko: "포맷 대상은 전과 같이 TypeScript와 JSON뿐이며, 시크릿이 든 env 파일은 포맷하지 않습니다. 커밋 훅은 포맷한 파일 전체를 스테이지하지 않고, 스테이지된 부분이 포맷되어 있지 않으면 커밋을 멈춥니다.",
      },
    ],
    snippet: {
      title: "Terminal",
      code: `bun fmt --no-script
bun fmt --no-script --check`,
    },
    links: [{ href: "/conventions/workspace/lint", label: { en: "Lint and format", ko: "Lint와 포맷" } }],
  },
  {
    id: "check",
    nav: { en: "bun check", ko: "bun check" },
    title: { en: "A typecheck in under a second", ko: "1초 안에 끝나는 타입 검사" },
    lead: {
      en: "AKAN_TYPECHECKER=bun typechecks with bun check. It is opt-in, and TypeScript stays on 6.",
      ko: "AKAN_TYPECHECKER=bun이면 bun check로 타입을 검사합니다. 선택 사항이고 TypeScript는 6에 머뭅니다.",
    },
    body: [
      {
        en: "It applies to akan typecheck, akan verify and the typecheck of akan build. A diagnostic has the same file, line, column, code and message under either checker, and without the variable nothing changes.",
        ko: "akan typecheck, akan verify, akan build의 타입 검사에 적용됩니다. 진단은 어느 검사기에서나 파일, 줄, 열, 코드, 메시지가 같고, 변수가 없으면 아무것도 달라지지 않습니다.",
      },
      {
        en: "bun check is a port of TypeScript 7's checker, so it can report an error TypeScript 6 accepts, and an editor on TypeScript 7 shows the same one. typescript itself stays at 6 because the compiler API that sync, the scanners and the editor extension use is not in TypeScript 7's package.",
        ko: "bun check는 TypeScript 7 검사기의 포트라서 TypeScript 6이 받아들이는 오류를 낼 수 있고, TypeScript 7을 쓰는 에디터도 같은 오류를 보여 줍니다. typescript 자체는 6에 머뭅니다. sync, 스캐너, 에디터 확장이 쓰는 컴파일러 API가 TypeScript 7 패키지에 없기 때문입니다.",
      },
    ],
    snippet: { title: "Terminal", code: "AKAN_TYPECHECKER=bun akan verify <app-or-lib>" },
    links: [{ href: "/references/cli/application", label: { en: "akan typecheck", ko: "akan typecheck" } }],
  },
  {
    id: "editor",
    nav: { en: "Editor", ko: "에디터" },
    title: { en: "The editor formats and lints through Bun", ko: "에디터도 Bun으로 포맷하고 검사합니다" },
    lead: {
      en: "The Akan.js VS Code extension formats on save with bun fmt and shows what bun lint finds.",
      ko: "Akan.js VS Code 확장이 저장할 때 bun fmt로 포맷하고, bun lint가 찾은 것을 보여 줍니다.",
    },
    body: [
      {
        en: "The extension, akanjs.akan, is the formatter for TypeScript and JSON, and shows the untyped lint findings of a file when it is opened or saved. It needs Bun 1.5, does neither in an untrusted workspace and never reads an env file. akan.format.enabled and akan.lint.enabled turn each off.",
        ko: "확장(akanjs.akan)이 TypeScript와 JSON의 포매터이고, 파일을 열거나 저장할 때 타입 없이 찾은 lint 결과를 보여 줍니다. Bun 1.5가 필요하고, 신뢰하지 않는 워크스페이스에서는 둘 다 하지 않으며 env 파일은 읽지 않습니다. akan.format.enabled와 akan.lint.enabled로 각각 끌 수 있습니다.",
      },
    ],
    links: [{ href: "/docs/intro/upgrade", label: { en: "Upgrade guide", ko: "업그레이드 가이드" } }],
  },
  {
    id: "errors",
    nav: { en: "Coded errors", ko: "코드가 붙은 에러" },
    title: { en: "The server's last errors carry codes", ko: "서버의 남은 에러에도 코드가 붙었습니다" },
    lead: {
      en: "Ops, migration, log tail and tunnel failures now carry a code, and a reference page lists them all.",
      ko: "ops, 마이그레이션, 로그 tail, 터널의 실패에 코드가 붙고, 레퍼런스 페이지가 모두 나열합니다.",
    },
    body: [
      {
        en: "Eight new classes join the server's coded errors, among them AgeEncryptionError, SnapshotCaptureError, OpsCommandError, MigrationScriptError and TunnelError. Messages are unchanged, so a check on the message still matches; branch on error.code or Class.is(error) instead.",
        ko: "서버의 코드 달린 에러에 클래스 여덟 개가 더해졌습니다. AgeEncryptionError, SnapshotCaptureError, OpsCommandError, MigrationScriptError, TunnelError 등입니다. 메시지는 그대로라서 메시지를 검사하던 코드도 계속 동작하며, 이제는 error.code나 Class.is(error)로 분기하세요.",
      },
    ],
    links: [{ href: "/references/akanjs/errors", label: { en: "Error codes", ko: "에러 코드" } }],
  },
];

const teamImprovements: Improvement[] = [
  {
    title: { en: "A release with provenance", ko: "출처가 남는 릴리스" },
    desc: {
      en: "A stable release is published by the npm-publish workflow, with npm provenance, the version tag and a GitHub release.",
      ko: "안정 릴리스는 npm-publish 워크플로가 npm provenance, 버전 태그, GitHub release와 함께 게시합니다.",
    },
    href: "/docs/intro/upgrade",
  },
  {
    title: { en: "Packages without their tests", ko: "테스트가 빠진 패키지" },
    desc: {
      en: "@akanjs/devkit and @akanjs/code no longer ship their own tests and fixtures. The devkit tarball goes from 1,101 files to 732.",
      ko: "@akanjs/devkit과 @akanjs/code가 자기 테스트와 fixture를 더 이상 싣지 않습니다. devkit tarball은 1,101개에서 732개 파일이 됩니다.",
    },
    href: "/references/cli/application",
  },
  {
    title: { en: "Server options in a signal test", ko: "signal 테스트의 서버 옵션" },
    desc: {
      en: "configureSignalTest({ env }) lays options over the testing env, so a test names what its server boots with instead of expecting an ignored env file.",
      ko: "configureSignalTest({ env })가 testing env 위에 옵션을 얹으므로, 테스트가 git에서 제외된 env 파일에 기대지 않고 서버가 뜰 때의 옵션을 직접 적습니다.",
    },
    href: "/cheatsheet/dev/test",
  },
  {
    title: { en: "Shorter agent documents", ko: "짧아진 에이전트 문서" },
    desc: {
      en: "The documents a coding agent reads first repeat each other less. Run akan agent install to refresh a workspace's copies.",
      ko: "코딩 에이전트가 가장 먼저 읽는 문서가 서로 덜 반복합니다. akan agent install로 워크스페이스의 사본을 새로 받으세요.",
    },
    href: "/conventions/workspace/lint",
  },
  {
    title: { en: "A limit on the report endpoint", ko: "report endpoint의 제한" },
    desc: {
      en: "/_akan/csp-report takes at most 30 posts a minute from one address, an IPv6 address counted by its /64. Past that it answers 429.",
      ko: "/_akan/csp-report는 한 주소에서 분당 최대 30건만 받습니다. IPv6 주소는 /64 단위로 셉니다. 넘으면 429로 답합니다.",
    },
    href: "/references/akanjs/errors",
  },
  {
    title: { en: "akan code on pi 1.10.0", ko: "pi 1.10.0 위의 akan code" },
    desc: {
      en: "The agent runtime moves from pi 1.5.2 to 1.10.0. Its find tool reads a pattern with a / relative to the folder it searches.",
      ko: "에이전트 런타임이 pi 1.5.2에서 1.10.0으로 올라갑니다. find 도구는 /가 있는 패턴을 검색하는 폴더 기준으로 읽습니다.",
    },
    href: "/references/cli/code",
  },
];

const removals: Phrase[] = [
  {
    en: "Names deprecated in 3.2 or earlier are removed from akanjs, among them Logger#log(), the @Transaction() decorator, countDocuments(query), the slice's .body() and AgentRequestContext. The changelog gives what to write instead.",
    ko: "3.2 이전에 deprecated된 이름이 akanjs에서 제거됐습니다. Logger#log(), @Transaction() 데코레이터, countDocuments(query), slice의 .body(), AgentRequestContext 등입니다. 대신 쓸 것은 변경 로그에 있습니다.",
  },
  {
    en: "The names 3.3 deprecated in @akanjs/devkit are removed: FileEditor, selectModel and the TypeScript program helpers.",
    ko: "3.3에서 deprecated된 @akanjs/devkit의 이름이 제거됐습니다. FileEditor, selectModel, TypeScript program 헬퍼입니다.",
  },
  {
    en: "The render worker's concurrency cap is gone. It was off unless AKAN_RSC_WORKER_MAX_CONCURRENCY was set, and AKAN_RSC_WORKER_MAX_QUEUE is ignored too. The 503 from a full queue, its busy page and five metrics go with it.",
    ko: "render worker의 동시 실행 상한이 없어졌습니다. AKAN_RSC_WORKER_MAX_CONCURRENCY를 설정하지 않으면 꺼져 있던 기능이고, AKAN_RSC_WORKER_MAX_QUEUE도 무시됩니다. 대기열이 찼을 때의 503, 그 안내 페이지, metric 다섯 개도 함께 사라집니다.",
  },
  {
    en: "Biome, biome.json, @biomejs/biome and the grit plugin files leave the workspace and the packages.",
    ko: "Biome, biome.json, @biomejs/biome, grit 플러그인 파일이 워크스페이스와 패키지에서 빠집니다.",
  },
];

const performanceStats: Stat[] = [
  {
    value: "−74%",
    label: { en: "akan lint-all on a large workspace", ko: "큰 워크스페이스의 akan lint-all" },
    detail: "44.5 s → 11.6 s",
  },
  {
    value: "0.5–3.4 s",
    label: { en: "bun fmt over the whole tree", ko: "전체 트리를 bun fmt로 포맷" },
    detail: "8,890 files",
  },
  {
    value: "−97%",
    label: { en: "typecheck of the docs app with bun check", ko: "bun check로 docs 앱 타입 검사" },
    detail: "23.2 s → 0.8 s",
  },
  {
    value: "−33%",
    label: { en: "files in the devkit tarball", ko: "devkit tarball의 파일 수" },
    detail: "1,101 → 732",
  },
];

const fixes: Phrase[] = [
  {
    en: "A Postgres URL's max sizes the connection pool. POSTGRES_URL=…?max=20 used to open a pool of one connection.",
    ko: "Postgres URL의 max가 커넥션 풀 크기를 정합니다. POSTGRES_URL=…?max=20이 연결 하나짜리 풀을 열던 문제가 사라졌습니다.",
  },
  {
    en: "A stored document missing a field no longer reads null where the field declares a default, in a read that names its fields or on a model with a field.secret.",
    ko: "저장된 문서에 없는 필드가, 필드를 지정한 읽기나 field.secret이 있는 모델의 읽기에서 선언한 기본값 대신 null로 읽히던 문제가 사라졌습니다.",
  },
  {
    en: "ScreenNavigator slides to the right screen and sizes its screens correctly with three or more menus.",
    ko: "ScreenNavigator가 메뉴 셋 이상일 때 올바른 화면으로 이동하고 화면 크기도 바르게 잡습니다.",
  },
  {
    en: "A workspace scan that reaches the same lib from several apps or libs now scans that lib once.",
    ko: "여러 앱이나 라이브러리에서 같은 lib에 닿는 워크스페이스 스캔이 그 lib을 한 번만 스캔합니다.",
  },
];

const upgradeSteps = `bun upgrade
akan update
akan repair lint
bun install
bun fmt --no-script
akan lint-all
akan agent install`;

const upgradeChecks: UpgradeCheck[] = [
  {
    title: { en: "Be on 3.5 and green first", ko: "3.5에서 통과하는 상태로 시작하세요" },
    desc: {
      en: "Get akan verify to pass on 3.5, then start from a clean branch. Commit what akan repair lint changes, then run bun fmt --no-script and commit that alone.",
      ko: "3.5에서 akan verify를 통과시킨 뒤 깨끗한 브랜치에서 시작하세요. akan repair lint가 바꾼 것을 커밋하고, bun fmt --no-script는 따로 커밋하세요.",
    },
    href: "/docs/intro/upgrade",
  },
  {
    title: { en: "Move CI and the Docker image to Bun 1.5", ko: "CI와 Docker 이미지도 Bun 1.5로" },
    desc: {
      en: "A CI step that ran biome ci runs bun lint --no-script --type-aware, and one that ran biome format runs bun fmt --no-script --check. An image set with docker.image needs Bun 1.5.",
      ko: "biome ci를 돌리던 CI 단계는 bun lint --no-script --type-aware를, biome format을 돌리던 단계는 bun fmt --no-script --check를 돌립니다. docker.image로 정한 이미지는 Bun 1.5여야 합니다.",
    },
  },
  {
    title: { en: "Go through what the repair lists", ko: "repair가 알려 주는 항목을 확인하세요" },
    desc: {
      en: "akan repair lint lists what it cannot carry over: a rule level in biome.json, a biome-ignore with no finding under it, a range, a package.json script or a workflow that still runs Biome.",
      ko: "akan repair lint는 옮기지 못한 항목을 알려 줍니다. biome.json의 규칙 수준, 아래에 결과가 없는 biome-ignore, 범위 주석, 아직 Biome를 돌리는 package.json 스크립트나 워크플로입니다.",
    },
  },
  {
    title: { en: "Fix the unused imports by hand", ko: "쓰지 않는 import는 직접 지우세요" },
    desc: {
      en: "akan lint reports an unused import and does not remove it: eslint/no-unused-vars is an error to delete by hand.",
      ko: "akan lint는 쓰지 않는 import를 알려 줄 뿐 지우지 않습니다. eslint/no-unused-vars는 직접 지워야 하는 오류입니다.",
    },
  },
  {
    title: { en: "Replace the removed names", ko: "제거된 이름을 바꾸세요" },
    desc: {
      en: "Typecheck points at each use of a removed name. A deployment that still sets the render worker's two env variables can drop them at its convenience.",
      ko: "제거된 이름은 타입 검사가 쓰인 곳마다 짚어 줍니다. render worker의 env 변수 두 개를 아직 설정한 배포는 편한 때에 지우면 됩니다.",
    },
    href: "/docs/intro/upgrade",
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0: Bun이 맡는 툴체인 | Akan.js 블로그"
        : "Akan.js 4.0: a toolchain on Bun 1.5 | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0은 Bun 1.5를 최소 버전으로 삼고, lint는 bun lint가, 포맷은 bun fmt가 맡으며, Biome는 워크스페이스에서 빠집니다. 3.5에서 올릴 때 바뀌는 것과 할 일을 정리했습니다."
        : "Akan.js 4.0 requires Bun 1.5: lint runs on bun lint, formatting on bun fmt, and Biome leaves the workspace. What changes when you upgrade from 3.5, and what to do.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();
    return (
      <main className="min-h-screen text-foreground">
        <article className="mx-auto max-w-3xl px-6 py-10 lg:px-8">
          <header>
            <div className="mb-10 flex items-end justify-between gap-4">
              <JellyKicker>Akan.js 4.0</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note · Dec 21, 2026", ko: "릴리즈 노트 · 2026년 12월 21일" })}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0: a toolchain on Bun 1.5",
                ko: "Akan.js 4.0: Bun이 맡는 툴체인",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "4.0 is a toolchain release, not a feature release. Akan.js now requires Bun 1.5 and uses what it ships: bun lint, bun fmt and an optional bun check. Biome leaves the workspace. For a workspace owner that is Bun 1.5 on every machine and two commands, akan repair lint and bun fmt --no-script. The guide has the steps.",
                ko: "4.0은 기능 릴리스가 아니라 툴체인 릴리스입니다. Akan.js는 이제 Bun 1.5를 요구하고 Bun이 주는 bun lint, bun fmt, 선택형 bun check를 씁니다. Biome는 워크스페이스에서 빠집니다. 워크스페이스 주인이 할 일은 모든 환경의 Bun 1.5와 명령 두 개, akan repair lint와 bun fmt --no-script입니다. 순서는 가이드에 있습니다.",
              })}
            </p>
            <Link
              href="/docs/intro/upgrade"
              className="mt-4 inline-flex items-center gap-2 font-semibold text-primary hover:underline"
            >
              {l.trans({ en: "Read the upgrade guide", ko: "업그레이드 가이드 읽기" })} <BsArrowRight />
            </Link>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {glance.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className={panelRecipe(
                    { tone: "jelly", radius: "3xl", padding: "none" },
                    "group squish hover:tint-primary p-5 transition-shadow",
                  )}
                >
                  <p className="text-4xl font-black text-primary">{item.value}</p>
                  <p className="mt-2 text-sm leading-6 text-foreground/70 group-hover:text-foreground">
                    {l.trans(item.label)}
                  </p>
                </a>
              ))}
            </div>
            <nav className="mt-6 flex flex-wrap gap-2">
              {features.map((feature) => (
                <a
                  key={feature.id}
                  href={`#v40-${feature.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(feature.nav)}
                </a>
              ))}
              <a
                href="#v40-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Upgrading from 3.5", ko: "3.5에서 올라올 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v40-breaking" title={l.trans({ en: "Breaking changes", ko: "깨지는 변경" })}>
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Breaking changes", ko: "깨지는 변경" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "What changes, and what you do", ko: "무엇이 바뀌고, 무엇을 하나" })}
              </h2>
              <div className="jelly-glass mt-6 overflow-x-auto rounded-3xl p-2">
                <table className="w-full min-w-[34rem] text-left text-sm leading-6">
                  <thead className="text-xs font-bold tracking-[0.12em] text-foreground/45 uppercase">
                    <tr>
                      <th className="px-3 py-2">{l.trans({ en: "Change", ko: "바뀐 것" })}</th>
                      <th className="px-3 py-2">{l.trans({ en: "What it means", ko: "의미" })}</th>
                      <th className="px-3 py-2">{l.trans({ en: "You do", ko: "할 일" })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {breaking.map((row) => (
                      <tr
                        key={typeof row.name === "string" ? row.name : row.name.en}
                        className="border-t border-foreground/10 align-top"
                      >
                        <td className="px-3 py-3 font-bold">
                          {typeof row.name === "string" ? row.name : l.trans(row.name)}
                        </td>
                        <td className="px-3 py-3 text-foreground/70">{l.trans(row.change)}</td>
                        <td className="px-3 py-3 text-foreground/70">{l.trans(row.action)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Scroll.Slide>

            <Scroll.Slide id="v40-features" title={l.trans({ en: "What's new", ko: "새로워진 것" })} className="mt-20">
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "What's new", ko: "새로워진 것" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Six changes worth knowing", ko: "알아 둘 여섯 가지 변화" })}
              </h2>
            </Scroll.Slide>

            {features.map((feature, idx) => (
              <Scroll.Slide
                key={feature.id}
                id={`v40-${feature.id}`}
                title={l.trans(feature.nav)}
                className={idx === 0 ? "mt-12" : "mt-16"}
              >
                <p className="font-mono text-sm font-black text-primary">{String(idx + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 text-3xl font-black">{l.trans(feature.title)}</h3>
                <p className="mt-3 text-lg leading-7 font-semibold text-foreground/85">{l.trans(feature.lead)}</p>
                {feature.body.map((paragraph) => (
                  <p key={paragraph.en} className="mt-4 leading-7 text-foreground/75">
                    {l.trans(paragraph)}
                  </p>
                ))}
                {feature.snippet ? (
                  <Code.Snippet
                    className="mt-5 w-full"
                    title={feature.snippet.title}
                    code={feature.snippet.code}
                    showLineNumbers={false}
                  />
                ) : null}
                {feature.links.length > 0 ? (
                  <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                    {feature.links.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                      >
                        {l.trans(link.label)} <BsArrowRight />
                      </Link>
                    ))}
                  </p>
                ) : null}
              </Scroll.Slide>
            ))}

            <Scroll.Slide
              id="v40-team"
              title={l.trans({ en: "For your team", ko: "개발팀이 느끼는 변화" })}
              className="mt-20"
            >
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Everyday work", ko: "매일의 작업" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "What your team will notice", ko: "개발팀이 느끼는 변화" })}
              </h2>
              <div className="mt-6 grid gap-3 md:grid-cols-2">
                {teamImprovements.map((item) => (
                  <Link
                    key={item.title.en}
                    href={item.href}
                    className={panelRecipe(
                      { tone: "jelly", radius: "3xl", padding: "none" },
                      "group squish hover:tint-primary p-5 transition-shadow",
                    )}
                  >
                    <p className="font-bold group-hover:text-primary">{l.trans(item.title)}</p>
                    <p className="mt-2 text-sm leading-6 text-foreground/65">{l.trans(item.desc)}</p>
                  </Link>
                ))}
              </div>
            </Scroll.Slide>

            <Scroll.Slide id="v40-performance" title={l.trans({ en: "Performance", ko: "성능" })} className="mt-20">
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Performance", ko: "성능" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">{l.trans({ en: "The numbers", ko: "숫자로 보기" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "4.0 is not a performance release either, but moving lint, formatting and the optional typecheck onto Bun shows in the numbers. The first three were measured on a large workspace of 18 projects and 8,890 files, or on this repository's docs app.",
                  ko: "4.0도 성능 릴리스는 아니지만, lint와 포맷, 선택형 타입 검사를 Bun으로 옮기면서 숫자가 달라졌습니다. 앞의 세 값은 프로젝트 18개, 파일 8,890개의 큰 워크스페이스나 이 저장소의 docs 앱에서 측정했습니다.",
                })}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-3">
                {performanceStats.map((stat) => (
                  <div key={stat.label.en} className="jelly-glass rounded-3xl p-5">
                    <p className="text-4xl font-black text-primary">{stat.value}</p>
                    <p className="mt-2 text-sm leading-6 font-semibold text-foreground/80">{l.trans(stat.label)}</p>
                    <p className="mt-1 font-mono text-xs text-foreground/45">{stat.detail}</p>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs leading-5 text-foreground/45">
                {l.trans({
                  en: "akan lint-all took 44.5 s under 3.5 and 11.6 s under 4.0. The first bun fmt touched 1,447 files, and under 1% of the tree changed layout. The typecheck is AKAN_TYPECHECKER=bun against the default. The tarball counts are @akanjs/devkit's.",
                  ko: "akan lint-all은 3.5에서 44.5초, 4.0에서 11.6초였습니다. 처음 bun fmt는 파일 1,447개를 건드렸고, 레이아웃이 바뀐 것은 트리의 1% 미만입니다. 타입 검사는 AKAN_TYPECHECKER=bun과 기본 검사를 비교한 값입니다. tarball의 파일 수는 @akanjs/devkit의 값입니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide id="v40-removed" title={l.trans({ en: "Removed", ko: "제거된 것" })} className="mt-16">
              <h2 className="text-2xl font-black md:text-3xl">
                {l.trans({ en: "What was removed", ko: "제거된 것" })}
              </h2>
              <ul className="mt-6 list-disc space-y-3 pl-5 leading-7 text-foreground/75">
                {removals.map((item) => (
                  <li key={item.en}>{l.trans(item)}</li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide id="v40-fixes" title={l.trans({ en: "Fixes", ko: "수정" })} className="mt-16">
              <h2 className="text-2xl font-black md:text-3xl">
                {l.trans({ en: "Fixed along the way", ko: "함께 고쳐진 것" })}
              </h2>
              <ul className="mt-6 list-disc space-y-3 pl-5 leading-7 text-foreground/75">
                {fixes.map((fix) => (
                  <li key={fix.en}>{l.trans(fix)}</li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide
              id="v40-upgrade"
              title={l.trans({ en: "Upgrading from 3.5", ko: "3.5에서 올라올 때" })}
              className="mt-16"
            >
              <h2 className="text-2xl font-black md:text-3xl">
                {l.trans({ en: "Upgrading from 3.5", ko: "3.5에서 올라올 때" })}
              </h2>
              <p className="mt-3 leading-7 text-foreground/65">
                {l.trans({
                  en: "4.0 needs Bun 1.5.0 or newer, on your machine, in CI and in a Docker image you set yourself. Update the workspace, run the repair once, format once, and refresh the agent guide. The guide has each step; the items below are what the commands do not do for you.",
                  ko: "4.0은 Bun 1.5.0 이상이 필요합니다. 내 컴퓨터, CI, 직접 정한 Docker 이미지 모두입니다. 워크스페이스를 업데이트하고, repair를 한 번, 포맷을 한 번 실행하고, 에이전트 가이드를 새로 받으세요. 각 단계는 가이드에 있고, 아래 항목은 명령이 대신해 주지 않는 것들입니다.",
                })}
              </p>
              <Code.Snippet className="mt-5 w-full" title="Terminal" code={upgradeSteps} showLineNumbers={false} />
              <ol className="mt-6 space-y-3">
                {upgradeChecks.map((check, idx) => (
                  <li key={check.title.en} className="jelly-glass flex gap-4 rounded-3xl p-4">
                    <span className="font-mono text-sm font-black text-primary">{idx + 1}</span>
                    <div className="min-w-0">
                      <p className="font-bold">{l.trans(check.title)}</p>
                      <p className="mt-1 text-sm leading-6 wrap-anywhere text-foreground/65">{l.trans(check.desc)}</p>
                      {check.href ? (
                        <Link
                          href={check.href}
                          className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                        >
                          {l.trans({ en: "Details", ko: "자세히" })} <BsArrowRight />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-6 leading-7 text-foreground/65">
                {l.trans({
                  en: "The changelog has every removed export, renamed static and changed type, including the notes for code built on @akanjs/devkit that most apps will not need.",
                  ko: "제거된 export, 이름이 바뀐 static, 바뀐 타입은 모두 변경 로그에 있습니다. 대부분의 앱에는 필요 없는 @akanjs/devkit 기반 코드 관련 안내도 거기에 있습니다.",
                })}
              </p>
              <Link
                href={changelogUrl}
                target="_blank"
                className="mt-4 inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "Read the full changelog", ko: "전체 변경 로그 보기" })} <BsArrowRight />
              </Link>
            </Scroll.Slide>
            <DocsToc />
          </Scroll>
        </article>
      </main>
    );
  });
