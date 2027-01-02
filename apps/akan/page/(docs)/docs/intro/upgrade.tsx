import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { version } from "akanjs/package.json";
import { Link } from "akanjs/ui";
import { Fragment } from "react";

const patchesBefore = Array.from({ length: Number.parseInt(version.split(".")[2], 10) }, (_, patch) => patch);

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "3.5에서 4.0으로 업그레이드 | Akan.js" : "Upgrade from 3.5 to 4.0 | Akan.js";
    const description =
      lang === "ko"
        ? "Bun 1.5, bun lint와 bun fmt, 사라진 이름까지, 워크스페이스를 4.0으로 올리는 순서."
        : "Move a workspace to 4.0 in order: Bun 1.5, bun lint and bun fmt, and the names that were removed.";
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

    const bulletList = "my-4 list-disc space-y-2 pl-5";

    const breakingRows = [
      {
        name: "Bun 1.5",
        desc: l.trans({
          en: "Bun 1.4 is no longer supported. `akan` refuses to start on it and says to run `bun upgrade`.",
          ko: "Bun 1.4는 더 이상 지원하지 않습니다. `akan`은 실행을 거부하고 `bun upgrade`를 안내합니다.",
        }),
      },
      {
        name: "bun lint",
        desc: l.trans({
          en: "Lint reads `oxlint.config.ts`. `akan lint` and `akan verify` refuse a workspace without one.",
          ko: "lint는 `oxlint.config.ts`를 읽습니다. 이 파일이 없으면 `akan lint`와 `akan verify`가 거부합니다.",
        }),
      },
      {
        name: "bun fmt",
        desc: l.trans({
          en: "Formatting reads the `[fmt]` table in `bunfig.toml`. Biome and `biome.json` leave the workspace.",
          ko: "포맷은 `bunfig.toml`의 `[fmt]` 테이블을 읽습니다. Biome과 `biome.json`은 워크스페이스에서 사라집니다.",
        }),
      },
      {
        name: l.trans({ en: "Signal tests", ko: "signal 테스트" }),
        desc: l.trans({
          en: "They run in a sandbox: secrets become stand-ins, and a connection to an outside host is refused.",
          ko: "샌드박스에서 돕니다. 시크릿은 가짜 값으로 바뀌고, 외부 호스트로의 연결은 거부됩니다.",
        }),
      },
      {
        name: l.trans({ en: "Removed names", ko: "사라진 이름" }),
        desc: l.trans({
          en: "Names deprecated in 3.2 or earlier are gone from `akanjs`. Typecheck points at each use.",
          ko: "3.2 이전에 deprecated된 이름이 `akanjs`에서 사라졌습니다. typecheck가 쓰인 곳을 하나씩 짚어 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "Render queue", ko: "render queue" }),
        desc: l.trans({
          en: "The render worker's concurrency cap is removed, with its env variables, codes and metrics.",
          ko: "render worker의 동시 실행 상한이 없어졌고, 관련 env 변수와 code, metric도 함께 사라졌습니다.",
        }),
      },
    ];

    const stepRows = [
      {
        name: "akan update",
        desc: l.trans({
          en: "Moves the CLI, the Akan.js packages and `@types/bun` up.",
          ko: "CLI, Akan.js 패키지, `@types/bun`을 올립니다.",
        }),
      },
      {
        name: "akan update-library <lib>",
        desc: l.trans({
          en: "Merges the release into `libs/util` and `libs/shared`, if you have them. Resolve the conflicts it lists.",
          ko: "`libs/util`과 `libs/shared`가 있으면 새 릴리스를 병합합니다. 알려 주는 충돌은 해결합니다.",
        }),
      },
      {
        name: "akan repair lint",
        desc: l.trans({
          en: "Moves lint and formatting off Biome in one run, and lists what it left for you. Commit what it changed.",
          ko: "lint와 포맷을 한 번에 Biome에서 옮기고, 직접 처리할 것을 목록으로 보여 줍니다. 바뀐 것을 커밋합니다.",
        }),
      },
      {
        name: "bun install",
        desc: l.trans({
          en: "Takes Biome out of `node_modules`.",
          ko: "`node_modules`에서 Biome을 뺍니다.",
        }),
      },
      {
        name: "bun fmt --no-script",
        desc: l.trans({
          en: "Formats once. Imports and classes move; under 1% of files also change layout (71 of 8,890). Commit it on its own.",
          ko: "한 번 포맷합니다. import와 class가 움직이고, 파일의 1% 미만은 레이아웃도 바뀝니다(8,890개 중 71개). 따로 커밋합니다.",
        }),
      },
      {
        name: "akan lint-all",
        desc: l.trans({
          en: "Shows what lint still finds across the workspace.",
          ko: "워크스페이스 전체에서 lint에 아직 걸리는 것을 보여 줍니다.",
        }),
      },
      {
        name: "akan agent install",
        desc: l.trans({
          en: "Rewrites the agent guide, which still names Biome in the older release's copy. Commit it too.",
          ko: "이전 릴리스의 에이전트 가이드는 아직 Biome을 가리키므로 다시 씁니다. 이것도 커밋합니다.",
        }),
      },
    ];

    const repairRows = [
      {
        name: "oxlint.config.ts",
        desc: l.trans({
          en: "Written with `akan.compose(akan.base, akan.typeAware)` from `@akanjs/devkit/lint`.",
          ko: "`@akanjs/devkit/lint`의 `akan.compose(akan.base, akan.typeAware)`로 작성합니다.",
        }),
      },
      {
        name: "bunfig.toml",
        desc: l.trans({
          en: "Gets the `[fmt]` table, with the Biome formatter settings that differed carried into it.",
          ko: "`[fmt]` 테이블이 생기고, 기본과 달랐던 Biome 포맷 설정이 그 안으로 옮겨집니다.",
        }),
      },
      {
        name: ["biome.json", "@biomejs/biome"],
        desc: l.trans({
          en: "The file is deleted and the dependency leaves `package.json`.",
          ko: "파일은 지워지고 의존성은 `package.json`에서 빠집니다.",
        }),
      },
      {
        name: ".husky/pre-commit",
        desc: l.trans({
          en: "Rewritten to `bun fmt --no-script --staged` and `bun lint`, and git's `core.hooksPath` set so it runs.",
          ko: "`bun fmt --no-script --staged`와 `bun lint`로 다시 쓰고, 실행되도록 git의 `core.hooksPath`를 설정합니다.",
        }),
      },
      {
        name: [".vscode/settings.json", ".devcontainer/devcontainer.json"],
        desc: l.trans({
          en: "Pointed at the Akan.js extension, which formats through `bun fmt`.",
          ko: "`bun fmt`로 포맷하는 Akan.js extension을 가리키게 바꿉니다.",
        }),
      },
      {
        name: "biome-ignore",
        desc: l.trans({
          en: "Each comment becomes `// eslint-disable-next-line akan/<rule> -- <reason>` or `// prettier-ignore`.",
          ko: "주석마다 `// eslint-disable-next-line akan/<rule> -- <reason>` 또는 `// prettier-ignore`로 바뀝니다.",
        }),
      },
    ];

    const removedRows = [
      {
        name: ["Logger#log()", "Logger.log()"],
        desc: l.trans({
          en: "`.info()`, the level they already wrote at.",
          ko: "`.info()`를 씁니다. 원래도 그 레벨로 기록했습니다.",
        }),
      },
      {
        name: "cookieHeaderHasAuthToken(header)",
        desc: l.trans({
          en: "`CookieJar.parse(header).names().some(isAuthTokenKey)`, from `akanjs/common`.",
          ko: "`akanjs/common`의 `CookieJar.parse(header).names().some(isAuthTokenKey)`입니다.",
        }),
      },
      {
        name: "readAuthToken(read)",
        desc: l.trans({
          en: "`readSessionToken(jar).token`, which also tells a duplicated session cookie apart.",
          ko: "`readSessionToken(jar).token`입니다. 중복된 세션 쿠키도 구분해 줍니다.",
        }),
      },
      {
        name: "parseCookieHeader(header)",
        desc: l.trans({
          en: "`CookieJar.parse(header)` from `akanjs/common`. It keeps every copy of a duplicated cookie.",
          ko: "`akanjs/common`의 `CookieJar.parse(header)`입니다. 중복된 쿠키를 하나도 버리지 않습니다.",
        }),
      },
      {
        name: ["FetchPolicy.cache", "FetchPolicy.onError", "FetchPolicy.partial"],
        desc: l.trans({
          en: "Nothing: they had no effect. Cache with `query(T, { cache })`, and catch the call's rejection.",
          ko: "대체할 것이 없습니다. 원래 동작하지 않았습니다. 캐시는 `query(T, { cache })`로, 실패는 호출의 rejection으로 처리합니다.",
        }),
      },
      {
        name: ["PageErrInstance", "ErrInstance"],
        desc: l.trans({ en: "`Err` from `akanjs/common`.", ko: "`akanjs/common`의 `Err`입니다." }),
      },
      {
        name: "PageErrConstructor",
        desc: l.trans({
          en: "`ErrConstructor` from `akanjs/common`.",
          ko: "`akanjs/common`의 `ErrConstructor`입니다.",
        }),
      },
      {
        name: "countDocuments(query)",
        desc: l.trans({ en: "`count(query)` on the model.", ko: "model의 `count(query)`입니다." }),
      },
      {
        name: "@Transaction()",
        desc: l.trans({
          en: "Wrap the method body in `this.transaction(async () => …)`, which every service has.",
          ko: "메서드 본문을 `this.transaction(async () => …)`으로 감쌉니다. 모든 service에 있습니다.",
        }),
      },
      {
        name: "AppWsData.cookies",
        desc: l.trans({ en: "Read `jar` on the websocket's data.", ko: "websocket data의 `jar`를 읽습니다." }),
      },
      {
        name: "AgentRequestContext",
        desc: l.trans({
          en: "`AgentTurnContext`. `AgentRelayPolicy.apply` takes only that; build one with `AgentMeter.turnOf(account, { ip })`.",
          ko: "`AgentTurnContext`입니다. `AgentRelayPolicy.apply`는 이것만 받으며, `AgentMeter.turnOf(account, { ip })`로 만듭니다.",
        }),
      },
      {
        name: l.trans({ en: ".body() on a slice", ko: "slice의 .body()" }),
        desc: l.trans({
          en: "`.search()`. A slice is loaded with no request body, so a `.body()` argument never arrived.",
          ko: "`.search()`를 씁니다. slice는 request body 없이 불러오므로 `.body()` 인자는 원래 도착하지 않았습니다.",
        }),
      },
    ];

    const envRows = [
      {
        name: ["AKAN_RSC_WORKER_MAX_CONCURRENCY", "AKAN_RSC_WORKER_MAX_QUEUE"],
        desc: l.trans({
          en: "Ignored. Every render starts as it arrives, as in an app that never set them. Remove them.",
          ko: "읽지 않습니다. 이 값을 설정한 적 없는 앱처럼 모든 render가 도착하는 대로 시작됩니다. 지워도 됩니다.",
        }),
      },
      {
        name: ["renderQueueFull", "renderQueueTimeout"],
        desc: l.trans({
          en: "No longer answered: a full render queue gave a 503 and a busy page, and both are gone.",
          ko: "더 이상 응답하지 않습니다. render queue가 가득 차면 나오던 503과 busy 화면이 함께 없어졌습니다.",
        }),
      },
      {
        name: "akan_rsc_render_*",
        desc: l.trans({
          en: "The queue's five metrics and `queueMs` on the request line are gone. `akan_rsc_renders_pending` stays.",
          ko: "queue metric 다섯 개와 요청 줄의 `queueMs`가 사라졌습니다. `akan_rsc_renders_pending`은 남습니다.",
        }),
      },
    ];

    const behaviourRows = [
      {
        name: "NODE_ENV",
        desc: l.trans({
          en: "Read when `akan` runs. `NODE_ENV=production akan start` now builds production bundles, without Fast Refresh.",
          ko: "`akan`을 실행할 때 읽습니다. `NODE_ENV=production akan start`는 이제 Fast Refresh 없이 production 번들을 만듭니다.",
        }),
      },
      {
        name: "engines",
        desc: l.trans({
          en: "`akanjs` and `@akanjs/cli` declare `bun >=1.5.0`, so the CLI stops on an older Bun before any command.",
          ko: "`akanjs`와 `@akanjs/cli`가 `bun >=1.5.0`을 선언하므로, 더 낮은 Bun에서는 어떤 명령보다 먼저 CLI가 멈춥니다.",
        }),
      },
      {
        name: l.trans({ en: "Docker image", ko: "Docker 이미지" }),
        desc: l.trans({
          en: "The default is `oven/bun:1.5.0-slim`, pinned by digest. An app that sets `docker.image` keeps its own.",
          ko: "기본값은 digest로 고정한 `oven/bun:1.5.0-slim`입니다. `docker.image`를 설정한 앱은 그 값을 유지합니다.",
        }),
      },
      {
        name: l.trans({ en: "Import and class order", ko: "import와 class 순서" }),
        desc: l.trans({
          en: "Imports sort built-ins, packages, then relative paths; classes follow Tailwind's order.",
          ko: "import는 built-in, package, 상대 경로 순으로, class는 Tailwind 순서로 정렬됩니다.",
        }),
      },
      {
        name: l.trans({ en: "Unused imports", ko: "쓰지 않는 import" }),
        desc: l.trans({
          en: "Reported as an `eslint/no-unused-vars` error, no longer removed for you.",
          ko: "`eslint/no-unused-vars` 에러로 알려 주며, 더 이상 자동으로 지우지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "Typed lint rules", ko: "타입을 읽는 lint rule" }),
        desc: l.trans({
          en: "Rules that read types, such as `typescript/no-floating-promises`, run in `akan verify` only.",
          ko: "`typescript/no-floating-promises`처럼 타입을 읽는 rule은 `akan verify`에서만 돕니다.",
        }),
      },
      {
        name: l.trans({ en: "Commit hook", ko: "커밋 훅" }),
        desc: l.trans({
          en: "Checks a file's staged part and stops the commit if it is not formatted, instead of staging the whole file.",
          ko: "파일 전체를 stage하는 대신 stage된 부분만 검사하고, 포맷이 안 맞으면 커밋을 멈춥니다.",
        }),
      },
      {
        name: "POSTGRES_URL ?max=",
        desc: l.trans({
          en: "Now sizes the connection pool. It opened one connection before, so expect that many connections.",
          ko: "이제 connection pool 크기를 정합니다. 전에는 connection 하나만 열었으므로, 적은 수만큼 connection이 늘어납니다.",
        }),
      },
      {
        name: l.trans({ en: "Field defaults", ko: "필드 기본값" }),
        desc: l.trans({
          en: "A stored document missing a field reads its declared default in a `select` read too, where it read `null`.",
          ko: "필드가 빠진 채 저장된 문서는 `select` 읽기에서도 선언한 기본값으로 읽힙니다. 전에는 `null`이었습니다.",
        }),
      },
    ];

    const libraryRows = [
      {
        name: ["User.addBadgeCount()", "User.subBadgeCount()"],
        desc: l.trans({
          en: "`userService.addBadgeCount(userId)` or `userModel.addBadgeCount(userId)`, and `subBadgeCount` the same way.",
          ko: "`userService.addBadgeCount(userId)`나 `userModel.addBadgeCount(userId)`를 씁니다. `subBadgeCount`도 같습니다.",
        }),
      },
      {
        name: "SignCode.maxCodeFails",
        desc: l.trans({
          en: "`maxCodeTries` for one code, `maxDailyCodeMisses` for an account and day.",
          ko: "코드 하나에는 `maxCodeTries`, 계정의 하루에는 `maxDailyCodeMisses`를 씁니다.",
        }),
      },
      {
        name: "SignCode.registerEmailCode",
        desc: l.trans({
          en: "Counts no mail anymore. An app that sends codes itself calls `countEmailSend(address)` first.",
          ko: "더 이상 메일 수를 세지 않습니다. 코드를 직접 보내는 앱은 먼저 `countEmailSend(address)`를 부릅니다.",
        }),
      },
      {
        name: "SignChallenge.isSigninLocked",
        desc: l.trans({
          en: "`takeSigninTry(accountId, ip)`. Hand the try it answers to `failSignin` or `clearSigninFailures`.",
          ko: "`takeSigninTry(accountId, ip)`를 쓰고, 돌려받은 시도를 `failSignin`이나 `clearSigninFailures`에 넘깁니다.",
        }),
      },
      {
        name: "st.do.verifyPhoneInPrepareUser(userId, options)",
        desc: l.trans({
          en: "`(userId, phone, options)`. `null` for the phone checks the number the draft already holds.",
          ko: "`(userId, phone, options)`입니다. phone에 `null`을 주면 draft에 있는 번호를 확인합니다.",
        }),
      },
      {
        name: "User.Util.VerifyPhoneInPrepareUser",
        desc: l.trans({
          en: "Takes a new prop, `phone`: the number the code was texted to.",
          ko: "새 prop `phone`을 받습니다. 인증 코드를 문자로 받은 번호입니다.",
        }),
      },
      {
        name: "refreshBeforeMs",
        desc: l.trans({
          en: "Import it from `@libs/shared/common`. It was in `@libs/shared/webkit`.",
          ko: "`@libs/shared/webkit`이 아니라 `@libs/shared/common`에서 가져옵니다.",
        }),
      },
      {
        name: ["fetch.signoutUser(pushDeviceId)", "fetch.signoutAdmin()"],
        desc: l.trans({
          en: "Each signs out member and administrator. If you send refresh tokens, pass `pushDeviceId`, its own, the other's.",
          ko: "둘 다 회원과 관리자 로그인을 함께 끝냅니다. refresh token을 직접 보내는 앱은 `pushDeviceId`, 자기 token, 상대 token 순으로 넘깁니다.",
        }),
      },
      {
        name: ["SsoMainButton", "SsoSubButton"],
        desc: l.trans({
          en: '`type="submit"` now. Give each a `<form>` of its own, or a press submits the form around it.',
          ko: '이제 `type="submit"`입니다. 버튼마다 `<form>`을 따로 둡니다. 다른 form 안에 있으면 그 form이 제출됩니다.',
        }),
      },
      {
        name: "RestrictInfo.until",
        desc: l.trans({
          en: "Empty for a restriction without an end. Ask `RestrictInfo.isOver(info)` instead of comparing the date.",
          ko: "끝이 없는 제한이면 비어 있습니다. 날짜를 비교하지 말고 `RestrictInfo.isOver(info)`에 묻습니다.",
        }),
      },
      {
        name: ["PageSession.use(renew)", "userService.renewPageSession"],
        desc: l.trans({
          en: "`SessionRenewal.use(kind, renew)`, once for `user` and once for `admin`. The library calls it itself.",
          ko: "`SessionRenewal.use(kind, renew)`를 `user`와 `admin`에 한 번씩 부릅니다. 라이브러리는 이미 부릅니다.",
        }),
      },
      {
        name: ["EmailApi.getHtmlContent", "EmailApi.getVerificationCodeHtml"],
        desc: l.trans({
          en: "`AccountMail.passwordReset` and `AccountMail.code`, which write the subject and a plain text as well.",
          ko: "`AccountMail.passwordReset`과 `AccountMail.code`를 씁니다. 제목과 일반 텍스트도 함께 만듭니다.",
        }),
      },
      {
        name: "EmailApiOptions",
        desc: l.trans({
          en: "`SmtpMailerOptions` where code reads `auth` or `address`: `mailer` may hold Amazon SES keys instead.",
          ko: "`auth`나 `address`를 읽는 코드에서는 `SmtpMailerOptions`를 씁니다. `mailer`에 Amazon SES 키가 올 수도 있습니다.",
        }),
      },
      {
        name: ["LexicalDemo", "/lexicalDemo"],
        desc: l.trans({
          en: "Nothing: a demo that every app served in development.",
          ko: "대신할 것은 없습니다. 모든 앱이 개발 중에 서빙하던 데모입니다.",
        }),
      },
      {
        name: "subscribe: (id, onFrame) => …",
        desc: l.trans({
          en: "For `useYjsRelay`, pass on the third argument, `events`, so an editor catches up after a lost line.",
          ko: "`useYjsRelay`에 주는 함수라면 세 번째 인자 `events`도 넘깁니다. 그래야 끊겼던 편집기가 따라잡습니다.",
        }),
      },
      {
        name: "useYjsRelay().providerFactory",
        desc: l.trans({
          en: "`null` until the document is joined. Draw the editor once it is there.",
          ko: "문서에 연결될 때까지 `null`입니다. 값이 생긴 뒤에 편집기를 그립니다.",
        }),
      },
      {
        name: "router.replace(option.unauthorize)",
        desc: l.trans({
          en: "`router.redirect(…)` in your copy of `webkit/cookie.ts`, or a phone app shows an error on the way to sign-in.",
          ko: "라이브러리 사본의 `webkit/cookie.ts`에서 `router.redirect(…)`로 바꿉니다. 로그인으로 가는 길에 에러가 보이지 않습니다.",
        }),
      },
      {
        name: "mailer.port",
        desc: l.trans({
          en: "Was ignored, and is used now with TLS required. `requireTLS: false` is only for a mail catcher of your own.",
          ko: "무시되던 값을 이제 쓰고, TLS를 요구합니다. `requireTLS: false`는 직접 띄운 테스트용 메일 서버에만 씁니다.",
        }),
      },
    ];

    const defaultRows = [
      {
        name: l.trans({ en: "Uploaded pictures", ko: "올린 사진" }),
        desc: l.trans({
          en: "Stored without the place they were taken. `upload: { keepPhotoPlace: true }` keeps it.",
          ko: "찍은 장소를 지우고 저장합니다. `upload: { keepPhotoPlace: true }`면 그대로 둡니다.",
        }),
      },
      {
        name: l.trans({ en: "A query with retry", ko: "retry가 있는 query" }),
        desc: l.trans({
          en: "Each try gets 15 seconds. Declare a longer `timeout`, or name `retry.tryTimeout`, for a slower one.",
          ko: "시도마다 15초입니다. 더 오래 걸리는 query는 `timeout`을 길게 선언하거나 `retry.tryTimeout`을 적습니다.",
        }),
      },
      {
        name: "<Image width>",
        desc: l.trans({
          en: 'Never offered wider than the screen. One that scrolls sideways names its size: `sizes="1600px"`.',
          ko: '화면보다 넓게 받지 않습니다. 옆으로 스크롤하는 이미지는 `sizes="1600px"`처럼 크기를 적습니다.',
        }),
      },
      {
        name: l.trans({ en: "The page cache", ko: "페이지 캐시" }),
        desc: l.trans({
          en: "A visitor with only analytics cookies is served from it. `AKAN_ROUTE_CACHE_TRACKING_COOKIES=off` undoes that.",
          ko: "분석용 쿠키만 가진 방문자도 캐시로 응답합니다. `AKAN_ROUTE_CACHE_TRACKING_COOKIES=off`면 전처럼 동작합니다.",
        }),
      },
      {
        name: l.trans({ en: "An outside service's refusal", ko: "외부 서비스의 거절" }),
        desc: l.trans({
          en: "Let past an endpoint, `RestClient`'s error answers 502, not its 401 or 404. What your code catches is the same.",
          ko: "엔드포인트가 그대로 던진 `RestClient` 에러는 401이나 404가 아니라 502로 답합니다. 직접 잡는 에러는 그대로입니다.",
        }),
      },
      {
        name: l.trans({ en: "The headers of a RestClient", ko: "RestClient의 헤더" }),
        desc: l.trans({
          en: "Go to the server of its `baseUrl` only. Make one for each host, or name the header in the call.",
          ko: "`baseUrl`의 서버로만 보냅니다. 호스트마다 하나씩 만들거나 호출할 때 헤더를 적습니다.",
        }),
      },
      {
        name: "option.setLlm({ fileOrigins })",
        desc: l.trans({
          en: "A model on a private address gets only the addresses of stored files. Name other places for chat files here.",
          ko: "사설 주소의 모델에는 저장된 파일의 주소만 보냅니다. 채팅 파일이 있는 다른 곳은 여기에 적습니다.",
        }),
      },
      {
        name: "AKAN_MAX_OPEN_REQUESTS",
        desc: l.trans({
          en: "Set by the memory of a server with replicas. Past it a caller gets 503, or 429 for its own address, at once.",
          ko: "replica가 있는 서버는 메모리에 맞춰 정합니다. 넘으면 기다리지 않고 503을, 한 주소가 많이 쓰면 429를 받습니다.",
        }),
      },
      {
        name: 'akan code "<prompt>"',
        desc: l.trans({
          en: "Refuses more commands when nobody can answer, and goes on. In a script, add `--no-ask-commands` or a rule.",
          ko: "답할 사람이 없으면 더 많은 명령을 거절하고 이어 갑니다. 스크립트에는 `--no-ask-commands`나 규칙을 더합니다.",
        }),
      },
      {
        name: ["userService.restrictUser(id, reason)", "st.do.restrictUser(id, reason)"],
        desc: l.trans({
          en: "Lasts until an administrator lifts it, where it lasted a year. Pass an end to keep one.",
          ko: "1년이 아니라 관리자가 풀 때까지 이어집니다. 끝이 있어야 하면 끝을 넘깁니다.",
        }),
      },
    ];

    const switchRows = [
      {
        name: ["AKAN_UNGUARDED_ENDPOINTS=open", "SignalContext.unguardedOpen()"],
        desc: l.trans({
          en: "Ignored: an endpoint with no guards is refused. Give each one `guards`, `[Public]` to open it.",
          ko: "읽지 않습니다. 가드가 없는 엔드포인트는 거절됩니다. 각각 `guards`를 주고, 열어 둘 것은 `[Public]`으로 엽니다.",
        }),
      },
      {
        name: "AKAN_ALLOW_DERIVED_JWT_SECRET=1",
        desc: l.trans({
          en: "Ignored: outside `local` a server boots only with `JWT_SECRET` or `security.jwtSecret`.",
          ko: "읽지 않습니다. `local` 밖의 서버는 `JWT_SECRET`이나 `security.jwtSecret`이 있어야 부팅합니다.",
        }),
      },
      {
        name: ["AKAN_PUBLIC_LOG_LEVEL=log", "LogLevelInput", "Logger.normalizeLevel"],
        desc: l.trans({
          en: "`info` and `LogLevel`. The log query's `level=log` matches nothing.",
          ko: "`info`와 `LogLevel`을 씁니다. 로그 조회의 `level=log`는 아무것도 고르지 않습니다.",
        }),
      },
      {
        name: "SYNC_DOMAIN",
        desc: l.trans({
          en: "`AKAN_PUBLIC_SYNC_NAVIGATION`.",
          ko: "`AKAN_PUBLIC_SYNC_NAVIGATION`을 씁니다.",
        }),
      },
      {
        name: l.trans({ en: "A list argument of over 10,000 items", ko: "항목이 10,000개를 넘는 목록 인자" }),
        desc: l.trans({
          en: "Refused with 400 `base.error.tooManyItems`. Give the argument its own `{ maxItems: 50_000 }`.",
          ko: "400 `base.error.tooManyItems`로 거절됩니다. 인자에 `{ maxItems: 50_000 }`처럼 직접 적습니다.",
        }),
      },
      {
        name: "SignalDeclarationErrorCode",
        desc: l.trans({
          en: "Has `invalidArgOption` too: a `switch` that covers every code gains the case.",
          ko: "`invalidArgOption`이 더해졌습니다. 모든 코드를 다루는 `switch`에 추가합니다.",
        }),
      },
      {
        name: ["SQLITE_BUSY", "CONNECTION_CLOSED", "ECONNREFUSED"],
        desc: l.trans({
          en: '`DatabaseUnavailableError.is(error, "databaseLocked" | "databaseUnreachable")`. The error of the driver is its `cause`.',
          ko: '`DatabaseUnavailableError.is(error, "databaseLocked" | "databaseUnreachable")`를 씁니다. 드라이버의 에러는 `cause`입니다.',
        }),
      },
      {
        name: ["SQLITE_CONSTRAINT_UNIQUE", "23505"],
        desc: l.trans({
          en: '`AkanError.is(error, "duplicateKey")`; search for both words. It names its `index` and `fields`, never the value.',
          ko: '`AkanError.is(error, "duplicateKey")`를 씁니다. 타입 검사로는 드러나지 않으니 두 낱말을 검색합니다. `DuplicateKeyError`에 `index`와 `fields`가 있고 값은 없습니다.',
        }),
      },
      {
        name: "PostgresDatabase.getConnection().client",
        desc: l.trans({
          en: "The connection's `execute` and `prepare`. The server keeps one postgres.js instance per connection.",
          ko: "연결의 `execute`와 `prepare`를 씁니다. 이제 연결마다 postgres.js 인스턴스가 하나씩입니다.",
        }),
      },
      {
        name: ["SolidQueue.claimJob", "SqliteDatabase.vacuum"],
        desc: l.trans({
          en: "Both answer a promise now: `await` them.",
          ko: "이제 둘 다 promise를 돌려줍니다. `await`합니다.",
        }),
      },
      {
        name: ["export default function Page", "assertGuardOnChain"],
        desc: l.trans({
          en: "Fails the build and the load. Write one `page()`, `layout()` or `rootLayout()` chain; each named export is a stage.",
          ko: "빌드와 로드에서 실패합니다. `page()`, `layout()`, `rootLayout()` chain 하나로 쓰고 named export는 stage로 옮깁니다.",
        }),
      },
      {
        name: ["@Try()", "MethodWrapDecorator"],
        desc: l.trans({
          en: "Catch the error in the method: `catch (error) { this.logger.warn(…); return null; }`.",
          ko: "메서드 안에서 에러를 잡습니다. `catch (error) { this.logger.warn(…); return null; }`",
        }),
      },
      {
        name: '"prompt-with-rationale"',
        desc: l.trans({
          en: "A new value of the camera's permission: a type of your own or a `switch` over every value gains it.",
          ko: "카메라 권한에 새로 생긴 값입니다. 직접 만든 타입이나 모든 값을 다루는 `switch`에 추가합니다.",
        }),
      },
      {
        name: "akan create-*",
        desc: l.trans({
          en: "Refused over files that are there, which it used to replace. Edit them, or delete them first to start over.",
          ko: "이미 있는 파일은 바꾸지 않고 거절합니다. 그 파일을 고치거나, 새로 만들려면 먼저 지웁니다.",
        }),
      },
    ];

    const refusedRows = [
      {
        name: l.trans({ en: "NaN, infinity or an invalid date", ko: "NaN, 무한대, 잘못된 날짜" }),
        desc: l.trans({
          en: "A write answers 400 `base.error.invalidField`. It was stored as `null`. Guard the sum: `count ? total / count : 0`.",
          ko: "저장하면 400 `base.error.invalidField`입니다. 전에는 `null`로 저장됐습니다. `count ? total / count : 0`처럼 계산에서 막습니다.",
        }),
      },
      {
        name: ["q.gt()", "q.gte()", "q.lt()", "q.lte()", "q.between()"],
        desc: l.trans({
          en: "Throw for `null`, `undefined` and `NaN`. Leave the condition out: `q.when(cursor != null, { score: q.gt(cursor) })`.",
          ko: "`null`, `undefined`, `NaN`이면 던집니다. 값이 없을 때는 조건을 뺍니다. `q.when(cursor != null, { score: q.gt(cursor) })`",
        }),
      },
      {
        name: '{ "parts.file": fileId }',
        desc: l.trans({
          en: "A filter through a list of objects never found a row. Keep the values in their own list field and ask with `q.has()`.",
          ko: "객체 목록 안을 가리키는 필터는 찾은 적이 없습니다. 값을 별도의 목록 필드에 두고 `q.has()`로 찾습니다.",
        }),
      },
      {
        name: l.trans({ en: "An index where with a whole object", ko: "객체를 통째로 넣은 인덱스 where" }),
        desc: l.trans({
          en: 'Refused at boot. Name its fields one by one: `"place.city"`.',
          ko: '부팅에서 거절됩니다. `"place.city"`처럼 필드를 하나씩 적습니다.',
        }),
      },
      {
        name: l.trans({ en: "A misspelled setting in akan.config.ts", ko: "akan.config.ts의 잘못 쓴 설정" }),
        desc: l.trans({
          en: "Stops every command, and names the closest setting. `web: { ssr: false }` is one: write `web: false`.",
          ko: "모든 명령이 멈추고 가장 가까운 이름을 알려 줍니다. `web: { ssr: false }`도 그렇습니다. `web: false`로 씁니다.",
        }),
      },
      {
        name: 'from "akanjs/devkit"',
        desc: l.trans({
          en: "`AppConfig` and `LibConfig` in `akan.config.ts` come from `akanjs`.",
          ko: "`akan.config.ts`의 `AppConfig`와 `LibConfig`는 `akanjs`에서 가져옵니다.",
        }),
      },
      {
        name: ".fonts(files.map(…))",
        desc: l.trans({
          en: "The build stops at a font list it cannot read. Write it out, or keep it in a `const` of the same file.",
          ko: "읽지 못하는 폰트 목록에서 build가 멈춥니다. 목록을 그대로 적거나 같은 파일의 `const`에 둡니다.",
        }),
      },
      {
        name: "env/env.server.type.ts",
        desc: l.trans({
          en: "Generated, so `akan sync` stops at an edited one. Follow its message: move your lines, then delete the file.",
          ko: "생성 파일이라 직접 고쳤으면 `akan sync`가 멈춥니다. 메시지대로 내용을 옮기고 파일을 지웁니다.",
        }),
      },
      {
        name: "akan lint --fix no",
        desc: l.trans({
          en: "A flag takes `true` or `false` only. In scripts, change `yes`, `no`, `on`, `off`, `1` and `0`.",
          ko: "플래그 값은 `true`와 `false`뿐입니다. 스크립트에 적은 `yes`, `no`, `on`, `off`, `1`, `0`을 바꿉니다.",
        }),
      },
      {
        name: '{ "tags.0": "new" }',
        desc: l.trans({
          en: "An update below a list or a single value answered 1 and stored nothing. Write the whole field.",
          ko: "목록이나 값 하나의 안쪽을 고치는 수정은 1을 답하고도 저장하지 않았습니다. 필드를 통째로 씁니다.",
        }),
      },
      {
        name: ["Binary", "Upload"],
        desc: l.trans({
          en: "Text that is not base64, and a missing file, answer 400. Of a data URL, send what follows the comma.",
          ko: "base64가 아닌 문자열과 빠진 파일은 400으로 답합니다. data URL은 쉼표 뒤만 보냅니다.",
        }),
      },
    ];

    const differentRows = [
      {
        name: ["<Modal open onCancel>", "<Dialog open onCancel>"],
        desc: l.trans({
          en: "Stays open until you pass `open={false}`. Set it in `onCancel`.",
          ko: "`open={false}`를 줄 때까지 열려 있습니다. `onCancel`에서 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "A working Button", ko: "처리 중인 Button" }),
        desc: l.trans({
          en: '`aria-disabled`, no longer `disabled`. A style or a test that looks for `:disabled` takes `[aria-busy="true"]`.',
          ko: '`disabled`가 아니라 `aria-disabled`입니다. `:disabled`를 찾는 스타일과 테스트는 `[aria-busy="true"]`로 바꿉니다.',
        }),
      },
      {
        name: ["Model.ViewWrapper", "Model.EditWrapper", "Model.NewWrapper"],
        desc: l.trans({
          en: "Laid out as an inline button when they hold no control. In a flex or grid parent, add a class such as `flex-1`.",
          ko: "안에 컨트롤이 없으면 inline 버튼으로 놓입니다. 부모가 flex나 grid면 `flex-1` 같은 클래스를 줍니다.",
        }),
      },
      {
        name: 'format("dddd")',
        desc: l.trans({
          en: 'Follows the language of the page on the server too. Code that reads the English text adds `.locale("en")`.',
          ko: '서버에서도 페이지 언어를 따릅니다. 영어 문구를 읽는 코드에는 `.locale("en")`을 붙입니다.',
        }),
      },
      {
        name: l.trans({ en: ".param() of a CSR page", ko: "CSR 페이지의 .param()" }),
        desc: l.trans({
          en: "Arrives decoded, as on the server. Drop your own `decodeURIComponent`.",
          ko: "서버에서처럼 디코딩된 값이 옵니다. 직접 부르던 `decodeURIComponent`를 뺍니다.",
        }),
      },
      {
        name: l.trans({ en: "A Map in an argument", ko: "인자 안의 Map" }),
        desc: l.trans({
          en: 'The handler gets a real `Map`: `byDay.get("mon")`, not `byDay["mon"]`.',
          ko: '핸들러가 진짜 `Map`을 받습니다. `byDay["mon"]`이 아니라 `byDay.get("mon")`입니다.',
        }),
      },
      {
        name: l.trans({ en: "An [Any] argument of a query", ko: "query의 [Any] 인자" }),
        desc: l.trans({
          en: "Arrives as sent. A handler that unwrapped it with `items[0]` takes `items`.",
          ko: "보낸 그대로 옵니다. `items[0]`으로 풀던 핸들러는 `items`를 씁니다.",
        }),
      },
      {
        name: "job.attemptsMade",
        desc: l.trans({
          en: "On Redis too, `1` during the first run. A handler that adds one stops doing so.",
          ko: "Redis에서도 첫 실행이 `1`입니다. 직접 1을 더하던 핸들러는 그만 더합니다.",
        }),
      },
      {
        name: "attempts",
        desc: l.trans({
          en: "On Redis, counts a run whose process was killed. Give a job `attempts: 2` if it should run again after a crash.",
          ko: "Redis에서 프로세스가 죽은 실행도 셉니다. 죽은 뒤 다시 실행할 job에는 `attempts: 2`를 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "The timeout of a cron, an interval or a job", ko: "cron, interval, job의 timeout" }),
        desc: l.trans({
          en: "Kept now, where it was ignored: past it the run fails. Check that the work fits.",
          ko: "무시되던 값이 이제 지켜집니다. 넘기면 그 실행은 실패합니다. 작업이 그 안에 끝나는지 봅니다.",
        }),
      },
      {
        name: "onServe()",
        desc: l.trans({
          en: "A service method of this name runs whenever a server starts. Rename one of your own.",
          ko: "이 이름의 서비스 메서드는 서버가 시작할 때마다 실행됩니다. 직접 만든 같은 이름의 메서드는 바꿉니다.",
        }),
      },
      {
        name: "persist(…)",
        desc: l.trans({
          en: "One value for every tab, and still there at the next visit. Clear what belongs to a person at sign-out.",
          ko: "모든 탭이 값 하나를 함께 쓰고, 다음 방문에도 남습니다. 개인의 값은 로그아웃할 때 지웁니다.",
        }),
      },
      {
        name: "isPhoneNumber()",
        desc: l.trans({
          en: "Takes other countries' numbers and Korean landlines too. Where only Korean ones will do, say so in `validate`.",
          ko: "다른 나라 번호와 한국 유선 번호도 통과합니다. 한국 번호만 받으려면 `validate`에 적습니다.",
        }),
      },
      {
        name: "getDataList(prefix)",
        desc: l.trans({
          en: "Answers full addresses, so a clean-up that deleted nothing until now will delete. Check which prefix it asks for.",
          ko: "전체 주소를 답하므로, 지금까지 아무것도 지우지 못하던 정리 작업이 이제 지웁니다. 어떤 prefix를 넘기는지 봅니다.",
        }),
      },
      {
        name: l.trans({ en: "The rateLimit of agent runs", ko: "에이전트 실행의 rateLimit" }),
        desc: l.trans({
          en: "Counted for each account, where all runs of a server shared one. If you relied on that, set a lower limit.",
          ko: "서버의 모든 실행이 하나를 나눠 쓰던 것을 이제 계정마다 셉니다. 그 상한에 기댔다면 더 낮게 잡습니다.",
        }),
      },
    ];

    const onceRows = [
      {
        name: l.trans({ en: "The last stop of 4.0.0", ko: "4.0.0의 마지막 종료" }),
        desc: l.trans({
          en: "Stop it while no queue job is running: a job its stop cuts off has failed for good. Waiting jobs are safe.",
          ko: "실행 중인 queue job이 없을 때 내립니다. 종료에 끊긴 job은 실패로 끝나고 다시 돌지 않습니다. 대기 중인 job은 안전합니다.",
        }),
      },
      {
        name: l.trans({ en: "The first start on SQLite", ko: "SQLite에서 첫 시작" }),
        desc: l.trans({
          en: "Searches find everything meanwhile. The log says `The new search index is whole and in place` once it has taken over.",
          ko: "그동안에도 검색 결과는 그대로입니다. 새 인덱스로 바뀌면 로그에 `The new search index is whole and in place`가 나옵니다.",
        }),
      },
      {
        name: l.trans({ en: "A 4.0.0 server on the same file", ko: "같은 파일을 쓰는 4.0.0 서버" }),
        desc: l.trans({
          en: "After that line, a search on it for a model's own name, such as `note`, finds every row. Stop it then.",
          ko: "그 로그가 나온 뒤에는 이 서버에서 `note`처럼 모델 이름을 그대로 검색하면 모든 행이 나옵니다. 이때 내립니다.",
        }),
      },
      {
        name: "akan migrate <app> prune-indexes",
        desc: l.trans({
          en: "Drops indexes only 4.0.0 used, once its last server is gone. Deployed: `bun main.js ops migrate prune-indexes`.",
          ko: "4.0.0만 쓰던 인덱스를 지웁니다. 4.0.0 서버가 모두 내려간 뒤에 실행합니다. 배포 서버에서는 `bun main.js ops migrate prune-indexes`입니다.",
        }),
      },
      {
        name: l.trans({ en: "A restriction without an end", ko: "끝이 없는 제한" }),
        desc: l.trans({
          en: "Set none until the last 4.0.0 server is gone: that server lifts it when the person signs in.",
          ko: "마지막 4.0.0 서버가 사라질 때까지 걸지 않습니다. 그 서버는 그 사람이 로그인할 때 제한을 풉니다.",
        }),
      },
      {
        name: l.trans({ en: "A sign-out on 4.0.0", ko: "4.0.0에서 한 로그아웃" }),
        desc: l.trans({
          en: "May have left a member's or an administrator's sign-in for up to 30 days. Who uses both signs in and out once.",
          ko: "회원이나 관리자 로그인 한쪽이 최대 30일 남아 있을 수 있습니다. 둘 다 쓰는 사람은 배포 뒤 한 번 로그인하고 로그아웃합니다.",
        }),
      },
      {
        name: "ProtobufCompressor",
        desc: l.trans({
          en: "Cannot read what 4.0.0 wrote for a type with a `Float`. Clear the cache that holds it, or write it again.",
          ko: "`Float`이 있는 타입은 4.0.0이 쓴 값을 읽지 못합니다. 그 값이 든 캐시를 비우거나 다시 씁니다.",
        }),
      },
      {
        name: "solapi",
        desc: l.trans({
          en: "`libs/util` no longer uses it. Remove the package unless your own code imports it.",
          ko: "`libs/util`이 더 이상 쓰지 않습니다. 직접 import하지 않으면 패키지를 지웁니다.",
        }),
      },
      {
        name: l.trans({ en: "A video sent by your replicas", ko: "replica가 보내는 동영상" }),
        desc: l.trans({
          en: "16 can watch at once on 512 MB, 64 on 1 GB. `AKAN_MAX_OPEN_REQUESTS` allows more; storage or a CDN is better.",
          ko: "동시에 512MB에서 16명, 1GB에서 64명이 봅니다. `AKAN_MAX_OPEN_REQUESTS`로 늘립니다. 스토리지나 CDN이 더 낫습니다.",
        }),
      },
      {
        name: "s3:GetObjectAcl",
        desc: l.trans({
          en: "The storage key needs it for `copyData` to keep a public file public. Without it, the copy is private.",
          ko: "스토리지 키에 이 권한이 있어야 `copyData`가 공개 파일을 공개로 복사합니다. 없으면 사본은 비공개입니다.",
        }),
      },
      {
        name: 'service: "minio"',
        desc: l.trans({
          en: "New uploads go under `<app>/backend/`. Open that path too where a bucket policy or a proxy names paths.",
          ko: "새 업로드는 `<app>/backend/` 아래에 저장됩니다. 버킷 정책이나 프록시가 경로를 정해 두었다면 그 경로도 엽니다.",
        }),
      },
      {
        name: "docker stop",
        desc: l.trans({
          en: "Requests and jobs under way get up to 15 seconds to finish. Allow a container more than Docker's 10.",
          ko: "처리 중인 요청과 job이 끝날 때까지 15초를 기다립니다. 컨테이너에 Docker 기본값인 10초보다 길게 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "The Helm chart, single mode", ko: "Helm chart의 single 모드" }),
        desc: l.trans({
          en: "Each deploy has a short outage, since two pods no longer write one SQLite file.",
          ko: "pod 두 개가 SQLite 파일 하나에 함께 쓰지 않으므로, 배포할 때마다 잠깐 멈춥니다.",
        }),
      },
      {
        name: "ops restore",
        desc: l.trans({
          en: "Refuses in `cluster` mode without `--db`. A build with several database modes needs `AKAN_DATABASE_MODE`.",
          ko: "`cluster` 모드에서는 `--db` 없이 거절합니다. 데이터베이스 모드가 여럿인 빌드에는 `AKAN_DATABASE_MODE`가 필요합니다.",
        }),
      },
      {
        name: "BUN_ENABLE_CRASH_REPORTING",
        desc: l.trans({
          en: "Off in a macOS app and any carried server. A Windows app still reports a crash to Bun, unless `0` before it starts.",
          ko: "macOS 앱과 함께 싣는 서버에서는 꺼집니다. Windows 앱은 시작 전에 `0`이 아니면 크래시를 여전히 Bun에 보냅니다.",
        }),
      },
      {
        name: "/openapi.json",
        desc: l.trans({
          en: "Generate your client anew. It sends an `Any` argument of a query as `JSON.stringify(value)`.",
          ko: "클라이언트를 다시 생성합니다. query의 `Any` 인자는 `JSON.stringify(value)`로 보냅니다.",
        }),
      },
    ];

    const handRows = [
      {
        name: ".gitignore",
        desc: l.trans({
          en: "Replace `**/akan.*.json` by `**/akan.app.json` and `**/akan.lib.json`. Commit `akan.baseline.json`, `akan.budget.json`.",
          ko: "`**/akan.*.json`을 `**/akan.app.json`과 `**/akan.lib.json`으로 바꾸고, `akan.baseline.json`과 `akan.budget.json`을 커밋합니다.",
        }),
      },
      {
        name: l.trans({ en: "Packages of the libraries", ko: "라이브러리가 쓰는 패키지" }),
        desc: l.trans({
          en: "Run the `bun add` and `bun remove` lines `update-library` prints. Keep a package that your own code imports.",
          ko: "`update-library`가 알려 주는 `bun add`, `bun remove`를 실행합니다. 내 코드가 import하는 패키지는 지우지 않습니다.",
        }),
      },
    ];

    const codeRows = [
      {
        name: l.trans({ en: "Your own change<Model> on a service", ko: "service에 직접 만든 change<Model>" }),
        desc: l.trans({
          en: "Other arguments fail the typecheck: `change<Model>(id, change)` is generated now. Rename yours; it runs until then.",
          ko: "`change<Model>(id, change)`가 생성되므로, 인자가 다르면 typecheck가 실패합니다. 이름을 바꾸세요. 그때까지는 그대로 동작합니다.",
        }),
      },
      {
        name: 'import X from "package"',
        desc: l.trans({
          en: "`X` is a CommonJS package's `default` in a build too. Read `X`, not `X.default`, and import its other exports by name.",
          ko: "빌드에서도 `X`는 CommonJS 패키지의 `default`입니다. `X.default` 대신 `X`를 쓰고, 다른 export는 이름으로 import합니다.",
        }),
      },
      {
        name: "firebase-admin",
        desc: l.trans({
          en: "Code of yours that imports it calls `initializeApp` itself: `libs/util` no longer does.",
          ko: "직접 import하는 코드는 `initializeApp`도 직접 부릅니다. `libs/util`은 더 이상 부르지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "A sign-in email address", ko: "로그인 이메일 주소" }),
        desc: l.trans({
          en: "New ones are stored in lower case, and any spelling finds an older one. Your own exact lookup needs `spellAccountId`.",
          ko: "새 주소는 소문자로 저장하고, 예전 주소는 어떻게 쳐도 찾습니다. 직접 정확히 비교하는 코드에는 `spellAccountId`를 씁니다.",
        }),
      },
      {
        name: l.trans({ en: "A signed-out call with an idempotencyKey", ko: "로그아웃 상태의 idempotencyKey" }),
        desc: l.trans({
          en: "A second try under the same UUID gets 409 `base.error.alreadyDone`. Look up what the first did; do not send it again.",
          ko: "같은 UUID로 다시 보내면 409 `base.error.alreadyDone`을 받습니다. 다시 보내지 말고, 첫 호출의 결과를 조회합니다.",
        }),
      },
      {
        name: l.trans({ en: "A mutation with retry", ko: "retry가 있는 mutation" }),
        desc: l.trans({
          en: "Sent once without a signed-in caller. A server that calls another one passes a `jwt` or a `token` to have it retried.",
          ko: "로그아웃 상태에서는 한 번만 보냅니다. 서버가 다른 서버를 부를 때는 `jwt`나 `token`을 넘겨야 재시도합니다.",
        }),
      },
      {
        name: l.trans({ en: "A guard with a proxy list of its own", ko: "프록시 목록을 따로 둔 guard" }),
        desc: l.trans({
          en: "Ask `context.getClientIp({ proxies })`, refuse on `null`. Those proxies must set or append `X-Forwarded-For`.",
          ko: "`context.getClientIp({ proxies })`로 묻고 `null`이면 거절합니다. 그 프록시는 `X-Forwarded-For`를 새로 쓰거나 덧붙여야 합니다.",
        }),
      },
      {
        name: ".sort({ … })",
        desc: l.trans({
          en: "`{ pinned: 1, order: 1 }`, if undeclared, no longer finds an index by chance. Declare it in the filter's `sort`.",
          ko: "`{ pinned: 1, order: 1 }`처럼 선언하지 않은 정렬은 이제 우연히라도 인덱스를 타지 않습니다. filter의 `sort`에 선언합니다.",
        }),
      },
      {
        name: "{ isHidden: false }",
        desc: l.trans({
          en: 'Without a `default`, it finds only rows given the value. Take in the others with `q.empty("isHidden")`, or fill them.',
          ko: '`default`가 없는 필드라면 값을 넣은 행만 찾습니다. 나머지는 `q.empty("isHidden")`로 함께 찾거나 값을 채웁니다.',
        }),
      },
      {
        name: '{ "prices.a.b": 3 }',
        desc: l.trans({
          en: 'Refused where `prices` is a `Map` of objects and the key is `a.b`. Use `set("a.b", 3)` on the `Map`, then `save()`.',
          ko: '객체를 담은 `Map`에서 키가 `a.b`면 거절합니다. `set("a.b", 3)`으로 넣고 `save()`합니다.',
        }),
      },
      {
        name: "Memo.Zone = Mine",
        desc: l.trans({
          en: "A native or CSR app misses a member that another file writes in. Declare it in the object's own file.",
          ko: "네이티브와 CSR 앱은 다른 파일에서 붙인 멤버를 찾지 못합니다. 객체를 만드는 파일 안에서 선언합니다.",
        }),
      },
      {
        name: l.trans({ en: "A file that sets up a global", ko: "전역을 설정하는 파일" }),
        desc: l.trans({
          en: "A dayjs plugin, for one: import it where it is used. Try a native app once from a build, which shows a miss.",
          ko: "예를 들면 dayjs 플러그인입니다. 쓰는 파일마다 import합니다. 빠뜨린 곳은 네이티브 앱을 빌드해 한 번 열어 보면 드러납니다.",
        }),
      },
      {
        name: "*.ui.test.tsx",
        desc: l.trans({
          en: "A test of this name is drawn on a page now. Rename it, or run `bun add -d @happy-dom/global-registrator`.",
          ko: "이제 이 이름의 테스트는 DOM에 그립니다. 이름을 바꾸거나 `bun add -d @happy-dom/global-registrator`를 실행합니다.",
        }),
      },
      {
        name: 'cn("overflow-auto", "truncate")',
        desc: l.trans({
          en: "Both used to stay, and now only the later one does. Put the class you want at the end.",
          ko: "전에는 둘 다 남았지만 이제 뒤의 것만 남습니다. 적용할 class를 뒤에 씁니다.",
        }),
      },
      {
        name: ["rounded-sm/[5]", "shadow-sm/foo"],
        desc: l.trans({
          en: "A class whose modifier did nothing gets no CSS any more. Take the modifier off.",
          ko: "효과가 없던 modifier를 붙인 class는 이제 CSS가 생기지 않습니다. modifier를 뗍니다.",
        }),
      },
      {
        name: ["--destructive", "--info"],
        desc: l.trans({
          en: "Set alone for the dark theme, each needs its `-foreground` beside it: the default text on it is dark now.",
          ko: "다크 테마에 이것만 정했다면 `-foreground`도 함께 정합니다. 그 위의 기본 글자색이 어두워졌습니다.",
        }),
      },
      {
        name: "Tab.Menus",
        desc: l.trans({
          en: 'They wrap when they are too wide. In a scrolling box of your own, give them `className="flex-nowrap"`.',
          ko: '폭이 모자라면 줄을 바꿉니다. 직접 만든 스크롤 상자 안에서는 `className="flex-nowrap"`을 줍니다.',
        }),
      },
      {
        name: "a[href]",
        desc: l.trans({
          en: "This CSS, and `:any-link`, reach the links of a CSR app in a browser now. Narrow a rule that is not meant for them.",
          ko: "이 선택자와 `:any-link`가 이제 브라우저에서 연 CSR 앱의 링크에도 적용됩니다. 그 링크에 쓸 규칙이 아니면 선택자를 좁힙니다.",
        }),
      },
      {
        name: "renderInsight",
        desc: l.trans({
          en: "`Data.ListContainer` calls it and no longer mounts it. Move a hook in it into a component it returns.",
          ko: "`Data.ListContainer`가 컴포넌트로 마운트하지 않고 함수로 부릅니다. 안에서 쓰던 hook은 반환하는 컴포넌트로 옮깁니다.",
        }),
      },
      {
        name: "renderOption",
        desc: l.trans({
          en: "`Select` cuts off what hangs over an option's own row. Keep it inside.",
          ko: "`Select`는 옵션 행 밖으로 나온 부분을 잘라 냅니다. 행 안에 그립니다.",
        }),
      },
      {
        name: "@internal",
        desc: l.trans({
          en: "Your editor marks names only the framework needs, and a patch may change one. If you import one, open an issue.",
          ko: "프레임워크 내부용 이름이라고 에디터에 표시됩니다. 패치에서도 바뀔 수 있으니, import하고 있다면 이슈로 알려 주세요.",
        }),
      },
    ];

    const deployRows = [
      {
        name: l.trans({ en: "Open tabs", ko: "열려 있는 탭" }),
        desc: l.trans({
          en: "Those of 4.0.1 still reload over what somebody typed. Deploy at a quiet hour; from the next deploy on, a tab asks first.",
          ko: "4.0.1에서 연 탭은 이번 배포까지는 입력 중이어도 새로고침됩니다. 한가할 때 배포합니다. 다음 배포부터는 먼저 묻습니다.",
        }),
      },
      {
        name: "dist/apps/<app>/sqlite",
        desc: l.trans({
          en: "`akan build` now keeps `sqlite`, `local` and `data`, which a server run there wrote. Delete them to start empty.",
          ko: "`akan build`가 그 폴더에서 띄운 서버의 데이터(`sqlite`, `local`, `data`)를 더는 지우지 않습니다. 빈 상태로 시작하려면 직접 지웁니다.",
        }),
      },
      {
        name: "ingress.enabled: false",
        desc: l.trans({
          en: "Did nothing in your Helm values, and takes the Ingress away now. Remove the line if that Ingress serves your app.",
          ko: "Helm values에 넣어도 효과가 없었지만, 이제는 Ingress를 지웁니다. 그 Ingress로 서비스한다면 이 줄을 뺍니다.",
        }),
      },
      {
        name: "{ pinned: -1, order: 1 }",
        desc: l.trans({
          en: "The first start builds the index of such a sort anew, and SQLite waits. Start no 4.0.1 server after it: that undoes it.",
          ko: "처음 시작할 때 이런 정렬의 인덱스를 다시 만듭니다. SQLite는 끝날 때까지 기다립니다. 그 뒤에 4.0.1 서버를 띄우면 인덱스가 되돌아갑니다.",
        }),
      },
      {
        name: "prune-indexes",
        desc: l.trans({
          en: "Once no 4.0.1 server is left, run `akan migrate <app> prune-indexes`. It drops your own old index over such a sort.",
          ko: "4.0.1 서버를 모두 내린 뒤 `akan migrate <app> prune-indexes`를 실행합니다. 이런 정렬에 직접 선언했던 옛 인덱스를 지웁니다.",
        }),
      },
      {
        name: l.trans({ en: "A required field that came late", ko: "나중에 생긴 필수 필드" }),
        desc: l.trans({
          en: 'If a release ran before its migration, look for rows with `""`, `0`, `false` or `-1`: a save of 4.0.1 wrote them.',
          ko: '마이그레이션보다 릴리스가 먼저 실행됐다면 `""`, `0`, `false`, `-1`인 행을 찾습니다. 4.0.1이 저장하면서 채운 값입니다.',
        }),
      },
      {
        name: "akan migrate <app> rollback",
        desc: l.trans({
          en: "Prints words below the JSON. A script that reads the answer adds `--json`.",
          ko: "이제 JSON 아래에 설명도 출력합니다. 출력을 읽는 스크립트에는 `--json`을 붙입니다.",
        }),
      },
      {
        name: "ops.bundle.js",
        desc: l.trans({
          en: "If you copy single files out of `dist/apps/<app>`, take this one too: `main.js ops` needs it.",
          ko: "`dist/apps/<app>`에서 파일을 골라 복사한다면 이것도 복사합니다. `main.js ops`에 필요합니다.",
        }),
      },
      {
        name: l.trans({ en: "A Windows app with file names like 안내.txt", ko: "안내.txt 같은 파일이 든 Windows 앱" }),
        desc: l.trans({
          en: "Publish one release without such names first. On a PC of another language, the update to them fails until then.",
          ko: "그런 이름이 없는 릴리스를 먼저 한 번 배포합니다. 그 전에는 시스템 언어가 다른 PC에서 업데이트가 실패합니다.",
        }),
      },
    ];

    const changedRows = [
      {
        name: ["40P01", "40001"],
        desc: l.trans({
          en: '`DatabaseUnavailableError.is(error, "databaseConflict")`, whose `cause` it is. A single write is sent again.',
          ko: '`DatabaseUnavailableError.is(error, "databaseConflict")`를 씁니다. 드라이버의 에러는 `cause`입니다. 쓰기 하나는 서버가 다시 보냅니다.',
        }),
      },
      {
        name: "DatabaseUnavailableErrorCode",
        desc: l.trans({
          en: "Has `databaseConflict` too: a `switch` that covers every code gains the case.",
          ko: "`databaseConflict`가 더해졌습니다. 모든 코드를 다루는 `switch`에 추가합니다.",
        }),
      },
      {
        name: "bun check",
        desc: l.trans({
          en: "Typechecks first now, in about a second. What it refuses and `tsc` lets pass is a warning.",
          ko: "이제 1초쯤 걸리는 `bun check`가 먼저 검사합니다. `tsc`는 통과하고 여기서만 걸리는 것은 경고로 나옵니다.",
        }),
      },
      {
        name: '"akan": { "typechecker": "tsc" }',
        desc: l.trans({
          en: 'In the root `package.json`, keeps `tsc` alone. `"bun"` takes `bun check` alone, as new workspaces do.',
          ko: '루트 `package.json`에 두면 `tsc`로만 검사합니다. `"bun"`이면 새 워크스페이스처럼 `bun check`로만 검사합니다.',
        }),
      },
      {
        name: l.trans({ en: "An endpoint with cache", ko: "cache를 쓰는 엔드포인트" }),
        desc: l.trans({
          en: "Runs again after the update. A 4.0.2 server beside the new one does too, and logs `Cache read failed` each time.",
          ko: "업데이트 뒤 한 번 다시 실행됩니다. 함께 도는 4.0.2 서버도 매번 `Cache read failed`를 남기고 다시 실행합니다.",
        }),
      },
      {
        name: l.trans({ en: "A server on SQLite", ko: "SQLite를 쓰는 서버" }),
        desc: l.trans({
          en: "Its `-wal` file grows to about 50 MB, where it was 4. Leave room for it on the disk, and never delete it.",
          ko: "`-wal` 파일이 4MB 대신 50MB쯤까지 커집니다. 디스크에 자리를 남겨 두고, 이 파일은 지우지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "Scrollbars in Firefox", ko: "Firefox의 스크롤바" }),
        desc: l.trans({
          en: "Hidden, as in Chrome. Where you show one with `::-webkit-scrollbar`, add `scrollbar-width: auto`.",
          ko: "Chrome처럼 숨깁니다. `::-webkit-scrollbar`로 보여 주던 곳에는 `scrollbar-width: auto`를 더합니다.",
        }),
      },
      {
        name: '{ "span.from": { $gte: day } }',
        desc: l.trans({
          en: "A filter with a MongoDB operator found no row on such a path. Now it fails and names the right one: `q.gte(day)`.",
          ko: "이런 경로에 MongoDB 연산자를 쓴 필터는 아무 행도 찾지 못했습니다. 이제 실패하면서 `q.gte(day)`처럼 쓸 연산자를 알려 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "A required date left out of a value object", ko: "값 객체에서 빠진 필수 날짜" }),
        desc: l.trans({
          en: "Stored as `-1` as before; the log now names the field, and a later version refuses it. Find old ones by `dayjs(-1)`.",
          ko: "전처럼 `-1`로 저장하고 이제 로그가 필드를 알려 줍니다. 이후 버전에서는 거부합니다. 이미 저장된 행은 `dayjs(-1)`로 찾습니다.",
        }),
      },
      {
        name: ["{ tags: q.eq(tag) }", "{ tags: q.ne(tag) }"],
        desc: l.trans({
          en: "On a list, `q.eq` matches no row and `q.ne` every row, as before. The log names it; a later version refuses it.",
          ko: "배열 필드에서 `q.eq`는 아무 행도, `q.ne`는 모든 행을 찾습니다. 전과 같지만 로그가 알려 주고, 이후 버전에서는 거부합니다.",
        }),
      },
      {
        name: l.trans({ en: "A String field that became [String]", ko: "String에서 [String]으로 바꾼 필드" }),
        desc: l.trans({
          en: "Its old rows count as lists of one, with no migration. `q.eq(tag)` finds them no more: ask with `q.has(tag)`.",
          ko: "예전 행의 값 하나를 리스트로 다뤄 마이그레이션이 필요 없습니다. `q.eq(tag)`는 더는 찾지 못하니 `q.has(tag)`를 씁니다.",
        }),
      },
      {
        name: l.trans({ en: "An index on a list, on SQLite", ko: "SQLite에서 리스트에 건 인덱스" }),
        desc: l.trans({
          en: "The first start adds the rows it left out, behind the requests: 13 s for a million rows, minutes at worst.",
          ko: "처음 시작할 때 빠져 있던 행을 뒤에서 채웁니다. 100만 행에 13초, 길면 몇 분 걸립니다.",
        }),
      },
      {
        name: l.trans({ en: "A required date in a new form", ko: "새 폼의 필수 날짜" }),
        desc: l.trans({
          en: "Starts empty, and the form waits for it. With no field on screen it is saved as before, and the console names it.",
          ko: "빈 칸으로 시작하고, 고를 때까지 폼을 저장할 수 없습니다. 화면에 필드가 없으면 전처럼 저장되고 콘솔이 알려 줍니다.",
        }),
      },
    ];

    const nextRows = [
      {
        name: l.trans({ en: "Any app with libs/util", ko: "libs/util이 있는 앱" }),
        desc: l.trans({
          en: "`akan update-library util`, then `akan update-library shared`. Until then `akan verify` fails on the push token's type.",
          ko: "`akan update-library util`, `akan update-library shared`를 차례로 실행합니다. 둘 다 올리기 전에는 `akan verify`가 푸시 토큰의 타입에서 실패합니다.",
        }),
      },
      {
        name: l.trans({ en: "A PushToken in a type of your own", ko: "직접 만든 타입에 담은 PushToken" }),
        desc: l.trans({
          en: "It can be a desktop's now: add the provider `akan` and the platforms `macos`, `windows` and `linux` to your type.",
          ko: "이제 데스크톱의 토큰일 수도 있습니다. 내 타입에 provider `akan`과 플랫폼 `macos`, `windows`, `linux`를 더합니다.",
        }),
      },
      {
        name: l.trans({ en: "A global shortcut of one key", ko: "키 하나로 된 전역 단축키" }),
        desc: l.trans({
          en: "Add `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`: `onShortcut` and `register` refuse `K` and `Shift+K`. `F1` to `F20` stay.",
          ko: "`CmdOrCtrl`, `Cmd`, `Ctrl`, `Alt` 중 하나를 더합니다. `onShortcut`과 `register`가 `K`와 `Shift+K`를 거절합니다. `F1`~`F20`은 그대로입니다.",
        }),
      },
      {
        name: "fetch.add<Model>Files",
        desc: l.trans({
          en: '`fetch.uploadFiles(fileList, "<model>", parentId?)`. A `libs/shared` older than 4.0.1 calls it too: update it as well.',
          ko: '`fetch.uploadFiles(fileList, "<model>", parentId?)`를 씁니다. 4.0.1보다 오래된 `libs/shared`도 부르니 함께 올립니다.',
        }),
      },
      {
        name: l.trans({ en: "Dates in a value built with its class", ko: "클래스로 만든 값 객체의 날짜" }),
        desc: l.trans({
          en: "`new cnst.Span({ from })` lost them: find `dayjs(-1)`. In a `Map` the row has no date, the app shows the end of 1969.",
          ko: "`new cnst.Span({ from })`이 잃은 날짜는 `dayjs(-1)`로 찾습니다. `Map`에서는 행에 날짜가 없고 앱에는 1969년 말로 보입니다.",
        }),
      },
      {
        name: l.trans({ en: "A form over a Map of value objects", ko: "값 객체의 Map을 고치는 폼" }),
        desc: l.trans({
          en: "Writes a changed `Map` whole: a `field.hidden` in its objects becomes `null`. Change it in a service method.",
          ko: "바뀐 `Map`을 통째로 씁니다. 그 안의 `field.hidden`은 `null`이 되니 서비스 메서드에서 고칩니다.",
        }),
      },
      {
        name: "removeMany({ tags: q.ne(tag) })",
        desc: l.trans({
          en: "Refused: it removed rows with the tag too. Write `q.not({ tags: q.has(tag) })`. Also `removeOne` and `purgeMany`.",
          ko: "그 태그가 있는 행까지 지우던 조건이라 거부합니다. `q.not({ tags: q.has(tag) })`로 씁니다. `removeOne`, `purgeMany`도 같습니다.",
        }),
      },
      {
        name: l.trans({ en: "An endpoint with no .exec()", ko: ".exec()가 없는 엔드포인트" }),
        desc: l.trans({
          en: "The server no longer starts; it only warned. `akan verify` names it. A `pubsub` may still go without one.",
          ko: "경고만 하던 서버가 이제 시작하지 않습니다. `akan verify`가 이름을 알려 줍니다. `pubsub`에는 없어도 됩니다.",
        }),
      },
      {
        name: l.trans({ en: "A Map in a job's argument", ko: "작업 인자 안의 Map" }),
        desc: l.trans({
          en: 'It arrived empty. The handler gets a real `Map` with its entries: `counts.get("tea")`, not `counts["tea"]`.',
          ko: '지금까지는 빈 채로 왔습니다. 이제 핸들러가 항목이 든 진짜 `Map`을 받습니다. `counts["tea"]`가 아니라 `counts.get("tea")`입니다.',
        }),
      },
      {
        name: "byArrayField",
        desc: l.trans({
          en: 'The key of its loader is one element, as it always matched: `load("poetry")`, not `load(["poetry"])`.',
          ko: '로더의 키는 늘 비교하던 대로 요소 하나입니다. `load(["poetry"])`가 아니라 `load("poetry")`입니다.',
        }),
      },
      {
        name: l.trans({ en: "A write that gives a date field no date", ko: "날짜 필드에 날짜가 아닌 값을 쓰는 코드" }),
        desc: l.trans({
          en: "Fails with a 400 that names the place, like `spans.2.from`. Give a date, its milliseconds or a text that names it.",
          ko: "`spans.2.from`처럼 위치를 알려 주는 400으로 실패합니다. 날짜, 밀리초, 날짜를 나타내는 문자열 중 하나를 넘깁니다.",
        }),
      },
      {
        name: l.trans({ en: "A secret field read from latestPer", ko: "latestPer에서 읽던 secret 필드" }),
        desc: l.trans({
          en: "`latestPer` answers the fields that `find` answers. Read the field with `find(query, { select: { token: true } })`.",
          ko: "`latestPer`는 `find`가 답하는 필드를 답합니다. 그 필드는 `find(query, { select: { token: true } })`로 읽습니다.",
        }),
      },
      {
        name: l.trans({ en: "Code that repairs router.getFullPath()", ko: "router.getFullPath() 값을 고쳐 쓰는 코드" }),
        desc: l.trans({
          en: "Take the repair out. The value has one slash at its start and between its parts now, like `/en/docs/7`.",
          ko: "고치는 부분을 지웁니다. 이제 값이 `/en/docs/7`처럼 슬래시 하나로 시작하고 사이에도 하나씩만 들어갑니다.",
        }),
      },
      {
        name: l.trans({ en: "A phone app with the print or http plugin", ko: "print나 http 플러그인을 넣은 폰 앱" }),
        desc: l.trans({
          en: "Send a new build to the stores. Until people install it, their app takes no web update made with 4.0.3.",
          ko: "스토어에 새 빌드를 올립니다. 그 빌드를 설치하기 전에는 4.0.3으로 만든 웹 업데이트를 받지 않습니다.",
        }),
      },
    ];

    const besideRows = [
      {
        name: l.trans({ en: "A live page on a 4.0.2 server", ko: "4.0.2 서버에 열려 있는 실시간 페이지" }),
        desc: l.trans({
          en: "May keep an old value where two writes overlap, as before. That ends with the last old server.",
          ko: "쓰기 둘이 겹치면 전처럼 옛 값이 남을 수 있습니다. 마지막 4.0.2 서버를 내리면 사라집니다.",
        }),
      },
      {
        name: l.trans({ en: "An index over a key of a Map, on Postgres", ko: "Postgres에서 Map의 키에 건 인덱스" }),
        desc: l.trans({
          en: "Built anew at the first start, and by each start of either version while both run.",
          ko: "처음 시작할 때 새로 만들고, 두 버전이 함께 도는 동안에는 어느 쪽이든 시작할 때마다 다시 만듭니다.",
        }),
      },
      {
        name: l.trans({ en: "A load balancer of your own", ko: "직접 둔 로드 밸런서" }),
        desc: l.trans({
          en: "Keep a visitor on one server with a cookie this once. From 4.0.3 on, servers give out each other's scripts.",
          ko: "이번에는 쿠키로 방문자마다 서버 하나에 붙여 둡니다. 4.0.3부터는 서버가 서로의 스크립트도 내줍니다.",
        }),
      },
      {
        name: l.trans({ en: "A job 4.0.2 queued with a Map", ko: "4.0.2가 Map을 담아 넣은 작업" }),
        desc: l.trans({
          en: "Its `Map` is empty on the new server too. Queue it again if it needs the entries.",
          ko: "새 서버에서도 `Map`이 비어 있습니다. 항목이 필요하면 다시 넣습니다.",
        }),
      },
      {
        name: "st.do.sendFileInParts",
        desc: l.trans({
          en: "Call it once every server runs 4.0.3. An older one does not know the parts of a file.",
          ko: "모든 서버가 4.0.3이 된 뒤에 부릅니다. 이전 서버는 나뉜 파일을 모릅니다.",
        }),
      },
      {
        name: l.trans({ en: "A desktop app with push", ko: "푸시를 받는 데스크톱 앱" }),
        desc: l.trans({
          en: "Release it after the servers. 4.0.2 refuses its token and sends it nothing.",
          ko: "서버를 먼저 올리고 출시합니다. 4.0.2는 그 토큰을 거절하고 아무것도 보내지 않습니다.",
        }),
      },
    ];

    const noticedRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "A default function of a field", ko: "필드의 default 함수" }),
        desc: l.trans({
          en: "`new<Model>()`, `reset<Model>()` and the blank form after a save run it anew. A default your app gave stays.",
          ko: "`new<Model>()`, `reset<Model>()`, 저장 뒤의 빈 폼에서도 다시 실행됩니다. 앱이 직접 준 기본값은 그대로입니다.",
        }),
      },
      {
        name: l.trans({ en: "Model.New and Load.Edit", ko: "Model.New와 Load.Edit" }),
        desc: l.trans({
          en: "They ran such a function anew already, but not for a date. Now a date is of the moment the form opens too.",
          ko: "이 둘은 전에도 다시 실행했지만 날짜만은 예외였습니다. 이제 날짜도 폼을 여는 순간의 값입니다.",
        }),
      },
      {
        name: l.trans({ en: "Styles that were missing", ko: "빠져 있던 스타일" }),
        desc: l.trans({
          en: "A selector of two attributes in code could cost an app its `md:`, `hover:` and `dark:` rules. They are back.",
          ko: "코드에 속성 두 개를 이은 선택자가 있으면 `md:`, `hover:`, `dark:` 규칙이 빠지기도 했습니다. 이제 다시 적용됩니다.",
        }),
      },
      {
        name: "no-clock-in-store-state",
        desc: l.trans({
          en: "A new lint warning. The four of `summary.store.ts` in `libs/shared` are ours to mend: leave them.",
          ko: "새 린트 경고입니다. `libs/shared`의 `summary.store.ts`에서 나오는 네 개는 저희가 고칠 것이니 그대로 두세요.",
        }),
      },
    ];

    const newlyRefusedRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "An onError with a second parameter", ko: "매개변수가 둘인 onError" }),
        desc: l.trans({
          en: "It now gets the text's values as a second argument. If yours takes something else there, pass `(key) => notify(key)`.",
          ko: "이제 두 번째 인자로 문구에 들어갈 값을 받습니다. 직접 만든 함수의 두 번째 매개변수가 다른 뜻이면 `(key) => notify(key)`로 감싸세요.",
        }),
      },
      {
        name: l.trans({ en: "Scripts that call scaffold commands", ko: "생성 명령을 부르는 스크립트" }),
        desc: l.trans({
          en: "`akan add-field` and the others end with exit code 1 when they refuse. They ended with 0.",
          ko: "`akan add-field` 같은 명령이 거절하면 이제 종료 코드 1로 끝납니다. 전에는 0이었습니다.",
        }),
      },
      {
        name: l.trans({ en: "A field called set, save or refresh", ko: "이름이 set, save, refresh인 필드" }),
        desc: l.trans({
          en: "Its model could hardly be read or saved. The server now names it as it starts: rename the field.",
          ko: "이런 필드가 있는 모델은 읽고 저장하는 일이 대부분 실패했습니다. 이제 서버가 시작할 때 알려 주니 이름을 바꾸세요.",
        }),
      },
      {
        name: l.trans({ en: "A list that answers 404", ko: "404로 답하는 목록" }),
        desc: l.trans({
          en: "The server's log and `details.heldBy` name the row whose required relation lost its target.",
          ko: "필수 관계의 대상이 지워진 행이 어느 것인지 서버 로그와 `details.heldBy`가 알려 줍니다.",
        }),
      },
    ];
    const ownMethodRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "Your own remove<Model>Many on a service", ko: "service에 직접 만든 remove<Model>Many" }),
        desc: l.trans({
          en: "It fails the typecheck: `remove<Model>Many(ids)` is generated now. Rename yours; it runs until then.",
          ko: "`remove<Model>Many(ids)`가 생성되므로 typecheck가 실패합니다. 이름을 바꾸세요. 그때까지는 그대로 동작합니다.",
        }),
      },
      {
        name: l.trans({ en: "A save a transaction did not await", ko: "transaction이 await하지 않은 저장" }),
        desc: l.trans({
          en: "Once the transaction throws, it is refused with `transactionUndone`. Record a failure in the caller's `catch`.",
          ko: "transaction이 에러를 던진 뒤에는 `transactionUndone`으로 거부됩니다. 실패 기록은 호출한 쪽의 `catch`에서 저장하세요.",
        }),
      },
      {
        name: l.trans({ en: "Uploaded files and search engines", ko: "업로드한 파일과 검색 엔진" }),
        desc: l.trans({
          en: "The default `robots.txt` lets them read these files. To keep them closed, put your own in `public/`.",
          ko: "기본 `robots.txt`가 이제 이 파일들을 읽게 합니다. 막으려면 `public/`에 직접 만든 `robots.txt`를 넣으세요.",
        }),
      },
      {
        name: l.trans({ en: "A second akan start of one app", ko: "같은 앱을 두 번 akan start" }),
        desc: l.trans({
          en: "It ends with exit code 4 and names the address the app runs at, on another port too.",
          ko: "포트가 달라도 종료 코드 4로 끝나고, 앱이 이미 실행 중인 주소를 알려 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "A chat component that reads a tool's error", ko: "도구의 error를 읽는 채팅 컴포넌트" }),
        desc: l.trans({
          en: "`toolResults[].error` holds the sentence now, not the dictionary key. To tell failures apart, read `code`.",
          ko: "`toolResults[].error`에 이제 사전 키가 아니라 문장이 들어 있습니다. 실패를 구분하려면 `code`를 읽으세요.",
        }),
      },
      {
        name: l.trans({ en: "A page that signs somebody in as it is drawn", ko: "그려지면서 로그인하는 페이지" }),
        desc: l.trans({
          en: "In an app it runs again if somebody else was signed in, and its other writes with it. Sign in on a press instead.",
          ko: "앱에서 다른 사람이 로그인해 있었으면 한 번 더 실행되고, 다른 쓰기도 다시 보냅니다. 로그인은 버튼을 누를 때 하세요.",
        }),
      },
      {
        name: l.trans({ en: "An app that lists its cookies", ko: "쿠키 목록을 알리는 앱" }),
        desc: l.trans({
          en: "A sign-out writes `akan.sign-outs.<app>`: a number, kept until the browser is closed. Add it to your list.",
          ko: "로그아웃하면 `akan.sign-outs.<app>`에 숫자를 적고 브라우저를 닫을 때까지 둡니다. 목록에 추가하세요.",
        }),
      },
    ];
    const emptiedFormRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "An open form at a sign-out", ko: "로그아웃할 때 열려 있던 폼" }),
        desc: l.trans({
          en: "It goes back to what it opened with, and a dialog closes. So it does when another person signs in.",
          ko: "처음 열었을 때의 값으로 돌아가고, 다이얼로그는 닫힙니다. 다른 사람으로 로그인할 때도 같습니다.",
        }),
      },
      {
        name: l.trans({
          en: "Your own resetAuth() after a session ended",
          ko: "세션이 끝난 뒤 직접 부르는 resetAuth()",
        }),
        desc: l.trans({
          en: "It empties open forms too. `resetAuth({ sessionEnded: true })` keeps them for the same person coming back.",
          ko: "열린 폼도 비웁니다. 같은 사람이 돌아올 때까지 남기려면 `resetAuth({ sessionEnded: true })`를 쓰세요.",
        }),
      },
      {
        name: l.trans({ en: "Visitors whose token has an id", ko: "token에 id가 있는 방문자" }),
        desc: l.trans({
          en: "Their form is emptied as they sign in. To keep the words, read the form before `setAuth` and set it again after.",
          ko: "로그인할 때 폼이 비워집니다. 쓰던 글을 남기려면 `setAuth` 전에 폼을 읽어 두었다가 다시 넣으세요.",
        }),
      },
      {
        name: l.trans({ en: "A tool whose confirm gives no words", ko: "confirm이 빈 문자열을 주는 도구" }),
        desc: l.trans({
          en: "The in-page assistant asks its plain question now. To run the tool without asking, give `false`.",
          ko: "이제 페이지 안 어시스턴트가 기본 문구로 묻습니다. 묻지 않고 실행하려면 `false`를 주세요.",
        }),
      },
      {
        name: l.trans({ en: "Uploads in your tests", ko: "테스트 속 업로드" }),
        desc: l.trans({
          en: "A page sends files by `XMLHttpRequest` now. A test or a wrapper that replaces `fetch` no longer sees them.",
          ko: "이제 페이지는 파일을 `XMLHttpRequest`로 보냅니다. `fetch`를 바꿔 끼운 테스트나 래퍼에는 보이지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "Uploads to another origin", ko: "다른 origin으로 보내는 업로드" }),
        desc: l.trans({
          en: "The browser asks that server first with a CORS preflight, also where the call carries no token.",
          ko: "token이 없는 호출이라도 브라우저가 먼저 CORS preflight로 그 서버에 물어봅니다.",
        }),
      },
      {
        name: l.trans({ en: "The ends of a pager", ko: "페이지 이동 버튼의 양 끝" }),
        desc: l.trans({
          en: "`Pagination` and `Data.RefPicker` mark them `aria-disabled`, no longer `disabled`, so the focus stays there.",
          ko: "`Pagination`과 `Data.RefPicker`가 `disabled` 대신 `aria-disabled`로 표시해 초점이 그대로 남습니다.",
        }),
      },
      {
        name: l.trans({ en: "A list on a page that is no more", ko: "없어진 페이지에 있던 목록" }),
        desc: l.trans({
          en: "A refresh shows the last page there is. To stay on a page, name it in the refresh, as `{ page: 5 }`.",
          ko: "새로 고치면 남아 있는 마지막 페이지를 보여 줍니다. 그대로 두려면 `{ page: 5 }`처럼 페이지를 넘기세요.",
        }),
      },
      {
        name: l.trans({ en: "A page form with onSubmit reset", ko: "onSubmit이 reset인 페이지 폼" }),
        desc: l.trans({
          en: "It opens again after a save. Leave `onSubmit` out and the form goes away then, as it did before.",
          ko: "저장한 뒤 다시 열립니다. `onSubmit`을 빼면 전처럼 저장 뒤에 폼이 사라집니다.",
        }),
      },
      {
        name: l.trans({
          en: "A page form beside a dialog of its model",
          ko: "같은 모델의 다이얼로그가 있는 페이지 폼",
        }),
        desc: l.trans({
          en: "The page shows its own form as it opens. `Model.Edit` opens when pressed; `Model.New` is off while that form is open.",
          ko: "페이지가 열리면 페이지의 폼이 보입니다. `Model.Edit`은 누르면 열리고, `Model.New`는 그 폼이 열려 있는 동안 꺼져 있습니다.",
        }),
      },
    ];
    const strictArgumentRows = [
      {
        name: l.trans({ en: "A number another program sends", ko: "다른 프로그램이 보낸 숫자" }),
        desc: l.trans({
          en: '`""`, `[]` and `true` are a 400 for an `Int` or a `Float`. They were stored as `0` and `1`.',
          ko: '`Int`와 `Float`에 온 `""`, `[]`, `true`는 400입니다. 전에는 `0`과 `1`로 저장됐습니다.',
        }),
      },
      {
        name: l.trans({ en: "A text or a list it sends", ko: "보낸 글자와 배열" }),
        desc: l.trans({
          en: "A list or an object is a 400 for a `String`. So is an empty place in a list, as in `[1, null]`.",
          ko: "`String`에 온 배열과 객체는 400입니다. `[1, null]`처럼 배열에 빈자리가 있어도 400입니다.",
        }),
      },
      {
        name: l.trans({ en: "Who still sends them", ko: "아직 보내는 곳" }),
        desc: l.trans({
          en: "Search the log for `invalidArgument`, and for an agent `Invalid argument`. The line names endpoint and argument.",
          ko: "로그에서 `invalidArgument`를, 에이전트라면 `Invalid argument`를 찾으세요. endpoint와 인자가 적혀 있습니다.",
        }),
      },
      {
        name: l.trans({ en: "A sender you cannot change", ko: "고칠 수 없는 발신자" }),
        desc: l.trans({
          en: 'Declare the argument a `String`: it takes `""`, and `5` as `"5"`. `Any` takes the `[]` of PHP as well.',
          ko: '인자를 `String`으로 선언하면 `""`도, `5`도 `"5"`로 받습니다. PHP가 보내는 `[]`는 `Any`가 받습니다.',
        }),
      },
      {
        name: l.trans({ en: "A box left empty", ko: "비워 둔 입력란" }),
        desc: l.trans({
          en: "`?minPrice=` reaches `exec` as `null`, where a number was `0`. So it is in a form with a file.",
          ko: "`?minPrice=`는 `exec`에 `null`로 옵니다. 전에는 숫자면 `0`이었습니다. 파일이 든 폼도 같습니다.",
        }),
      },
    ];
    const keptPlaceRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "A switch of language", ko: "언어 전환" }),
        desc: l.trans({
          en: "The page stays where it is scrolled to. `router.setLang` and `SelectLanguage` took it to the top before.",
          ko: "보던 위치가 그대로 남습니다. 전에는 `router.setLang`과 `SelectLanguage`가 페이지를 맨 위로 올렸습니다.",
        }),
      },
      {
        name: l.trans({ en: "The language of a first visit", ko: "첫 방문의 언어" }),
        desc: l.trans({
          en: "A reader in Taiwan gets `zhCht`, a phone in Brazilian Portuguese `pt-BR`. Both got the default language.",
          ko: "대만 방문자는 `zhCht`, 브라질 포르투갈어 폰은 `pt-BR`로 열립니다. 전에는 기본 언어로 열렸습니다.",
        }),
      },
      {
        name: l.trans({ en: "hreflang and the sitemap", ko: "hreflang과 사이트맵" }),
        desc: l.trans({
          en: "They name `zhChs` and `zhCht` as `zh-Hans` and `zh-Hant`. The addresses stay the same.",
          ko: "`zhChs`와 `zhCht`를 `zh-Hans`와 `zh-Hant`로 적습니다. 주소는 그대로입니다.",
        }),
      },
      {
        name: l.trans({ en: "Enums in an admin list", ko: "관리 목록의 enum" }),
        desc: l.trans({
          en: "`Data.TableList` and `Data.CardList` show the label of the dictionary. An export still writes the value.",
          ko: "`Data.TableList`와 `Data.CardList`가 dictionary의 이름을 보여 줍니다. 내보낸 파일에는 값이 그대로 적힙니다.",
        }),
      },
      {
        name: l.trans({ en: "An insight with $sum: 1 and a condition", ko: "$sum: 1과 조건을 함께 쓴 insight" }),
        desc: l.trans({
          en: "It counts the rows that match. It counted every row before, so the number can get smaller.",
          ko: "조건에 맞는 행만 셉니다. 전에는 모든 행을 셌으므로 숫자가 작아질 수 있습니다.",
        }),
      },
      {
        name: l.trans({ en: "bulkWrite on Postgres", ko: "Postgres의 bulkWrite" }),
        desc: l.trans({
          en: "It locks the rows it names in the order of their ids. Write them in that order in your own transactions too.",
          ko: "`id`로 지정한 행을 id 순서로 잠급니다. 직접 만든 트랜잭션에서도 같은 순서로 쓰세요.",
        }),
      },
      {
        name: l.trans({ en: "A unique index over removedAt", ko: "removedAt이 들어간 unique 인덱스" }),
        desc: l.trans({
          en: "The server warns at boot, since such an index refuses no duplicate, and names the one to declare instead.",
          ko: "중복을 막지 못하는 인덱스이므로 서버가 켜질 때 경고하고, 대신 선언할 인덱스를 알려 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "Words typed while a save runs", ko: "저장하는 동안 입력한 글" }),
        desc: l.trans({
          en: "They stay as a draft of that record and are there at its next edit. `draft={false}` keeps none.",
          ko: "그 레코드의 초안으로 남아 다음에 수정할 때 다시 보입니다. `draft={false}`이면 남지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "The handlers of a save button", ko: "저장 버튼의 핸들러" }),
        desc: l.trans({
          en: "A press runs the `onSubmit` the page gives now. It ran the one from when the form was opened.",
          ko: "누르는 순간 페이지가 넘기고 있는 `onSubmit`을 부릅니다. 전에는 폼을 열 때의 것을 불렀습니다.",
        }),
      },
      {
        name: l.trans({ en: "A live list left open", ko: "켜 둔 실시간 목록" }),
        desc: l.trans({
          en: "At its top, 500 new rows take it back to those loaded. `st.use.<model>List()` sees the others go.",
          ko: "맨 위에 있는 동안 새 행이 500개 들어오면 불러온 만큼만 남깁니다. `st.use.<model>List()`에서도 빠집니다.",
        }),
      },
      {
        name: l.trans({ en: "A resolveField with .with(…) in a live list", ko: "실시간 목록의 .with(…) resolveField" }),
        desc: l.trans({
          en: "Since 4.0.9 an edit of it shows seconds later. `perReader` names the rows that differ by reader; others show at once.",
          ko: "4.0.9부터 고친 값이 몇 초 늦게 보입니다. 읽는 사람마다 다른 행을 `perReader`로 밝히면 나머지는 바로 보입니다.",
        }),
      },
      {
        name: l.trans({ en: "setErrorReporter", ko: "setErrorReporter" }),
        desc: l.trans({
          en: "It hears no more of a record that is gone where `Load.*` shows the notice. The log has one `warn` line.",
          ko: "`Load.*`가 안내를 보여 주는 없는 레코드는 더는 전달되지 않습니다. 로그에 `warn` 한 줄이 남습니다.",
        }),
      },
      {
        name: l.trans({ en: "A job that is tried again", ko: "다시 시도하는 job" }),
        desc: l.trans({
          en: "Its failed run is a `warn` in the log, once a minute for each `process`. Only the last failure was logged before.",
          ko: "실패한 실행이 `process`마다 1분에 한 번 `warn`으로 남습니다. 전에는 마지막 실패만 로그에 남았습니다.",
        }),
      },
    ];
    const readRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "Indexes left by 4.0.0", ko: "4.0.0이 남긴 인덱스" }),
        desc: l.trans({
          en: "Lists of a table that still has one gain no speed. `akan migrate <app> prune-indexes` drops them.",
          ko: "남아 있는 테이블의 목록은 빨라지지 않습니다. `akan migrate <app> prune-indexes`로 지웁니다.",
        }),
      },
      {
        name: l.trans({
          en: "q.eq on a list field in an index's where",
          ko: "인덱스 where에서 목록 필드에 쓴 q.eq",
        }),
        desc: l.trans({
          en: "Such an index holds no row, and hid rows from a filter. It is left aside now, so remove it.",
          ko: "이런 인덱스에는 행이 없어서 필터 결과가 비었습니다. 이제 쓰지 않으니 지우세요.",
        }),
      },
      {
        name: l.trans({ en: "RecentTime just after midnight", ko: "자정 직후의 RecentTime" }),
        desc: l.trans({
          en: 'With a `relative` of your own it says "3 minutes ago", where it said "yesterday".',
          ko: '`relative`를 넣은 경우 "어제"라고 하던 것을 이제 "3분 전"이라고 합니다.',
        }),
      },
    ];
    const seedRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "A date in partial or edit", ko: "partial이나 edit에 넣은 날짜" }),
        desc: l.trans({
          en: "It was dropped until now. From now on the form opens on it.",
          ko: "지금까지는 버려졌습니다. 이제 폼이 그 날짜로 열립니다.",
        }),
      },
      {
        name: l.trans({ en: "The present time in a seed", ko: "첫 값에 넣은 지금 시각" }),
        desc: l.trans({
          en: "`partial={{ at: dayjs() }}` gives the moment the page was drawn. Use the field's `default` function.",
          ko: "`partial={{ at: dayjs() }}`는 페이지를 그린 시각을 넣습니다. 필드의 `default` 함수를 쓰세요.",
        }),
      },
      {
        name: l.trans({ en: "A day given as text", ko: "글자로 넣은 날짜" }),
        desc: l.trans({
          en: '`"2026-03-15"` is midnight in UTC, which is 14 March in New York.',
          ko: '`"2026-03-15"`는 UTC 자정입니다. 뉴욕에서는 3월 14일입니다.',
        }),
      },
    ];
    const liveRows = [
      {
        name: l.trans({ en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" }),
        desc: l.trans({
          en: "`akan update` calls them older. The commands it names change only the version noted in their `package.json`.",
          ko: "`akan update`가 이전 버전이라고 알려 줍니다. 거기 나온 명령은 `package.json`에 적힌 버전만 바꿉니다.",
        }),
      },
      {
        name: l.trans({ en: "The function of a live slice", ko: "live slice의 함수" }),
        desc: l.trans({
          en: "It can run more than once for one subscribe, as its guards do. Let it read and decide, and write nothing.",
          ko: "가드처럼 구독 한 번에 여러 번 실행될 수 있습니다. 읽고 판단하기만 하고, 아무것도 저장하지 마세요.",
        }),
      },
      {
        name: l.trans({ en: "The present time in its query", ko: "그 쿼리에 넣은 지금 시각" }),
        desc: l.trans({
          en: "It makes another query each time. A page can then join its room anew and read the list again.",
          ko: "만들 때마다 다른 쿼리가 됩니다. 그러면 페이지가 room에 새로 들어가 목록을 다시 읽을 수 있습니다.",
        }),
      },
      {
        name: l.trans({ en: "Code that revives a live list", ko: "멈춘 실시간 목록을 되살리던 코드" }),
        desc: l.trans({
          en: "`connect({ fresh: true })` after a renewed token can go, and a timer that joins again after a server error.",
          ko: "토큰을 갱신한 뒤의 `connect({ fresh: true })`나, 서버 오류 뒤에 다시 구독하던 타이머는 이제 지워도 됩니다.",
        }),
      },
      {
        name: l.trans({ en: "The deploy of 4.0.5 itself", ko: "4.0.5를 배포할 때" }),
        desc: l.trans({
          en: "A server of 4.0.4 can still answer 404 for a new script in a page's first second. The next deploy is free of it.",
          ko: "4.0.4 서버는 새 버전의 스크립트에 아직 404로 답할 수 있습니다. 다음 배포부터는 이 문제가 없습니다.",
        }),
      },
    ];

    const verifyRows = [
      {
        name: "akan lint-all",
        desc: l.trans({
          en: "Every app and library lints clean under the new rules.",
          ko: "모든 앱과 라이브러리가 새 rule에서 lint를 통과하는지 봅니다.",
        }),
      },
      {
        name: "akan verify <app-or-lib>",
        desc: l.trans({
          en: "Syncs, lints with the typed rules, typechecks and builds. Run it until it prints `verify ok`.",
          ko: "sync, 타입 rule을 포함한 lint, typecheck, build를 실행합니다. `verify ok`가 나올 때까지 돌립니다.",
        }),
      },
      {
        name: "akan doctor",
        desc: l.trans({
          en: "Names `akan repair lint` while a `biome.json`, the dependency or a Biome hook is left.",
          ko: "`biome.json`, Biome 의존성, Biome 훅이 남아 있으면 `akan repair lint`를 안내합니다.",
        }),
      },
      {
        name: "akan test <app-or-lib>",
        desc: l.trans({
          en: "The suite still passes on Bun 1.5.",
          ko: "테스트가 Bun 1.5에서도 통과하는지 봅니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="upgrade" title={l.trans({ en: "Upgrade from 3.5 to 4.0", ko: "3.5에서 4.0으로 업그레이드" })}>
          <Docs.Title>{l.trans({ en: "Upgrade from 3.5 to 4.0", ko: "3.5에서 4.0으로 업그레이드" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "4.0 moves the toolchain onto Bun 1.5: Bun lints and formats, and Biome leaves. It also removes the names earlier releases deprecated. Coming from 3.5, follow this page to its end, but of the Terminal blocks run only the one in Upgrade Steps.",
                ko: "4.0은 툴체인을 Bun 1.5로 옮깁니다. lint와 포맷을 Bun이 맡고 Biome은 빠집니다. 이전 릴리스에서 deprecated된 이름도 지워집니다. 3.5에서 올린다면 이 페이지를 끝까지 따라가되, 터미널 명령은 업그레이드 순서의 것만 실행합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "Already on 4.0? Go to the section of your version, run its commands once, and take in what the sections after it list:",
                ko: "이미 4.0을 쓰고 있다면 지금 버전의 절로 가세요. 명령은 그 절의 것을 한 번만 실행하고, 뒤에 이어지는 절의 목록까지 확인합니다:",
              })}{" "}
              {patchesBefore.map((patch) => (
                <Fragment key={patch}>
                  {patch ? " · " : null}
                  <Link href={`#from-4-0-${patch}`} className="text-primary">
                    4.0.{patch}
                  </Link>
                </Fragment>
              ))}
            </div>
            <div>
              {l.trans({
                en: "`akan update` goes straight to the newest release, whichever version a section names. Put the version it prints into the commit message.",
                ko: "`akan update`는 절에 적힌 버전과 관계없이 가장 새 릴리스로 바로 올립니다. 커밋 메시지에는 명령이 출력한 버전을 적습니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Change", ko: "바뀐 것" })}
              descLabel={l.trans({ en: "What it means", ko: "의미" })}
              items={breakingRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="before-you-start" title={l.trans({ en: "Before You Start", ko: "시작하기 전에" })}>
          <Docs.Title>{l.trans({ en: "Before You Start", ko: "시작하기 전에" })}</Docs.Title>
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Be on 3.5 and green.</strong> Upgrade to 3.5 first, and get <code>akan verify</code> to
                      pass there, so that what fails afterwards is from 4.0.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>3.5에서 통과하는 상태로 시작합니다.</strong> 먼저 3.5로 올리고 거기서{" "}
                      <code>akan verify</code>를 통과시켜 둡니다. 그래야 이후의 실패가 4.0 때문임을 알 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Install Bun 1.5 everywhere.</strong> Run <code>bun upgrade</code> on every machine that
                      runs <code>akan</code>, and change each Bun pin: deploy scripts, Dockerfiles, CI images and a{" "}
                      <code>docker.image</code> you set yourself.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Bun 1.5를 모든 곳에 설치합니다.</strong> <code>akan</code>을 실행하는 모든 곳에서{" "}
                      <code>bun upgrade</code>를 실행하고, Bun 버전을 고정한 곳도 고칩니다. 배포 스크립트, Dockerfile,
                      CI 이미지, 직접 정한 <code>docker.image</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Commit everything first.</strong> Start from a clean working tree on its own branch. The
                      upgrade makes two large, mechanical commits, and they should hold nothing else.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>먼저 모두 커밋합니다.</strong> 별도 브랜치의 깨끗한 working tree에서 시작합니다.
                      업그레이드는 기계적인 큰 커밋 두 개를 만들며, 거기에 다른 변경이 섞이지 않아야 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="steps" title={l.trans({ en: "Upgrade Steps", ko: "업그레이드 순서" })}>
          <Docs.Title>{l.trans({ en: "Upgrade Steps", ko: "업그레이드 순서" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Run these in order from the workspace root. The two commits keep the repair's edits and the reformatting apart, so each can be reviewed.",
                ko: "워크스페이스 루트에서 순서대로 실행합니다. 커밋을 둘로 나누면 repair가 고친 것과 포맷 변경이 섞이지 않아 각각 리뷰할 수 있습니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`bun upgrade
akan update
akan update-library util
akan update-library shared
akan repair lint
git add -A && git commit -m "chore: akan 4.0, lint and format on bun"

bun install
bun fmt --no-script
git add -A && git commit -m "style: bun fmt"

akan lint-all
akan agent install`}
            />
            <Docs.IntroTable type={l.trans({ en: "Step", ko: "단계" })} items={stepRows} />
            <Docs.SubSubTitle>
              {l.trans({ en: "What akan repair lint changes", ko: "akan repair lint가 바꾸는 것" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "File", ko: "파일" })} items={repairRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is safe to run again.</strong> A second run changes nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>다시 실행해도 안전합니다.</strong> 두 번째 실행에서는 아무것도 바뀌지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It formats nothing by itself.</strong> It prints how many files differ.{" "}
                      <code>akan repair lint --reformat</code> formats in the same run, which leaves both changes in one
                      working tree.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>스스로 포맷하지는 않습니다.</strong> 포맷이 다른 파일 수만 알려 줍니다.{" "}
                      <code>akan repair lint --reformat</code>은 같은 실행에서 포맷까지 하며, 그러면 두 변경이 한
                      working tree에 함께 남습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Run <code>bun install</code> before formatting.
                      </strong>{" "}
                      Without <code>node_modules</code>, classes stay as written and the check passes on them.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        포맷하기 전에 <code>bun install</code>을 실행합니다.
                      </strong>{" "}
                      <code>node_modules</code>가 없으면 class 순서는 그대로 남고 검사도 그대로 통과합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="removed-names" title={l.trans({ en: "Removed Names", ko: "사라진 이름" })}>
          <Docs.Title>{l.trans({ en: "Removed Names", ko: "사라진 이름" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Run `akan verify <app-or-lib>`: typecheck reports each use of a removed name. Replace it as below.",
                ko: "`akan verify <app-or-lib>`를 실행하면 typecheck가 사라진 이름이 쓰인 곳을 알려 줍니다. 아래대로 바꿉니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Removed", ko: "사라진 이름" })}
              descLabel={l.trans({ en: "Write instead", ko: "대신 쓸 것" })}
              items={removedRows}
            />
            <div>
              {l.trans({
                en: "A lint plugin or script that imported `@akanjs/devkit` internals also loses `biome.base.json`, the `.grit` plugin files, `FileEditor`, `selectModel` and the `getRelatedCnsts` helpers. Nothing replaces them.",
                ko: "`@akanjs/devkit` 내부를 import하던 lint plugin이나 스크립트라면 `biome.base.json`, `.grit` plugin 파일, `FileEditor`, `selectModel`, `getRelatedCnsts` helper도 사라졌습니다. 대체할 것은 없습니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="check-by-hand" title={l.trans({ en: "Check By Hand", ko: "직접 확인할 것" })}>
          <Docs.Title>{l.trans({ en: "Check By Hand", ko: "직접 확인할 것" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akan repair lint` lists what it could not decide for you. Go through its list, and these:",
                ko: "`akan repair lint`는 대신 결정할 수 없었던 것을 목록으로 보여 줍니다. 그 목록과 함께 아래를 확인합니다.",
              })}
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>CI and scripts.</strong> A step that ran <code>biome ci</code> runs{" "}
                      <code>bun lint --no-script --type-aware</code> and <code>bun fmt --no-script --check</code>. Look
                      in <code>package.json</code> scripts and <code>.github/workflows</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>CI와 스크립트.</strong> <code>biome ci</code>를 돌리던 단계는{" "}
                      <code>bun lint --no-script --type-aware</code>와 <code>bun fmt --no-script --check</code>로
                      바꿉니다. <code>package.json</code>의 script와 <code>.github/workflows</code>를 확인합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Your own rule levels.</strong> A level the workspace set in <code>biome.json</code> goes
                      into <code>oxlint.config.ts</code> as a third layer, under the rule name the report gives.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>직접 정한 rule 레벨.</strong> <code>biome.json</code>에서 정한 레벨은 리포트가 알려 주는
                      rule 이름으로 <code>oxlint.config.ts</code>의 세 번째 layer에 넣습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Suppressions the repair could not place.</strong> A <code>biome-ignore</code> with no
                      finding under it is deleted or moved, and a <code>biome-ignore-start</code> range becomes an{" "}
                      <code>eslint-disable</code> and <code>eslint-enable</code> pair.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>repair가 옮기지 못한 suppression.</strong> 아래에 걸리는 것이 없는{" "}
                      <code>biome-ignore</code>는 지우거나 옮기고, <code>biome-ignore-start</code> 범위는{" "}
                      <code>eslint-disable</code>과 <code>eslint-enable</code> 쌍으로 바꿉니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Formatter settings with no counterpart.</strong> An override's own line width, a JSON or
                      CSS formatter option, and a <code>[fmt]</code> table that already existed, which is left as it is.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>대응하는 것이 없는 포맷 설정.</strong> override마다 따로 둔 줄 너비, JSON이나 CSS 포맷
                      옵션, 그리고 이미 있던 <code>[fmt]</code> 테이블입니다. 이미 있던 테이블은 그대로 둡니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A lib's tsconfig.</strong> A <code>tsconfig.json</code> whose <code>references</code> name
                      a missing <code>./tsconfig.spec.json</code> fails the typed lint pass with "Invalid tsconfig".{" "}
                      <code>akan doctor</code> names it: delete the entry.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>lib의 tsconfig.</strong> <code>references</code>가 없는 <code>./tsconfig.spec.json</code>
                      을 가리키는 <code>tsconfig.json</code>은 타입을 읽는 lint에서 "Invalid tsconfig"로 실패합니다.{" "}
                      <code>akan doctor</code>가 알려 주며, 그 항목을 지웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Signal tests.</strong> One that reached a real provider stubs the host with{" "}
                      <code>stubOutbound</code>, or runs by hand with <code>akan test &lt;target&gt; --live</code>. A
                      value the test itself uses from <code>env.server.testing.ts</code>, such as a password, goes into{" "}
                      <code>configureSignalTest(&#123; env &#125;)</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>signal 테스트.</strong> 실제 공급자에 닿던 테스트는 <code>stubOutbound</code>로 호스트를
                      stub하거나 <code>akan test &lt;target&gt; --live</code>로 손으로 돌립니다. 비밀번호처럼 테스트가{" "}
                      <code>env.server.testing.ts</code>에서 가져다 쓰던 값은{" "}
                      <code>configureSignalTest(&#123; env &#125;)</code>로 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A 3.x copy of the shared library.</strong> Its root admin spec signs in with the password
                      the testing env held, which is now a stand-in. Port 4.0's <code>admin.signal.spec.ts</code>, which
                      makes its own.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>3.x shared 라이브러리 사본.</strong> root admin spec이 testing env의 비밀번호로
                      로그인하는데, 그 값이 이제 가짜 값입니다. 자기 값을 만들어 쓰는 4.0의{" "}
                      <code>admin.signal.spec.ts</code>를 옮겨 옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The editor.</strong> Install the Akan.js VS Code extension (<code>akanjs.akan</code>),
                      which formats TypeScript and JSON through <code>bun fmt</code>. The Biome extension is no longer
                      used.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>에디터.</strong> Akan.js VS Code extension(<code>akanjs.akan</code>)을 설치합니다.
                      TypeScript와 JSON을 <code>bun fmt</code>로 포맷합니다. Biome extension은 더 이상 쓰지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "The render queue", ko: "render queue" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Nothing replaces the render worker's cap. It was off unless you set its variables, so most apps change nothing; a deployment that did set them cleans up three things.",
                ko: "render worker의 상한을 대신하는 것은 없습니다. 변수를 설정해야만 켜졌으므로 대부분의 앱은 바꿀 것이 없고, 설정했던 배포만 세 가지를 정리합니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Name", ko: "이름" })} items={envRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="behaviour"
          title={l.trans({ en: "Changed Without A Code Change", ko: "코드 변경 없이 달라지는 것" })}
        >
          <Docs.Title>{l.trans({ en: "Changed Without A Code Change", ko: "코드 변경 없이 달라지는 것" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "These need no edit, but the workspace behaves differently after the upgrade.",
                ko: "고칠 코드는 없지만, 업그레이드 뒤에 워크스페이스의 동작이 달라지는 부분입니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Area", ko: "영역" })}
              descLabel={l.trans({ en: "What changed", ko: "달라진 점" })}
              items={behaviourRows}
            />
            <div>
              {l.trans({
                en: "`typescript` stays on 6: the framework's tooling needs its compiler API, so do not move the dependency to 7.",
                ko: "`typescript`는 6에 머뭅니다. 프레임워크 도구가 그 compiler API를 쓰므로 의존성을 7로 올리지 않습니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-0" title={l.trans({ en: "From 4.0.0 To 4.0.1", ko: "4.0.0에서 4.0.1로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.0 To 4.0.1", ko: "4.0.0에서 4.0.1로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.1"

akan update-library util
akan update-library shared
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    Leave the library lines out if you have no <code>libs/util</code> and <code>libs/shared</code>. With
                    them,{" "}
                    <Link href="/references/cli/library" className="text-primary">
                      <code>akan update-library</code>
                    </Link>{" "}
                    brings up your own copy, which <code>akan update</code> leaves as it is: one of 4.0.0 fails the
                    typecheck at <code>Try</code>. Name each app in <code>akan verify</code>: without a name it checks
                    only what is not committed yet.
                  </span>
                ),
                ko: (
                  <span>
                    <code>libs/util</code>과 <code>libs/shared</code>가 없으면 라이브러리 줄은 건너뜁니다. 있으면{" "}
                    <code>akan update</code>가 바꾸지 않는 내 사본을{" "}
                    <Link href="/references/cli/library" className="text-primary">
                      <code>akan update-library</code> 명령
                    </Link>
                    으로 올립니다. 4.0.0 사본은 typecheck가 <code>Try</code>에서 실패합니다. <code>akan verify</code>
                    에는 앱 이름을 적습니다. 이름이 없으면 아직 커밋하지 않은 것만 검사합니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Check this in your own code", ko: "직접 만든 코드에서 확인할 것" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Look for a save made from a value read before it: points, stock, a counter. On Postgres (`cluster` mode) two requests at once can both read 100, and the later save undoes the earlier one, also inside `this.transaction()`. Older `add-mutation` code and our earlier samples do that. Save with `refuseOverwrite`, which protects once no 4.0.0 server writes any more:",
                ko: "먼저 읽은 값으로 계산해 저장하는 코드를 찾으세요. 포인트, 재고, 카운터가 그렇습니다. Postgres(`cluster` 모드)에서는 동시에 온 두 요청이 모두 100을 읽고, 나중 저장이 앞의 저장을 되돌릴 수 있습니다. `this.transaction()` 안에서도 그렇습니다. 전에 `add-mutation`으로 만든 코드와 예전 문서의 예제도 그렇게 저장합니다. `refuseOverwrite`로 저장합니다. 4.0.0 서버가 더는 쓰지 않을 때부터 지켜집니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="wallet.service.ts"
              code={`await from.withdraw(amount).save({ refuseOverwrite: true });
await to.deposit(amount).save({ refuseOverwrite: true });`}
            />
            <div>
              {l.trans({
                en: "The later save then throws 409 `base.error.changedMeanwhile`, and the transaction rolls back. On SQLite a transaction is enough, but outside one another request can now write between your read and your save there too.",
                ko: "이제 나중 저장은 409 `base.error.changedMeanwhile`을 던지고 transaction이 rollback됩니다. SQLite에서는 transaction이면 충분합니다. 다만 transaction 밖에서는 이제 SQLite에서도 읽기와 저장 사이에 다른 요청이 쓸 수 있습니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Removed", ko: "사라진 것" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`akan verify` reports a removed name. It cannot see an environment variable, an error matched by its text, or a list that grows too long: search your code for those.",
                ko: "사라진 이름은 `akan verify`가 알려 줍니다. 환경 변수, 문구로 비교한 에러, 너무 길어지는 목록은 찾지 못하니 코드에서 직접 검색합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Removed", ko: "사라진 것" })}
              descLabel={l.trans({ en: "Instead", ko: "대신" })}
              items={switchRows}
            />
            <Docs.SubSubTitle>
              {l.trans({ en: "In libs/shared And libs/util", ko: "libs/shared와 libs/util에서" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "The copy of 4.0.1 has these changes. What is left is your own code that calls one, and a library file you edited.",
                ko: "4.0.1 사본에는 이미 반영되어 있습니다. 이 이름을 부르는 앱 코드와 직접 고친 라이브러리 파일만 바꿉니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Before", ko: "전에는" })}
              descLabel={l.trans({ en: "Now", ko: "이제는" })}
              items={libraryRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "New defaults", ko: "바뀐 기본값" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "Area", ko: "영역" })}
              descLabel={l.trans({ en: "What changed", ko: "달라진 점" })}
              items={defaultRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Refused now", ko: "이제 거절하는 것" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "4.0.0 took each of these and did something else, or nothing.",
                ko: "4.0.0은 받아 놓고 다르게 처리하거나 아무것도 하지 않던 것들입니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={refusedRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Works differently", ko: "다르게 동작하는 것" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "No check finds these. Search your code for the names you use.",
                ko: "어떤 검사도 찾아 주지 않습니다. 쓰고 있는 이름을 코드에서 검색합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What changed", ko: "달라진 점" })}
              items={differentRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Once, as you deploy", ko: "배포하면서 한 번" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={onceRows}
            />
            <div>
              {l.trans({
                en: "Search on Postgres, in one case only: under 4.0.0, one version of the app took away a model's only text fields and a later one gave them back. Run this once in the app's schema, and in each one if several apps share the database. Then start a server again. Rows stay findable meanwhile.",
                ko: "Postgres의 검색은 한 경우에만 손을 봅니다. 앱이 아직 4.0.0일 때 한 버전이 모델의 텍스트 필드를 모두 없앴고, 그 뒤 버전이 같은 필드를 되돌린 경우입니다. 아래를 앱의 스키마에서 한 번 실행합니다. 여러 앱이 데이터베이스 하나를 함께 쓰면 스키마마다 실행합니다. 그다음 서버를 다시 시작합니다. 그동안에도 검색은 됩니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Postgres"
              language="sql"
              code={`DELETE FROM "_akan_meta" WHERE "key" LIKE 'search:ref:%'`}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-1" title={l.trans({ en: "From 4.0.1 To 4.0.2", ko: "4.0.1에서 4.0.2로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.1 To 4.0.2", ko: "4.0.1에서 4.0.2로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.2"

akan update-library util
akan update-library shared
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Leave the library lines out if you have no `libs/util` and `libs/shared`. With them, commit first: `update-library` merges the release into your copy and keeps your edits. A line both changed is listed as a conflict, to settle as in any merge. Commit again once `akan verify` prints `verify ok`.",
                ko: "`libs/util`과 `libs/shared`가 없으면 라이브러리 줄은 건너뜁니다. 있으면 먼저 커밋합니다. `update-library`는 릴리스를 내 사본에 병합하고, 직접 고친 내용은 그대로 둡니다. 양쪽이 같은 줄을 고쳤으면 충돌로 알려 주니 여느 병합처럼 해결합니다. `akan verify`가 `verify ok`를 출력하면 다시 커밋합니다.",
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "By hand, in every workspace", ko: "모든 워크스페이스에서 직접 할 것" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={handRows}
            />
            <Docs.SubSubTitle>
              {l.trans({ en: "Look for these in your code", ko: "코드에서 찾아볼 것" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`akan verify` finds only the first one. Search your code for the others.",
                ko: "`akan verify`는 첫 줄만 찾아 줍니다. 나머지는 코드에서 직접 검색합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={codeRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "As you deploy", ko: "배포할 때" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={deployRows}
            />
            <Docs.SubSubTitle>
              {l.trans({ en: "Keys that people choose in a Map", ko: "사용자가 정하는 Map의 키" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Only if your app writes such a key by its path, as `votes.<option>`: up to 4.0.1 the key `a.b` was stored as `b` inside `a`, and 4.0.2 no longer looks there. A page that shows such a row renders empty, with `Invalid Int value: NaN` in the log, until you move the values.",
                ko: "앱이 이런 키를 `votes.<option>` 같은 경로로 쓰는 경우에만 필요합니다. 4.0.1까지는 키 `a.b`를 `a` 안의 `b`로 저장했고, 4.0.2는 거기서 찾지 않습니다. 값을 옮기기 전에는 그런 행을 보여 주는 페이지가 비어 있고, 로그에 `Invalid Int value: NaN`이 남습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "Once no server of 4.0.1 or earlier is left, run `bun main.js ops migrate apply 202612261000_countVotes` on the deployed server. This is for a `Map` of numbers; it adds up both places and can run twice:",
                ko: "4.0.1 이하의 서버를 모두 내린 뒤, 배포한 서버에서 `bun main.js ops migrate apply 202612261000_countVotes`를 실행합니다. 아래는 값이 숫자인 `Map`용입니다. 양쪽에 저장된 값을 더하고, 두 번 실행해도 결과가 같습니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/script/migration/202612261000_countVotes.ts"
              code={`import { migration } from "akanjs/server";

const votesOf = (held: object, at?: string): [string, number][] =>
  Object.entries(held).flatMap(([key, value]) => {
    const name = Array.isArray(held) ? \`\${at}[\${key}]\` : at === undefined ? key : \`\${at}.\${key}\`;
    return typeof value === "number" ? [[name, value]] : votesOf(value ?? {}, name);
  });

export default migration("Count each vote under its whole key").apply(async ({ table }) => {
  await table("poll").rewrite(({ _doc }) => {
    if (!_doc.votes) return null;
    const votes = new Map<string, number>();
    for (const [key, count] of votesOf(_doc.votes)) votes.set(key, (votes.get(key) ?? 0) + count);
    return { votes: Object.fromEntries(votes) };
  });
});`}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-2" title={l.trans({ en: "From 4.0.2 To 4.0.3", ko: "4.0.2에서 4.0.3으로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.2 To 4.0.3", ko: "4.0.2에서 4.0.3으로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.3"

akan update-library util
akan update-library shared
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Leave the library lines out if you have no `libs/util` and `libs/shared`.",
                ko: "`libs/util`과 `libs/shared`가 없으면 라이브러리 줄은 건너뜁니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to do", ko: "할 일" })}
              items={nextRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Works differently", ko: "다르게 동작하는 것" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What changed", ko: "달라진 점" })}
              items={changedRows}
            />
            <Docs.SubSubTitle>
              {l.trans({ en: "While both versions run", ko: "두 버전이 함께 도는 동안" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Servers of 4.0.2 and 4.0.3 can run over one database and one Redis, and each sees what the other wrote. You can go back to 4.0.2: the tables stay the same.",
                ko: "4.0.2와 4.0.3 서버는 데이터베이스 하나와 Redis 하나를 함께 쓸 수 있고, 서로가 쓴 것을 읽습니다. 테이블이 그대로라 4.0.2로 되돌릴 수도 있습니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "Meanwhile", ko: "그동안" })}
              items={besideRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-3" title={l.trans({ en: "From 4.0.3 To 4.0.4", ko: "4.0.3에서 4.0.4로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.3 To 4.0.4", ko: "4.0.3에서 4.0.4로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.4"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change, and `libs/util` and `libs/shared` are those of 4.0.3. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.4 as a web update.",
                ko: "코드는 고칠 것이 없고, `libs/util`과 `libs/shared`도 4.0.3 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.4를 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.3, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.3으로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={noticedRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-4" title={l.trans({ en: "From 4.0.4 To 4.0.5", ko: "4.0.4에서 4.0.5로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.4 To 4.0.5", ko: "4.0.4에서 4.0.5로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.5"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change, and `libs/util` and `libs/shared` are those of 4.0.4. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.5 as a web update.",
                ko: "코드는 고칠 것이 없고, `libs/util`과 `libs/shared`도 4.0.4 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.5를 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.4, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.4로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={liveRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-5" title={l.trans({ en: "From 4.0.5 To 4.0.6", ko: "4.0.5에서 4.0.6으로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.5 To 4.0.6", ko: "4.0.5에서 4.0.6으로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.6"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change unless a form opens with a date (see the table). `libs/util` and `libs/shared` are those of 4.0.5. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.6 as a web update.",
                ko: "날짜를 넣어 여는 폼만 아래 표를 보고 확인하세요. 그 밖에 고칠 코드는 없습니다. `libs/util`과 `libs/shared`도 4.0.5 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.6을 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.5, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.5로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={seedRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-6" title={l.trans({ en: "From 4.0.6 To 4.0.7", ko: "4.0.6에서 4.0.7로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.6 To 4.0.7", ko: "4.0.6에서 4.0.7로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.7"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change. On SQLite, more lists and counts are read by an index. `libs/util` and `libs/shared` are those of 4.0.6. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.7 as a web update.",
                ko: "고칠 코드는 없습니다. SQLite에서는 더 많은 목록과 개수를 인덱스로 읽습니다. `libs/util`과 `libs/shared`는 4.0.6 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.7을 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.6, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.6으로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={readRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-7" title={l.trans({ en: "From 4.0.7 To 4.0.8", ko: "4.0.7에서 4.0.8로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.7 To 4.0.8", ko: "4.0.7에서 4.0.8로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.8"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change, unless an `onError` of yours takes a second parameter (see the table). `libs/util` and `libs/shared` are those of 4.0.7. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.8 as a web update.",
                ko: "매개변수가 둘인 `onError`를 쓴다면 아래 표를 확인하세요. 그 밖에 고칠 코드는 없습니다. `libs/util`과 `libs/shared`는 4.0.7 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.8을 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.7, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.7으로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={newlyRefusedRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-8" title={l.trans({ en: "From 4.0.8 To 4.0.9", ko: "4.0.8에서 4.0.9로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.8 To 4.0.9", ko: "4.0.8에서 4.0.9로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.9"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change, unless a service of yours has its own `remove<Model>Many` (see the table). `libs/util` and `libs/shared` are those of 4.0.8. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.9 as a web update.",
                ko: "service에 직접 만든 `remove<Model>Many`가 있다면 아래 표를 확인하세요. 그 밖에 고칠 코드는 없습니다. `libs/util`과 `libs/shared`는 4.0.8 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.9를 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.8, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.8로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={ownMethodRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-9" title={l.trans({ en: "From 4.0.9 To 4.0.10", ko: "4.0.9에서 4.0.10으로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.9 To 4.0.10", ko: "4.0.9에서 4.0.10으로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.10"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change, unless your app calls `resetAuth()` for a session that ended by itself (see the table). `libs/util` and `libs/shared` are those of 4.0.9. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.10 as a web update.",
                ko: "저절로 끝난 세션에서 앱이 직접 `resetAuth()`를 부른다면 아래 표를 확인하세요. 그 밖에 고칠 코드는 없습니다. `libs/util`과 `libs/shared`는 4.0.9 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.10을 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back to 4.0.9, `git revert` the commit of the update, run `bun install` and build again.",
                ko: "4.0.9로 되돌리려면 업데이트 커밋을 `git revert`하고, `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={emptiedFormRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-10" title={l.trans({ en: "From 4.0.10 To 4.0.11", ko: "4.0.10에서 4.0.11로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.10 To 4.0.11", ko: "4.0.10에서 4.0.11로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.11"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "Nothing in your code has to change. `libs/util` and `libs/shared` are those of 4.0.10. Servers of both versions can run over one database and one Redis. Installed phone apps take 4.0.11 as a web update.",
                ko: "고칠 코드는 없습니다. `libs/util`과 `libs/shared`는 4.0.10 그대로입니다. 두 버전의 서버가 데이터베이스 하나와 Redis 하나를 함께 써도 됩니다. 이미 설치된 폰 앱은 4.0.11을 웹 업데이트로 받습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "To go back, even to 3.5.2, `git revert` the commits of the update, run `bun install` and build again.",
                ko: "이전 버전으로 되돌리려면, 3.5.2로 가더라도, 업데이트 커밋들을 `git revert`하고 `bun install`을 실행한 뒤 다시 빌드합니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What you may notice", ko: "달라 보일 수 있는 점" })}
              items={keptPlaceRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from-4-0-11" title={l.trans({ en: "From 4.0.11 To 4.0.12", ko: "4.0.11에서 4.0.12로" })}>
          <Docs.Title>{l.trans({ en: "From 4.0.11 To 4.0.12", ko: "4.0.11에서 4.0.12로" })}</Docs.Title>
          <Docs.Description>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.12"
akan verify <app>`}
            />
            <div>
              {l.trans({
                en: "An app that only its own pages call has nothing to change: they never sent these values. Look at it where other programs or agents call your endpoints.",
                ko: "앱의 페이지만 호출한다면 고칠 것이 없습니다. 페이지는 이런 값을 보낸 적이 없습니다. 다른 프로그램이나 에이전트가 endpoint를 호출한다면 살펴보세요.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "What", ko: "대상" })}
              descLabel={l.trans({ en: "What to look at", ko: "살펴볼 점" })}
              items={strictArgumentRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="verify" title={l.trans({ en: "Verify", ko: "검증" })}>
          <Docs.Title>{l.trans({ en: "Verify", ko: "검증" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The upgrade is done when these four pass for every app and library.",
                ko: "모든 앱과 라이브러리에서 아래 네 가지가 통과하면 업그레이드가 끝난 것입니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Command", ko: "명령" })} items={verifyRows} />
            <Docs.LinkGrid
              items={[
                {
                  href: "/conventions/workspace/lint",
                  title: l.trans({ en: "Format & Lint", ko: "포맷 & 린트" }),
                  desc: l.trans({
                    en: "The rules, the suppression comments and where the configuration lives.",
                    ko: "rule, suppression 주석, 그리고 설정이 있는 곳입니다.",
                  }),
                },
                {
                  href: "/references/akanjs/errors",
                  title: l.trans({ en: "Error Codes", ko: "에러 코드" }),
                  desc: l.trans({
                    en: "Every code the framework answers with, for callers that branched on a message.",
                    ko: "프레임워크가 답하는 모든 code입니다. 메시지로 분기하던 호출자가 참고합니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
