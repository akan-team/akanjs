import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

const ciWorkflow = `name: CI
on:
  pull_request:
  push:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-24.04
    env:
      AKAN_PUBLIC_REPO_NAME: myorg
      AKAN_PUBLIC_SERVE_DOMAIN: mydomain.com
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.5.0
      - run: bun install --frozen-lockfile
      - run: bunx akan verify myapp
      - run: bunx akan test myapp
      - run: bunx akan build myapp --env main`;

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Development: 테스트 | Akan.js" : "Development: Testing | Akan.js";
    const description =
      lang === "ko"
        ? "spec 파일이 픽스처를 만들고 test 파일이 검증하며, 둘 다 bun test로 실행합니다."
        : "Spec files build fixtures, test files assert, and both run under bun test.";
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

    const chip = "mt-2 block overflow-x-auto whitespace-nowrap rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs";

    const termRows = [
      {
        name: "signal test",
        desc: l.trans({
          en: "A test that calls your endpoints through the generated `fetch`, against a real test server.",
          ko: "자동 생성된 `fetch`로 endpoint를 호출해, 실제로 떠 있는 테스트 서버에서 확인하는 테스트입니다.",
        }),
      },
      {
        name: "fixture",
        desc: l.trans({
          en: "A reusable function that prepares what a test needs, such as a record or a signed-in user.",
          ko: "레코드나 로그인한 사용자처럼 테스트에 필요한 것을 준비해 주는 재사용 함수입니다.",
        }),
      },
      {
        name: "agent",
        desc: l.trans({
          en: "A test user bundled with a `fetch` that is already signed in as that user.",
          ko: "테스트용 사용자와, 그 사용자로 이미 로그인된 `fetch`를 한데 묶은 것입니다.",
        }),
      },
    ];

    const helperRows = [
      {
        name: "getOrSetupSignalTestFetch",
        desc: l.trans({
          en: "Returns the test server's signed-out `fetch`, starting the server on the first call.",
          ko: "테스트 서버의 로그인하지 않은 `fetch`를 돌려주며, 처음 부를 때 서버를 띄웁니다.",
        }),
      },
      {
        name: "sampleOf",
        desc: l.trans({
          en: "Fills every field of a constant class with a sample value, using the field's default when set.",
          ko: "constant 클래스의 모든 필드를 샘플 값으로 채우고, 기본값이 있는 필드는 그 기본값을 씁니다.",
        }),
        example: "sampleOf(cnst.ArticleInput)",
      },
      {
        name: "sample",
        desc: l.trans({
          en: "Makes one random value at a time, such as an email or a string of a given length.",
          ko: "이메일이나 정해진 길이의 문자열처럼 랜덤 값을 하나씩 만듭니다.",
        }),
        example: "sample.email() · sample.string({ length: 10 })",
      },
      {
        name: "getServedMcpCatalogue",
        desc: l.trans({
          en: "What the test server's `/mcp` lists a guest or the `as` account; `ui: true` lists what an MCP Apps host sees.",
          ko: "테스트 서버의 `/mcp`가 게스트나 `as` 계정에게 보여 주는 목록입니다. `ui: true`면 MCP Apps 호스트가 보는 목록입니다.",
        }),
        example: "(await getServedMcpCatalogue({ as: owner })).tools",
      },
      {
        name: "until",
        desc: l.trans({
          en: "Polls a read until it returns something other than `undefined`, `null` or `false`, and returns that value; it fails after `timeoutMs` (5,000 by default).",
          ko: "읽기 함수가 `undefined`, `null`, `false`가 아닌 값을 돌려줄 때까지 다시 부르고, 그 값을 돌려줍니다. `timeoutMs`(기본 5,000)가 지나면 실패합니다.",
        }),
        example: 'await until(async () => (await fetch.job(jobId)).status === "done", 30_000)',
      },
      {
        name: "joined",
        desc: l.trans({
          en: "Subscribes to a room and waits until the server accepts it, so the next publish is heard. Returns what leaves it.",
          ko: "room을 구독하고 서버가 받아들일 때까지 기다립니다. 그 뒤에 publish한 것은 모두 들립니다. room을 나가는 함수를 돌려줍니다.",
        }),
        example: "await joined((policy) => fetch.subscribeChat(roomId, onChat, policy))",
      },
      {
        name: "getLiveService",
        desc: l.trans({
          en: "The test server's instance of a service by its refName, the one endpoints and jobs reach; import its type with `import type`, so nothing loads before the server boots.",
          ko: "refName으로 테스트 서버의 서비스 인스턴스를 꺼냅니다. 엔드포인트와 작업이 닿는 바로 그 인스턴스입니다. 타입은 `import type`으로 가져와서 서버가 뜨기 전에 아무것도 불러오지 않게 합니다.",
        }),
        example: 'await getLiveService<TaskService>("task").countStale()',
      },
      {
        name: "runInternal",
        desc: l.trans({
          en: "Runs one cron, interval, timeout, init or destroy job of a module's internal now and resolves once it is done, whatever its `serverMode` or `operationMode`.",
          ko: "모듈 internal의 cron·interval·timeout·init·destroy 작업 하나를 지금 실행하고, 끝나면 돌아옵니다. `serverMode`나 `operationMode`와 상관없이 실행됩니다.",
        }),
        example: 'await runInternal("task", "expireStale")',
      },
      {
        name: "getScheduledJobs",
        desc: l.trans({
          en: "Each internal job as `{ refName, key, type, scheduled, skipReason? }`: whether this server schedules it, and why not.",
          ko: "internal 작업마다 `{ refName, key, type, scheduled, skipReason? }`: 이 서버가 등록하는지, 아니라면 왜인지.",
        }),
        example: 'getScheduledJobs().find(({ key }) => key === "expireStale")?.scheduled',
      },
      {
        name: "stubOutbound",
        href: "#outside-services",
        desc: l.trans({
          en: "Answers the server's `fetch` to an outside host with your reply instead of a refusal. Returns its remover.",
          ko: "서버가 외부 호스트로 보내는 `fetch`에 거절 대신 직접 만든 응답을 줍니다. stub을 지우는 함수를 돌려줍니다.",
        }),
        example: 'stubOutbound("api.example.com", () => Response.json({ ok: true }))',
      },
      {
        name: "outboundCalls",
        href: "#outside-services",
        desc: l.trans({
          en: "Every connection to an outside host the server tried in this file, refused or stubbed: `{ host, url, via, stubbed }`.",
          ko: "이 파일에서 서버가 외부 호스트로 열려던 연결을 거절된 것과 stub된 것 모두 돌려줍니다: `{ host, url, via, stubbed }`.",
        }),
      },
      {
        name: "configureSignalTest",
        href: "#test-file",
        desc: l.trans({
          en: "Changes the test server's settings, covered in the Test File section below.",
          ko: "테스트 서버 설정을 바꾸며, 아래 test 파일 섹션에서 다룹니다.",
        }),
      },
      {
        name: "configureTestEnv",
        desc: l.trans({
          en: "A test with no test server that reads `getEnv()` gets the target's `testing` env, put back after the file.",
          ko: "테스트 서버 없이 `getEnv()`를 읽는 테스트에 대상의 `testing` env를 주고, 파일이 끝나면 되돌립니다.",
        }),
        example: "configureTestEnv()",
      },
    ];

    const serverOptionRows = [
      {
        key: "storage",
        type: '"memory" | "tempFile"',
        default: '"memory"',
        desc: l.trans({
          en: "`tempFile` keeps SQLite in a temporary file instead of memory, deleted after the run.",
          ko: "`tempFile`은 SQLite를 메모리 대신 임시 파일에 두고, 실행이 끝나면 지웁니다.",
        }),
      },
      {
        key: "port",
        type: "number",
        default: "24080 + worker id",
        desc: l.trans({
          en: "The port the test server listens on; 1,000 higher when another process holds it.",
          ko: "테스트 서버가 여는 포트입니다. 다른 프로세스가 쓰고 있으면 1,000씩 올립니다.",
        }),
      },
      {
        key: "enableModules",
        type: "string[]",
        default: "[]",
        desc: l.trans({
          en: 'Modules to mount whatever their `serve()` says with `enabled` or `operationMode`, with the gated modules they depend on. `"@edge"` names every module that lists that mode.',
          ko: '`serve()`의 `enabled`나 `operationMode`와 상관없이 마운트할 모듈입니다. 그 모듈이 의존하는 꺼진 모듈도 함께 마운트합니다. `"@edge"`는 그 모드를 적은 모듈 전부를 가리킵니다.',
        }),
      },
      {
        key: "holdJobs",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Keeps cron, interval and timeout jobs from running by themselves; `runInternal` runs one.",
          ko: "cron·interval·timeout 작업이 저절로 실행되지 않습니다. `runInternal`로 하나씩 실행합니다.",
        }),
      },
      {
        key: "env",
        type: "Record<string, unknown>",
        default: "{}",
        desc: l.trans({
          en: "Server options laid over `env.server.testing.ts`, kept as written: what this file needs and that env does not name.",
          ko: "`env.server.testing.ts` 위에 덧씌우는 서버 옵션으로, 적힌 그대로 쓰입니다. 이 파일에 필요하지만 그 env에 없는 값을 적습니다.",
        }),
      },
    ];

    const sandboxNotes = [
      {
        lead: l.trans({ en: "A stub answers `fetch` only.", ko: "stub은 `fetch`에만 답합니다." }),
        body: l.trans({
          en: "A client on `node:http` or a raw socket is refused whatever you stub, so replace that adaptor, or run the file with `--live`.",
          ko: "`node:http`나 소켓을 쓰는 클라이언트는 stub과 상관없이 거절되므로, 그 adaptor를 바꾸거나 `--live`로 실행합니다.",
        }),
      },
      {
        lead: l.trans({ en: "`--live` turns the sandbox off.", ko: "`--live`는 sandbox를 끕니다." }),
        body: l.trans({
          en: "`akan test <target> --live` boots on the real testing env and lets every connection out, as before 4.0. Keep it for a check you run by hand against a real provider.",
          ko: "`akan test <target> --live`는 실제 testing env로 부팅하고 모든 연결을 내보냅니다. 4.0 이전과 같습니다. 실제 provider에 대고 손으로 돌리는 점검에만 씁니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`AKAN_TEST_INTERLEAVE=1` finds what two callers break.",
          ko: "`AKAN_TEST_INTERLEAVE=1`은 동시에 온 두 호출이 깨뜨리는 곳을 찾습니다.",
        }),
        body: l.trans({
          en: "Set it before `akan test`, and every database, cache and queue statement lets the other callers go first, as one that crosses a network does. A read and a write that belong together then fail here, not in production. A test that reads work still running in the background fails too: wait for it with `until`.",
          ko: "`akan test` 앞에 붙이면 database, cache, queue 문장마다 다른 호출이 먼저 지나갑니다. 네트워크를 건너는 문장과 같습니다. 함께 묶여야 할 읽기와 쓰기가 운영이 아니라 여기서 실패합니다. 아직 뒤에서 도는 일을 읽는 테스트도 실패하므로 `until`로 기다립니다.",
        }),
      },
      {
        lead: l.trans({ en: "Localhost stays open.", ko: "localhost는 열려 있습니다." }),
        body: l.trans({
          en: "So do this machine's own interface addresses and the hosts of `AKAN_TEST_REDIS_URL` and `AKAN_TEST_POSTGRES_URL`. A private key is swapped for a fresh key of its kind, so a client that parses it at boot still starts.",
          ko: "이 컴퓨터 네트워크 인터페이스의 주소와 `AKAN_TEST_REDIS_URL`, `AKAN_TEST_POSTGRES_URL`의 호스트도 그렇습니다. private key는 같은 종류의 새 키로 바뀌므로, 부팅 때 키를 읽는 클라이언트도 그대로 뜹니다.",
        }),
      },
      {
        lead: l.trans({ en: "A test gives its own fixtures.", ko: "fixture는 테스트가 직접 줍니다." }),
        body: l.trans({
          en: "A password the test also types, kept in `env.server.testing.ts`, is swapped like any other, so signing in with it fails. Give it with `configureSignalTest({ env })`, as the shared library's root admin spec does.",
          ko: "테스트가 직접 입력하는 비밀번호를 `env.server.testing.ts`에 두면 다른 값처럼 대역 값으로 바뀌어 로그인이 실패합니다. shared 라이브러리의 root admin spec처럼 `configureSignalTest({ env })`로 줍니다.",
        }),
      },
    ];
    const screenKindRows = [
      {
        name: <span className="font-sans">{l.trans({ en: "Component", ko: "컴포넌트" })}</span>,
        desc: l.trans({
          en: "A `*.ui.test.tsx` beside it, with `mount` from `akanjs/test/ui`.",
          ko: "옆에 둔 `*.ui.test.tsx`에서 `akanjs/test/ui`의 `mount`로 그립니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Store action", ko: "스토어 액션" })}</span>,
        desc: l.trans({
          en: "The same file and `mount(null, { answers })`, then `await st.do.startTask(id)` and `st.get()`.",
          ko: "같은 파일에서 `mount(null, { answers })` 뒤에 `await st.do.startTask(id)`와 `st.get()`을 씁니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Page", ko: "페이지" })}</span>,
        desc: l.trans({
          en: "`akan preview <app> <path>`: a page needs its server, and only a browser knows its layout.",
          ko: "`akan preview <app> <path>`로 봅니다. 페이지에는 서버가 있어야 하고, 배치는 브라우저만 압니다.",
        }),
      },
    ];

    const mountOptionRows = [
      {
        key: "answers",
        type: "{ [endpoint]: value | (...args) => value }",
        desc: l.trans({
          en: "What each endpoint answers; a function may throw an `Err`. A call you did not name fails the test by name.",
          ko: "endpoint마다 줄 답입니다. 함수는 `Err`를 던져도 됩니다. 적지 않은 endpoint를 부르면 그 이름과 함께 실패합니다.",
        }),
      },
      {
        key: "state",
        type: "object",
        desc: l.trans({
          en: "Store state to start from, over the store's own start.",
          ko: "스토어의 시작 값 위에 덮어쓸 상태입니다.",
        }),
      },
      {
        key: "lang",
        type: "string",
        desc: l.trans({
          en: "Default: the app's `i18n.defaultLocale`.",
          ko: "기본값은 앱의 `i18n.defaultLocale`입니다.",
        }),
      },
      {
        key: "path",
        type: "string",
        default: "/",
        desc: l.trans({
          en: "The address, without its locale, such as `/task?status=todo`.",
          ko: "locale을 뺀 주소입니다. 예: `/task?status=todo`.",
        }),
      },
    ];

    const screenRows = [
      {
        name: "byRole, allByRole, byText",
        desc: l.trans({
          en: "Find as a person does, by role and name. A miss lists what is on the screen.",
          ko: "사람처럼 역할과 이름으로 찾습니다. 없으면 화면에 있는 것을 알려 줍니다.",
        }),
      },
      {
        name: "press, type, key",
        desc: l.trans({
          en: "Act, and wait until React and the answers have come to rest.",
          ko: "조작한 뒤 React와 답이 모두 끝날 때까지 기다립니다.",
        }),
      },
      {
        name: "messages(), calls(name)",
        desc: l.trans({
          en: "The toasts shown now, and the arguments of each call an endpoint got.",
          ko: "지금 떠 있는 toast와, endpoint가 받은 호출마다의 인자입니다.",
        }),
      },
      {
        name: "waitFor(read), settle()",
        desc: l.trans({
          en: "Wait for something on a timer, and draw what a fake clock or a held answer has changed.",
          ko: "타이머로 바뀌는 것을 기다리고, 가짜 시계나 붙잡아 둔 답이 바꾼 것을 그립니다.",
        }),
      },
      {
        name: "rerender(node), unmount()",
        desc: l.trans({
          en: "Draw again with other props, or take it away early. After each test that happens by itself.",
          ko: "다른 props로 다시 그리거나 일찍 걷어 냅니다. 테스트가 끝나면 저절로 걷힙니다.",
        }),
      },
    ];

    const targetRows = [
      {
        name: <span className="font-sans">{l.trans({ en: "Happy path", ko: "정상 흐름" })}</span>,
        desc: l.trans({ en: "Create, update, publish, archive.", ko: "생성, 수정, 발행, 보관." }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Permission", ko: "권한" })}</span>,
        desc: l.trans({
          en: "A guest cannot publish, the owner can edit, an admin can remove.",
          ko: "게스트는 발행할 수 없고, 작성자는 수정할 수 있으며, 관리자는 삭제할 수 있습니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Validation", ko: "입력 검증" })}</span>,
        desc: l.trans({
          en: "Missing title, invalid date, duplicated `accountId`.",
          ko: "title 누락, 잘못된 날짜, 중복된 `accountId`.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "State transition", ko: "상태 전이" })}</span>,
        desc: l.trans({
          en: "`draft` to `published`, `pending` to `approved`.",
          ko: "`draft`에서 `published`로, `pending`에서 `approved`로.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "External dependency", ko: "외부 연동" })}</span>,
        desc: l.trans({
          en: "File upload, payment callback, message publish.",
          ko: "파일 업로드, 결제 콜백, 메시지 발행.",
        }),
      },
    ];

    const commandOptionRows = [
      {
        key: "<target>",
        type: "app | lib | pkg",
        desc: l.trans({
          en: "The app, library or package to test, such as `myapp` or `shared`.",
          ko: "테스트할 app, lib, 패키지의 이름입니다. 예: `myapp`, `shared`.",
        }),
      },
      {
        key: "[files]",
        type: "string",
        desc: l.trans({
          en: "Comma-separated files or folders inside the target, from the target or the workspace root. Default: every test.",
          ko: "대상 안의 파일이나 폴더를 쉼표로 구분해 적습니다. 경로는 대상 기준이나 워크스페이스 루트 기준입니다. 기본값은 모든 테스트입니다.",
        }),
      },
      {
        key: "--write",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` skips writing generated code before an app's tests run.",
          ko: "`false`면 app 테스트를 돌리기 전에 생성 코드를 쓰지 않습니다.",
        }),
      },
      {
        key: "--live",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Signal tests boot on the real `env.server.testing.ts` and may reach outside hosts: no sandbox.",
          ko: "signal 테스트가 실제 `env.server.testing.ts`로 부팅하고 외부 호스트에 연결할 수 있습니다. sandbox를 끕니다.",
        }),
      },
    ];

    const commandColumns = [
      { key: "signal", label: l.trans({ en: "Signal tests", ko: "signal 테스트" }), caption: "apps · libs" },
      { key: "pkg", label: l.trans({ en: "Package tests", ko: "패키지 테스트" }), caption: "pkgs" },
    ];

    const commandGroups = [
      {
        label: l.trans({ en: "Use", ko: "쓰는 명령" }),
        rows: [
          {
            name: "akan test <target>",
            desc: l.trans({
              en: "Run from the workspace root. It passes `--isolate` for you.",
              ko: "워크스페이스 루트에서 실행합니다. `--isolate`를 대신 붙여 줍니다.",
            }),
            marks: { signal: true, pkg: true },
          },
          {
            name: "bun test --isolate",
            desc: l.trans({
              en: "Fine inside a package directory, but a signal test cannot find its app this way.",
              ko: "패키지 디렉터리 안에서는 괜찮지만, 이렇게 돌리면 signal 테스트가 자기 app을 찾지 못합니다.",
            }),
            marks: { signal: false, pkg: true },
          },
        ],
      },
      {
        label: l.trans({ en: "Never", ko: "쓰지 않는 명령" }),
        rows: [
          {
            name: "bun test",
            desc: l.trans({
              en: "Without `--isolate`, test files share one global object and break each other.",
              ko: "`--isolate`가 없으면 테스트 파일들이 전역 객체 하나를 같이 써서 서로를 망가뜨립니다.",
            }),
            marks: { signal: false, pkg: false },
          },
        ],
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Testing", ko: "테스트" })}>
          <Docs.Title>{l.trans({ en: "Testing", ko: "테스트" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    In an Akan app, start testing from signals. A signal test checks the real business flow through the
                    generated <code>fetch</code> before you spend time on UI details.
                  </span>
                ),
                ko: (
                  <span>
                    Akan 앱의 테스트는 signal부터 시작합니다. signal 테스트는 UI를 다듬기 전에, 자동 생성된{" "}
                    <code>fetch</code>로 실제 비즈니스 흐름을 확인합니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Always two files", ko: "파일은 항상 두 개" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A signal suite is always two files, and the split is not a matter of taste:",
                ko: "signal 테스트는 항상 두 파일로 나눕니다. 이 구분은 취향 문제가 아닙니다:",
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              <div className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                <div className="font-semibold text-primary">{l.trans({ en: "Fixtures", ko: "fixture" })}</div>
                <code className={chip}>{"<model>.signal.spec.ts"}</code>
                <div className="mt-2 text-sm text-foreground/70">
                  {l.trans({
                    en: (
                      <span>
                        Reusable fixtures built on <code>sampleOf(cnst.XInput)</code>, each with a declared return type
                        and no assertions. Other modules import from it.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>sampleOf(cnst.XInput)</code> 위에 만든 재사용 fixture입니다. fixture마다 반환 타입을
                        밝히고 assertion은 넣지 않으며, 다른 모듈이 이 파일에서 import해 씁니다.
                      </span>
                    ),
                  })}
                </div>
              </div>
              <div className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                <div className="font-semibold text-primary">{l.trans({ en: "Assertions", ko: "검증" })}</div>
                <code className={chip}>{"<model>.signal.test.ts"}</code>
                <div className="mt-2 text-sm text-foreground/70">
                  {l.trans({
                    en: (
                      <span>
                        <code>{'describe("<Model> Signal")'}</code>, <code>let</code> fixtures at describe scope, one{" "}
                        <code>beforeAll</code>, and <code>it</code> blocks in story order.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>{'describe("<Model> Signal")'}</code>, describe 스코프의 <code>let</code> fixture,{" "}
                        <code>beforeAll</code> 하나, 이야기 순서대로 놓인 <code>it</code> 블록으로 이뤄집니다.
                      </span>
                    ),
                  })}
                </div>
              </div>
            </div>
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Both files sit beside the module they cover.</strong> For example,{" "}
                      <code>lib/article/</code> holds <code>article.signal.spec.ts</code> and{" "}
                      <code>article.signal.test.ts</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>두 파일 모두 대상 모듈 옆에 둡니다.</strong> 예를 들어 <code>lib/article/</code>에{" "}
                      <code>article.signal.spec.ts</code>와 <code>article.signal.test.ts</code>가 함께 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One fetch reaches the whole flow.</strong> Signup, permission, validation and state
                      transitions are all checked through it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>fetch 하나로 흐름 전체를 확인합니다.</strong> 회원가입, 권한, 입력 검증, 상태 전이까지
                      모두 같은 fetch로 다룹니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Steps", ko: "순서" })}</Docs.SubSubTitle>
            <ol className="my-4 list-decimal space-y-2 pl-5">
              <li>
                <Link href="#helper" className="text-primary">
                  {l.trans({ en: "Build fixtures in the spec file.", ko: "spec 파일에 fixture를 만듭니다." })}
                </Link>
              </li>
              <li>
                <Link href="#test-file" className="text-primary">
                  {l.trans({ en: "Write the assertions in the test file.", ko: "test 파일에 검증을 씁니다." })}
                </Link>
              </li>
              <li>
                <Link href="#command" className="text-primary">
                  {l.trans({
                    en: (
                      <span>
                        Run them with <code>akan test</code>.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>akan test</code>로 실행합니다.
                      </span>
                    ),
                  })}
                </Link>
              </li>
            </ol>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="helper"
          title={l.trans({ en: "Spec File: Building Fixtures", ko: "spec 파일: fixture 만들기" })}
        >
          <Docs.Title>{l.trans({ en: "Spec File: Building Fixtures", ko: "spec 파일: fixture 만들기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A spec file builds agents and sample data. The <code>fetch</code> it hands back is flat, so a call
                    reads <code>agent.fetch.createArticle(...)</code>, never a namespace per model.
                  </span>
                ),
                ko: (
                  <span>
                    spec 파일은 agent와 샘플 데이터를 만듭니다. 돌려주는 <code>fetch</code>에는 모든 endpoint가 바로
                    붙어 있어서, 모델별 namespace 없이 <code>agent.fetch.createArticle(...)</code>처럼 부릅니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "akanjs/test helper", ko: "akanjs/test 도우미" })}
              items={helperRows}
            />

            <Docs.SubSubTitle>
              {l.trans({ en: "1. Agent types live in one place", ko: "1. agent 타입은 한 곳에서" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Agent types are re-exported and re-typed only in <code>lib/user/user.signal.spec.ts</code>. It binds
                    the shared agents to your app's <code>fetch</code>:
                  </span>
                ),
                ko: (
                  <span>
                    agent 타입은 <code>lib/user/user.signal.spec.ts</code> 한 곳에서만 다시 export하고 타입을 맞춥니다.
                    이 파일이 공용 agent를 내 app의 <code>fetch</code>에 묶습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/user/user.signal.spec.ts"
              code={`import * as sharedUserSpec from "@libs/shared/lib/user/user.signal.spec";

import type { fetch as appFetch } from "../useServer";

type AppFetch = typeof appFetch;

export type UserAgent = sharedUserSpec.UserAgent<AppFetch>;
export type AdminAgent = sharedUserSpec.AdminAgent<AppFetch>;

export const getUserAgentWithPhone = async (): Promise<UserAgent> =>
  await sharedUserSpec.getUserAgentWithPhone<AppFetch>();

export const getUserAgentWithPassword = async (): Promise<UserAgent> =>
  await sharedUserSpec.getUserAgentWithPassword<AppFetch>();`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Import agent types from here only.</strong> Other specs and tests import{" "}
                      <code>UserAgent</code> and <code>AdminAgent</code> from <code>../user/user.signal.spec</code>, not
                      from the lib that owns them.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>agent 타입은 여기서만 import합니다.</strong> 다른 spec과 test는 <code>UserAgent</code>와{" "}
                      <code>AdminAgent</code>를 소유한 lib이 아니라 <code>../user/user.signal.spec</code>에서
                      가져옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>An agent is a signed-up user with a signed-in fetch.</strong>{" "}
                      <code>getUserAgentWithPhone</code> returns{" "}
                      <code>{"{ user, fetch, accessToken, userInput }"}</code>, and{" "}
                      <code>getUserAgentWithPassword</code> does the same with an email and password.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>agent는 가입을 마친 사용자와 로그인된 fetch입니다.</strong>{" "}
                      <code>getUserAgentWithPhone</code>은 <code>{"{ user, fetch, accessToken, userInput }"}</code>를
                      돌려주고, <code>getUserAgentWithPassword</code>는 이메일과 비밀번호로 같은 일을 합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Two users in one file? Call <code>getUserAgentWithPassword()</code> twice.
                      </strong>{" "}
                      Each call signs up a new random email, while a second <code>getUserAgentWithPhone()</code> reuses
                      the same phone number and fails.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        한 파일에 사용자가 둘 필요하면 <code>getUserAgentWithPassword()</code>를 두 번 부릅니다.
                      </strong>{" "}
                      부를 때마다 새 랜덤 이메일로 가입하지만, <code>getUserAgentWithPhone()</code>을 두 번 부르면 같은
                      전화번호로 다시 가입하려다 실패합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "2. The model's fixtures", ko: "2. 모델의 fixture" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A model's spec builds on those agents. Every fixture declares its return type:",
                ko: "모델의 spec은 그 agent 위에 fixture를 쌓습니다. fixture마다 반환 타입을 밝힙니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/article/article.signal.spec.ts"
              code={`import { getOrSetupSignalTestFetch, sampleOf } from "akanjs/test";

import * as cnst from "../cnst";
import type { fetch as appFetch } from "../useServer";
import { getUserAgentWithPhone, type UserAgent } from "../user/user.signal.spec";

type AppFetch = typeof appFetch;

export const getWriterAgent = async (): Promise<UserAgent> =>
  await getUserAgentWithPhone();

export const getGuestFetch = async (): Promise<AppFetch> =>
  await getOrSetupSignalTestFetch<AppFetch>();

export const createDraftArticle = async (agent: UserAgent): Promise<cnst.Article> => {
  const articleInput = sampleOf(cnst.ArticleInput);
  return await agent.fetch.createArticle({ ...articleInput, status: "draft" });
};`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Override only what the test is about.</strong> Spread <code>sampleOf(...)</code> and
                      change one field, like <code>{'status: "draft"'}</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>테스트에서 중요한 필드만 덮어씁니다.</strong> <code>sampleOf(...)</code>를 펼친 뒤{" "}
                      <code>{'status: "draft"'}</code>처럼 필드 하나만 바꿉니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The guest fetch is signed out.</strong> <code>getOrSetupSignalTestFetch()</code> returns
                      the plain <code>fetch</code>, which is how a test plays a visitor.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>guest fetch는 로그인하지 않은 상태입니다.</strong>{" "}
                      <code>getOrSetupSignalTestFetch()</code>가 돌려주는 기본 <code>fetch</code>로 방문자를 흉내
                      냅니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="test-file"
          title={l.trans({ en: "Test File: Writing Assertions", ko: "test 파일: 검증 쓰기" })}
        >
          <Docs.Title>{l.trans({ en: "Test File: Writing Assertions", ko: "test 파일: 검증 쓰기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The test file carries every assertion. Fixtures are <code>let</code> bindings at describe scope, so
                    each <code>it</code> picks up where the previous one left off:
                  </span>
                ),
                ko: (
                  <span>
                    assertion은 모두 test 파일에 둡니다. fixture는 describe 스코프의 <code>let</code> 변수라서, 각{" "}
                    <code>it</code>이 앞의 <code>it</code>이 남긴 상태에서 이어갑니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/article/article.signal.test.ts"
              code={`import { beforeAll, describe, expect, it } from "bun:test";

import type * as cnst from "../cnst";
import type { UserAgent } from "../user/user.signal.spec";
import * as articleSpec from "./article.signal.spec";

describe("Article Signal", () => {
  let writerAgent: UserAgent;
  let article: cnst.Article;

  beforeAll(async () => {
    writerAgent = await articleSpec.getWriterAgent();
  });

  it("creates a draft", async () => {
    article = await articleSpec.createDraftArticle(writerAgent);
    expect(article.status).toBe("draft");
  });

  it("publishes the draft", async () => {
    article = await writerAgent.fetch.publishArticle(article.id);
    expect(article.status).toBe("published");
  });

  it("refuses to publish for anyone but the owner", async () => {
    const guestFetch = await articleSpec.getGuestFetch();
    await expect(guestFetch.publishArticle(article.id)).rejects.toThrow();
  });
});`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        One <code>beforeAll</code> prepares the cast.
                      </strong>{" "}
                      Agents are created once and shared by every <code>it</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>beforeAll</code> 하나에서 등장인물을 준비합니다.
                      </strong>{" "}
                      agent는 한 번 만들어 모든 <code>it</code>이 함께 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>it</code> blocks run in story order.
                      </strong>{" "}
                      Create, then publish, then try what must be refused.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>it</code> 블록은 이야기 순서대로 놓습니다.
                      </strong>{" "}
                      만들고, 발행하고, 거절돼야 하는 호출을 시도하는 순서입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        A refusal is <code>await expect(p).rejects.toThrow()</code>.
                      </strong>{" "}
                      When a guard refuses the call, the <code>fetch</code> promise rejects.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        거절은 <code>await expect(p).rejects.toThrow()</code>로 확인합니다.
                      </strong>{" "}
                      guard가 호출을 막으면 <code>fetch</code> promise가 reject됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Each test file starts on an empty database.</strong> Files get their own test server, so
                      they never see each other's data.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>test 파일마다 빈 데이터베이스에서 시작합니다.</strong> 파일마다 테스트 서버가 따로 뜨므로
                      서로의 데이터를 보지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>
              {l.trans({ en: "Changing the test server", ko: "테스트 서버 설정 바꾸기" })}
            </Docs.SubSubTitle>
            <div>
              <div>
                {l.trans({
                  en: "The test server uses an in-memory SQLite database by default. It keeps requests apart as a file does: a read beside an open transaction sees the last commit.",
                  ko: "테스트 서버는 기본으로 메모리 안의 SQLite 데이터베이스를 씁니다. 요청 사이의 격리는 파일일 때와 같아서, 열려 있는 transaction 옆의 읽기는 마지막 commit을 봅니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: (
                    <>
                      For that, each transaction first copies the database, about 0.02 ms at test size and 2.5 ms at 50
                      MB, so a test that loads tens of megabytes should use <code>tempFile</code>. To change a setting,
                      call <code>configureSignalTest</code> at the top of the test file:
                    </>
                  ),
                  ko: (
                    <>
                      이를 위해 transaction마다 데이터베이스를 먼저 복사합니다. 테스트 크기에서는 약 0.02 ms, 50
                      MB에서는 2.5 ms가 들므로, 수십 MB를 채우는 테스트는 <code>tempFile</code>을 쓰세요. 설정을
                      바꾸려면 test 파일 맨 위에서 <code>configureSignalTest</code>를 부릅니다:
                    </>
                  ),
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/article/article.signal.test.ts"
              code={`import { configureSignalTest } from "akanjs/test";

configureSignalTest({ storage: "tempFile" });`}
            />
            <Docs.OptionTable items={serverOptionRows} />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Call it before any fixture runs.</strong> Once the test server has started,{" "}
                      <code>configureSignalTest</code> throws.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>fixture가 실행되기 전에 부릅니다.</strong> 테스트 서버가 이미 떴다면{" "}
                      <code>configureSignalTest</code>는 에러를 던집니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="outside-services" title={l.trans({ en: "Outside Services", ko: "외부 서비스" })}>
          <Docs.Title>{l.trans({ en: "Outside Services", ko: "외부 서비스" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A signal test runs in a sandbox. Every secret-named value in `env.server.testing.ts` and the process env becomes a stand-in made for the run, and the server reaches no host but its own: a `fetch`, `node:http`, `node:https` or socket call to an outside host fails where it was made. Stub the host a provider calls.",
                  ko: "signal 테스트는 sandbox에서 돕니다. `env.server.testing.ts`와 프로세스 env의 비밀 이름 값은 실행마다 만든 대역 값으로 바뀌고, 서버는 자기 자신 말고는 어떤 호스트에도 연결하지 못합니다. 외부 호스트로 가는 `fetch`, `node:http`, `node:https`, 소켓 호출은 호출한 자리에서 실패합니다. provider가 부르는 호스트는 stub합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/order/order.signal.test.ts"
            code={`import { outboundCalls, stubOutbound } from "akanjs/test";

stubOutbound("api.payments.example", async (request) => Response.json({ id: "pay_1", ok: true }));

it("refunds through the provider", async () => {
  await admin.fetch.refundOrder(order.id);
  expect(outboundCalls().filter(({ host }) => host === "api.payments.example")).toHaveLength(1);
});`}
          />
          <Docs.Description>
            <ul className="my-4 list-disc space-y-2 pl-5">
              {sandboxNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>{note.lead}</strong> <Docs.CodeText>{note.body}</Docs.CodeText>
                </li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="components" title={l.trans({ en: "Components And Stores", ko: "컴포넌트와 스토어" })}>
          <Docs.Title>{l.trans({ en: "Components And Stores", ko: "컴포넌트와 스토어" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Name a test `*.ui.test.tsx` to draw a component with your app's store and texts, and answer its endpoints yourself. No server starts and nothing reaches a network.",
                  ko: "테스트 이름을 `*.ui.test.tsx`로 지으면 앱의 스토어와 문구 그대로 컴포넌트를 그리고, endpoint의 답은 테스트가 직접 줍니다. 서버는 뜨지 않고, 네트워크로 나가는 호출도 없습니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.IntroTable type={l.trans({ en: "What", ko: "대상" })} items={screenKindRows} />
            <div>
              {l.trans({
                en: "The page is drawn on happy-dom. Install it once, in the workspace root:",
                ko: "화면은 happy-dom 위에 그립니다. 워크스페이스 루트에서 한 번 설치합니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code="bun add -d @happy-dom/global-registrator"
            />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/task/Task.Util.ui.test.tsx"
            code={`import { expect, test } from "bun:test";
import { mount } from "akanjs/test/ui";
import { Err } from "../dict";
import * as Task from "./Task.Util";

test("a task that cannot start says why", async () => {
  const screen = await mount(<Task.Start taskId="t1" />, {
    answers: {
      startTask: () => {
        throw new Err("task.error.cannotStartFromNonTodo");
      },
    },
  });
  await screen.press(screen.byRole("button", "Start"));

  expect(screen.messages()).toEqual(["Task can only start from todo status"]);
  expect(screen.calls("startTask")).toEqual([["t1"]]);
});`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "What mount takes", ko: "mount가 받는 값" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={mountOptionRows} />
            <Docs.SubSubTitle>{l.trans({ en: "What the screen does", ko: "screen이 하는 일" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Method", ko: "메서드" })} items={screenRows} />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Each test starts with a clean page, store, session and storage; a value a module keeps in its own variable stays. An answer built with `sampleOf(cnst.Task)` is sent as the server would send it. Layout, colours, animation and scrolling are not computed here.",
                  ko: "테스트마다 화면, 스토어, 세션, 저장소가 비워진 채로 시작합니다. 모듈이 자기 변수에 담아 둔 값은 남습니다. `sampleOf(cnst.Task)`로 만든 답은 서버가 보내는 모양 그대로 전달됩니다. 배치, 색, 애니메이션, 스크롤은 계산하지 않습니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="targets" title={l.trans({ en: "What To Test", ko: "무엇을 테스트할까" })}>
          <Docs.Title>{l.trans({ en: "What To Test", ko: "무엇을 테스트할까" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A signal test file usually covers these five kinds of behaviour:",
                ko: "signal 테스트 파일은 보통 다음 다섯 가지 동작을 확인합니다:",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Kind", ko: "분류" })}
              descLabel={l.trans({ en: "Examples", ko: "예시" })}
              items={targetRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="command" title={l.trans({ en: "Command", ko: "실행 명령" })}>
          <Docs.Title>{l.trans({ en: "Command", ko: "실행 명령" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Run tests from the workspace root with <code>akan test</code>. It prepares the target, then runs{" "}
                    <code>bun test --isolate</code> inside it:
                  </span>
                ),
                ko: (
                  <span>
                    테스트는 워크스페이스 루트에서 <code>akan test</code>로 실행합니다. 대상을 준비한 뒤 그 안에서{" "}
                    <code>bun test --isolate</code>를 실행합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan test myapp
akan test myapp lib/user/user.signal.test.ts
akan test myapp --write false
akan test shared`}
            />
            <Docs.OptionTable items={commandOptionRows} />

            <Docs.SubSubTitle>
              {l.trans({ en: "Running in another database mode", ko: "다른 데이터베이스 모드로 돌리기" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A signal suite runs in <code>single</code> mode. To run it in <code>multiple</code> or{" "}
                    <code>cluster</code>, name the mode and the services it needs:
                  </span>
                ),
                ko: (
                  <span>
                    signal 테스트는 <code>single</code> 모드로 돕니다. <code>multiple</code>이나 <code>cluster</code>로
                    돌리려면 모드와 그 모드가 쓰는 서비스를 알려 줍니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan dbup --mode cluster
AKAN_TEST_DATABASE_MODE=cluster \\
  AKAN_TEST_REDIS_URL=redis://localhost:6379 \\
  AKAN_TEST_POSTGRES_URL=postgres://akan:akan@localhost:5432/akan \\
  akan test myapp`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>multiple</code> needs <code>AKAN_TEST_REDIS_URL</code>, <code>cluster</code> also{" "}
                        <code>AKAN_TEST_POSTGRES_URL</code>.
                      </strong>{" "}
                      Each test file starts on an emptied Redis database and a Postgres schema of its own, dropped
                      afterwards.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>multiple</code>에는 <code>AKAN_TEST_REDIS_URL</code>이, <code>cluster</code>에는{" "}
                        <code>AKAN_TEST_POSTGRES_URL</code>까지 필요합니다.
                      </strong>{" "}
                      test 파일마다 비운 Redis 데이터베이스와 자기만의 Postgres 스키마에서 시작하고, 스키마는 끝나면
                      지웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The Postgres user must be able to create schemas and roles.</strong> The one{" "}
                      <code>akan dbup --mode cluster</code> starts can.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Postgres 사용자는 스키마와 role을 만들 수 있어야 합니다.</strong>{" "}
                      <code>akan dbup --mode cluster</code>가 띄우는 Postgres의 사용자는 그럴 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Only <code>AKAN_TEST_DATABASE_MODE</code> picks the mode.
                      </strong>{" "}
                      An <code>AKAN_DATABASE_MODE</code> left in your shell does not reach the suite.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        모드는 <code>AKAN_TEST_DATABASE_MODE</code>로만 정합니다.
                      </strong>{" "}
                      셸에 남아 있는 <code>AKAN_DATABASE_MODE</code>는 테스트에 닿지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Which command to use", ko: "어떤 명령을 쓸까" })}</Docs.SubSubTitle>
            <Docs.Matrix
              type={l.trans({ en: "Command", ko: "명령" })}
              columns={commandColumns}
              groups={commandGroups}
              markLabel={l.trans({ en: "Works", ko: "동작함" })}
              emptyLabel={l.trans({ en: "Does not work", ko: "동작하지 않음" })}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>Signal test target is not configured.</code>
                      </strong>{" "}
                      means a signal test ran without <code>akan test</code>. Run it again through{" "}
                      <code>akan test &lt;app-or-lib&gt;</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>Signal test target is not configured.</code>
                      </strong>
                      는 signal 테스트를 <code>akan test</code> 없이 돌렸다는 뜻입니다.{" "}
                      <code>akan test &lt;app-or-lib&gt;</code>로 다시 실행하세요.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Never run plain <code>bun test</code>.
                    </strong>{" "}
                    Without <code>--isolate</code>, every test file shares one global object and dozens of tests fail
                    from cross-file state pollution. <code>bunfig.toml</code>'s <code>[test] isolate</code> is not
                    honored, and running it from the workspace root also breaks subprocess stdio pipes.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>bun test</code>를 그냥 실행하지 마세요.
                    </strong>{" "}
                    <code>--isolate</code>가 없으면 모든 test 파일이 전역 객체 하나를 같이 써서, 파일 간 상태 오염으로
                    테스트 수십 개가 실패합니다. <code>bunfig.toml</code>의 <code>[test] isolate</code>는 적용되지 않고,
                    워크스페이스 루트에서 실행하면 하위 프로세스의 stdio 파이프까지 깨집니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ci" title={l.trans({ en: "In CI", ko: "CI에서" })}>
          <Docs.Title>{l.trans({ en: "In CI", ko: "CI에서" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Check every pull request from a fresh clone. Generated files are written on the way, and no secret
                    is needed. On GitHub Actions, with your app&apos;s name for <code>myapp</code>:
                  </span>
                ),
                ko: (
                  <span>
                    풀 리퀘스트마다 새로 받은 저장소에서 확인합니다. 생성 파일은 도중에 만들어지고 시크릿은 필요
                    없습니다. GitHub Actions에서는 <code>myapp</code>을 앱 이름으로 바꿔 씁니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet className="w-full" title=".github/workflows/ci.yml" language="yaml" code={ciWorkflow} />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Name the app.</strong> Without a name, <code>akan verify</code> takes what git sees
                      changed, which is nothing in a fresh clone.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱 이름을 씁니다.</strong> 이름이 없으면 <code>akan verify</code>는 git에서 바뀐 것만
                      보는데, 새로 받은 저장소에는 바뀐 것이 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Keep <code>fetch-depth: 0</code>.
                      </strong>{" "}
                      <code>akan verify</code> compares a branch with the commit where it left the main branch.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>fetch-depth: 0</code>을 남겨 둡니다.
                      </strong>{" "}
                      <code>akan verify</code>는 브랜치를 기본 브랜치에서 갈라진 커밋과 비교합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Copy the two variables from your <code>.env</code>
                      </strong>
                      , which git leaves out. The build needs both, and the browser code holds them, so they are no
                      secret.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        두 변수는 <code>.env</code>에서 옮깁니다.
                      </strong>{" "}
                      git에는 <code>.env</code>가 없습니다. 둘 다 빌드에 필요하고 브라우저 코드에 들어가므로 비밀값이
                      아닙니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Do not deploy this build.</strong> It has none of the values in your env files.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이 빌드는 배포하지 않습니다.</strong> env 파일의 값이 들어 있지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="tips" title={l.trans({ en: "Tips", ko: "꿀팁" })}>
          <Docs.Title>{l.trans({ en: "Tips", ko: "꿀팁" })}</Docs.Title>
          <Docs.Description>
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Create data through signals when possible.</strong> The test then follows the same rules
                      as the app.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데이터는 되도록 signal로 만듭니다.</strong> 그래야 테스트가 앱과 같은 규칙을 따릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Keep the spec free of assertions.</strong> A fixture that asserts fails somebody else's
                      suite, for a reason their file does not show.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>spec에는 assertion을 두지 않습니다.</strong> assertion이 든 fixture는 다른 사람의 테스트를
                      실패시키는데, 그 이유가 그쪽 파일에는 보이지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Test one important behaviour per <code>it</code> block.
                      </strong>{" "}
                      A failure then names exactly what broke.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>it</code> 블록 하나에는 중요한 동작 하나만 확인합니다.
                      </strong>{" "}
                      그래야 실패했을 때 무엇이 깨졌는지 바로 드러납니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
