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
    href: "#v35-limits",
    value: "400",
    label: { en: "answers a request outside a field's limits", ko: "필드 제한을 벗어난 요청에 대한 응답" },
  },
  {
    href: "#v35-features",
    value: "7",
    label: { en: "changes worth knowing", ko: "알아 둘 변화" },
  },
  {
    href: "#v35-performance",
    value: "−39%",
    label: { en: "first script of a CSR page", ko: "CSR 페이지의 첫 스크립트" },
  },
];

const features: Feature[] = [
  {
    id: "limits",
    nav: { en: "Field limits", ko: "필드 제한" },
    title: { en: "A field's limits are enforced", ko: "필드의 제한이 실제로 지켜집니다" },
    lead: {
      en: "min, max, minlength, maxlength and the email type now refuse a request, on the server and in the form.",
      ko: "min, max, minlength, maxlength, email 타입이 이제 서버와 폼 양쪽에서 요청을 거부합니다.",
    },
    body: [
      {
        en: "These field options used to feed only the schema docs and sample data. A body carrying a 9 for a field declared from 1 to 5 was stored. The server now checks them on every endpoint, slice and MCP argument typed as a model input or a scalar, before the handler runs, and answers 400 with the path and the limit.",
        ko: "이 필드 옵션들은 지금까지 스키마 문서와 샘플 데이터에만 쓰였습니다. 1~5로 선언한 필드에 9를 담은 요청도 그대로 저장됐습니다. 이제 서버는 모델 입력이나 스칼라 타입을 받는 모든 엔드포인트, slice, MCP 인자를 핸들러가 실행되기 전에 검사하고, 어느 경로가 어떤 제한을 어겼는지 담아 400으로 답합니다.",
      },
      {
        en: "The browser runs the same check before a form is sent, and the request schemas an MCP client or an OpenAPI client reads carry the limits too. A null on an optional field skips them, and an update is checked only on the fields it carries.",
        ko: "브라우저도 폼을 보내기 전에 같은 검사를 하고, MCP 클라이언트나 OpenAPI 클라이언트가 읽는 요청 스키마에도 제한이 담깁니다. 선택 필드의 null은 검사를 건너뛰고, 수정 요청은 담긴 필드만 검사합니다.",
      },
    ],
    snippet: {
      title: "lib/review/review.constant.ts",
      code: `export class ReviewInput extends via((field) => ({
  satisfaction: field(Int, { min: 1, max: 5 }),
  comment: field(String, { maxlength: 500 }),
  email: field(String, { type: "email" }).optional(),
})) {}`,
    },
    links: [{ href: "/conventions/module/constant", label: { en: "Constant", ko: "Constant" } }],
  },
  {
    id: "commit",
    nav: { en: "Partial commit", ko: "부분 커밋" },
    title: { en: "A page that changes alone", ko: "혼자 바뀌는 페이지" },
    lead: {
      en: "Partial commit needs no flag: a page that opts in is rendered alone, and its layouts stay as drawn.",
      ko: "부분 커밋에 더 이상 플래그가 필요 없습니다. 옵트인한 페이지는 혼자 렌더되고, 레이아웃은 그려진 그대로 남습니다.",
    },
    body: [
      {
        en: "A move between sibling pages, or between two params or queries of one page, used to fetch and commit the whole route unless the app was built with an experimental flag. A page that sets rscPatchHeadSafe now receives only itself on such a move, when the layouts above it are the same ones and none of them reads what changed.",
        ko: "형제 페이지 사이를 오가거나 한 페이지 안에서 param이나 query만 바뀌는 이동도, 실험 플래그를 켜고 빌드한 앱이 아니면 라우트 전체를 받아 커밋했습니다. 이제 rscPatchHeadSafe를 설정한 페이지는 그런 이동에서 자기 자신만 받습니다. 단, 위쪽 레이아웃이 그대로이고 그중 바뀐 값을 읽는 레이아웃이 없을 때만입니다.",
      },
      {
        en: "Every other move, and any patch the browser cannot apply, is a whole-page commit as before. The flag itself is gone: delete it from your env files.",
        ko: "그 밖의 이동과 브라우저가 적용할 수 없는 패치는 전처럼 페이지 전체를 커밋합니다. 플래그 자체는 없어졌으니 env 파일에서 지우세요.",
      },
    ],
    snippet: {
      title: "page/orders/[id].tsx",
      code: `export default page()
  .param("id", String)
  .config({ rscPatchHeadSafe: true })
  .render(({ id }) => <Order.Zone.Detail orderId={id} />);`,
    },
    links: [{ href: "/docs/core/routing", label: { en: "Routing", ko: "라우팅" } }],
  },
  {
    id: "errors",
    nav: { en: "Coded errors", ko: "코드가 붙은 에러" },
    title: { en: "Every failure carries a code", ko: "모든 실패에 코드가 붙습니다" },
    lead: {
      en: "The framework's client and data packages no longer throw a bare Error: branch on a code, not on a message.",
      ko: "프레임워크의 클라이언트와 데이터 패키지가 더 이상 코드 없는 Error를 던지지 않습니다. 메시지가 아니라 코드로 분기하세요.",
    },
    body: [
      {
        en: "Errors from the client, UI, store and data-model packages are now classes with a code, as those from the server already were: a route file that exports the wrong thing, a store field read before it is ready, a query that cannot be evaluated in memory, a request a REST server refused. Messages are unchanged, so a check on the message still matches.",
        ko: "클라이언트, UI, 스토어, 데이터 모델 패키지의 에러가 서버의 에러처럼 코드를 가진 클래스가 됐습니다. 잘못된 것을 export한 라우트 파일, 준비되기 전에 읽은 스토어 필드, 메모리에서 평가할 수 없는 쿼리, REST 서버가 거부한 요청 등입니다. 메시지는 그대로라서 메시지를 검사하던 코드도 계속 동작합니다.",
      },
      {
        en: "A request a REST server refuses now carries the response's status instead of 500, and a missing required argument is a 400. The error code guideline lists every code, so an agent reads what a failure means instead of guessing from its text.",
        ko: "REST 서버가 거부한 요청은 이제 500 대신 응답의 상태 코드를 담고, 필수 인자가 빠진 요청은 400입니다. 에러 코드 가이드라인에 모든 코드가 실려 있어, 에이전트가 문구로 추측하지 않고 실패의 뜻을 읽습니다.",
      },
    ],
    links: [{ href: "/cheatsheet/observability/error", label: { en: "Errors", ko: "에러" } }],
  },
  {
    id: "phone",
    nav: { en: "Phone apps", ko: "폰 앱" },
    title: { en: "A phone app's pages hold together", ko: "폰 앱의 화면이 끊기지 않습니다" },
    lead: {
      en: "No blank screen after a swipe back, no flash when a tab turns, and the language you picked is kept.",
      ko: "뒤로 스와이프한 뒤의 빈 화면도, 탭을 넘길 때의 깜빡임도 없고, 고른 언어는 그대로 남습니다.",
    },
    body: [
      {
        en: "A page opened straight from a push or a deep link has nothing under it. A swipe back used to slide it out and leave a blank screen; it now goes to the app's first page, as the Android back button does. A tab stays out of sight until it is drawn, so the screen no longer shows a loading shell for a moment, and a kept layout stays one instance when only its query changes.",
        ko: "푸시나 딥 링크로 바로 열린 페이지 아래에는 아무 페이지도 없습니다. 전에는 뒤로 스와이프하면 페이지가 밀려 나가고 빈 화면이 남았습니다. 이제는 Android 뒤로 가기 버튼처럼 앱의 첫 페이지로 갑니다. 탭은 그려질 때까지 보이지 않아 잠깐 로딩 화면이 비치는 일이 없고, query만 바뀌면 유지되는 레이아웃이 새로 만들어지지 않고 그대로 남습니다.",
      },
      {
        en: "A language picked in the app is kept for the next start, dates follow it without a restart, and a deep link that names a locale opens in that locale. A navigation guard is also told whether the visitor is going back.",
        ko: "앱에서 고른 언어는 다음 시작 때도 유지되고, 날짜는 재시작 없이 그 언어를 따르며, 로케일을 적은 딥 링크는 그 로케일로 열립니다. 내비게이션 가드는 뒤로 가는 이동인지도 알 수 있습니다.",
      },
    ],
    links: [
      { href: "/cheatsheet/mobile/ui", label: { en: "Native UI", ko: "네이티브 UI" } },
      { href: "/cheatsheet/mobile/links", label: { en: "Deep links", ko: "딥 링크" } },
    ],
  },
  {
    id: "hosts",
    nav: { en: "Hosts", ko: "호스트" },
    title: { en: "One server, many hosts", ko: "서버 하나에 여러 호스트" },
    lead: {
      en: "A hosted app opens inside a native app's frame, and each host gets its own MCP sign-in.",
      ko: "호스팅된 앱이 네이티브 앱의 프레임 안에서 열리고, 호스트마다 자기 MCP 로그인을 갖습니다.",
    },
    body: [
      {
        en: "A native app's page lives on its own origin, so a hosted app framed in it never receives the host's cookie. The host can now read who is calling from the address instead, and name the origins allowed to frame that response. The hosted app itself needs no new version.",
        ko: "네이티브 앱의 페이지는 자기만의 origin에 있어서, 그 안에 프레임으로 띄운 호스팅된 앱은 호스트의 쿠키를 받지 못합니다. 이제 호스트는 쿠키 대신 주소에서 호출자를 알아내고, 그 응답을 프레임으로 띄울 수 있는 origin을 지정할 수 있습니다. 호스팅된 앱은 새 버전이 필요 없습니다.",
      },
      {
        en: "A server that answers one host per tenant can give each its own MCP OAuth resource. Until now every host named one fixed resource, and MCP clients refuse to sign in when the resource names another host than the one they connected to.",
        ko: "테넌트마다 호스트 하나씩을 서비스하는 서버는 호스트별로 MCP OAuth 리소스를 줄 수 있습니다. 지금까지는 모든 호스트가 고정된 리소스 하나를 가리켰고, MCP 클라이언트는 연결한 호스트와 리소스의 호스트가 다르면 로그인을 거부합니다.",
      },
    ],
    links: [
      { href: "/docs/core/runtime", label: { en: "Runtime", ko: "런타임" } },
      { href: "/cheatsheet/general/mcp-auth", label: { en: "MCP auth", ko: "MCP 인증" } },
    ],
  },
  {
    id: "tests",
    nav: { en: "Tests", ko: "테스트" },
    title: { en: "A test reaches the running server", ko: "테스트가 실행 중인 서버에 닿습니다" },
    lead: {
      en: "Call a service method no endpoint exposes, run a scheduled job now, and wait on a state.",
      ko: "엔드포인트가 없는 서비스 메서드를 부르고, 예약된 작업을 지금 실행하고, 상태를 기다립니다.",
    },
    body: [
      {
        en: "A signal test that needed the service behind its endpoints had to catch it by swapping a method while an endpoint ran. Three helpers replace that: one returns the test server's own instance of a service, one runs a cron, interval or init job once and resolves when it is done, and one polls until a state is reached.",
        ko: "엔드포인트 뒤의 서비스가 필요한 signal 테스트는 엔드포인트가 실행되는 동안 메서드를 바꿔치기해 서비스를 잡아야 했습니다. 이제 헬퍼 세 개가 그 일을 대신합니다. 하나는 테스트 서버의 서비스 인스턴스를 돌려주고, 하나는 cron, interval, init 작업을 한 번 실행하고 끝날 때까지 기다리며, 하나는 원하는 상태가 될 때까지 값을 거듭 읽습니다.",
      },
    ],
    snippet: {
      title: "lib/task/task.signal.test.ts",
      code: `import { getLiveService, runInternal, until } from "akanjs/test";
import type { TaskService } from "./task.service";

await runInternal("task", "expireStale");
expect(await getLiveService<TaskService>("task").countStale()).toBe(0);

const job = await until(async () => {
  const found = await fetch.job(jobId);
  return found.status === "done" && found;
}, 30_000);`,
    },
    links: [{ href: "/cheatsheet/dev/test", label: { en: "Testing", ko: "테스트" } }],
  },
  {
    id: "code",
    nav: { en: "akan code", ko: "akan code" },
    title: { en: "akan code works inside a sandbox", ko: "샌드박스 안에서 일하는 akan code" },
    lead: {
      en: "The terminal agent runs commands under the OS sandbox, plans before it edits and can take a step back.",
      ko: "터미널 에이전트가 OS 샌드박스 아래에서 명령을 실행하고, 고치기 전에 계획하며, 한 걸음 되돌릴 수 있습니다.",
    },
    body: [
      {
        en: "A sandboxed session runs its commands, akan verify included, without the provider keys in their environment and without sight of your SSH, cloud or npm credentials. A read-only plan mode lays out the work first, and checkpoints let you see what a turn changed and undo, redo or rewind it.",
        ko: "샌드박스 세션은 akan verify를 포함한 명령을 프로바이더 키가 없는 환경에서, SSH·클라우드·npm 자격 증명이 보이지 않는 상태로 실행합니다. 읽기 전용 계획 모드가 먼저 할 일을 정리하고, 체크포인트로 한 턴이 바꾼 것을 보고, 되돌리거나 다시 적용하거나 이전 시점으로 되감을 수 있습니다.",
      },
      {
        en: "A front session on a small model can hand all the work to sub-agents that keep every tool, and sub-agents can run on a model of their own.",
        ko: "작은 모델로 도는 앞단 세션이 모든 작업을 도구를 전부 가진 서브 에이전트에게 넘길 수 있고, 서브 에이전트는 자기만의 모델로 돌 수 있습니다.",
      },
    ],
    links: [{ href: "/references/cli/code", label: { en: "akan code", ko: "akan code" } }],
  },
];

const teamImprovements: Improvement[] = [
  {
    title: { en: "Fewer dev restarts", ko: "줄어든 개발 서버 재시작" },
    desc: {
      en: "A save restarts the dev backend only when the backend imports the saved file. A store, a client file or a constant no server file reads no longer restarts it.",
      ko: "저장한 파일을 백엔드가 import할 때만 개발 백엔드가 재시작합니다. 스토어, 클라이언트 파일, 서버 파일이 읽지 않는 constant는 재시작을 일으키지 않습니다.",
    },
    href: "/references/cli/application",
  },
  {
    title: { en: "A service file may be long", ko: "길어도 되는 서비스 파일" },
    desc: {
      en: "A service or document file may grow to 2,000 lines, where 500 made one coherent unit split into files that only called each other.",
      ko: "서비스와 document 파일은 2,000줄까지 커질 수 있습니다. 전에는 500줄 제한 때문에 하나의 로직이 서로만 부르는 파일들로 쪼개졌습니다.",
    },
    href: "/conventions/workspace/lint",
  },
  {
    title: { en: "A service module is its service alone", ko: "서비스 하나뿐인 서비스 모듈" },
    desc: {
      en: "A module that only works for other modules keeps its service and abstract, with no empty signal, store or dictionary beside them.",
      ko: "다른 모듈을 위해서만 일하는 모듈은 서비스와 abstract만 두면 됩니다. 빈 signal, store, dictionary를 옆에 둘 필요가 없습니다.",
    },
    href: "/conventions/service/overview",
  },
  {
    title: { en: "One layout report", ko: "하나로 맞춰진 구조 검사" },
    desc: {
      en: "akan sync, akan doctor, akan lint and the editor read the module convention from one place, so they report the same entries with the same message.",
      ko: "akan sync, akan doctor, akan lint, 에디터가 모듈 규칙을 한곳에서 읽으므로, 같은 항목을 같은 메시지로 알려 줍니다.",
    },
    href: "/conventions/workspace/structure",
  },
  {
    title: { en: "Exports nobody uses are named", ko: "아무도 쓰지 않는 export를 알려 줍니다" },
    desc: {
      en: "akan quality scan warns about an export of an app's common or srvkit folder that no other file of the app references.",
      ko: "akan quality scan이 앱의 common이나 srvkit 폴더에서 앱의 다른 파일이 참조하지 않는 export를 경고합니다.",
    },
    href: "/references/cli/quality",
  },
  {
    title: { en: "The CLI under Git Bash", ko: "Git Bash에서의 CLI" },
    desc: {
      en: "On Windows the CLI runs the system's own tar, whoami and icacls, so the env, subspace and push-update commands work under Git Bash.",
      ko: "Windows에서 CLI가 시스템의 tar, whoami, icacls를 실행하므로, env·subspace·push-update 명령이 Git Bash에서도 동작합니다.",
    },
    href: "/references/cli/application",
  },
];

const performanceStats: Stat[] = [
  {
    value: "−39%",
    label: { en: "first script of a CSR page", ko: "CSR 페이지의 첫 스크립트" },
    detail: "39.8 kB → 24.3 kB",
  },
  {
    value: "−25%",
    label: { en: "the built console runtime", ko: "빌드된 콘솔 런타임" },
    detail: "63.0 kB → 47.5 kB",
  },
  {
    value: "−84%",
    label: { en: "dev bundle a phone pulls at launch", ko: "폰이 실행할 때 받는 개발 번들" },
    detail: "46.6 MB → 7.3 MB",
  },
  {
    value: "2 s",
    label: {
      en: "a tab may take to draw before its fallback shows",
      ko: "폴백이 보이기 전까지 탭이 그려질 수 있는 시간",
    },
    detail: "300 ms → 2 s",
  },
];

const fixes: Phrase[] = [
  {
    en: "An SSR page no longer goes blank for a moment after it loads, when a client component in its layout redrew for an unchanged query.",
    ko: "SSR 페이지가 로드 직후 잠깐 비는 문제가 사라졌습니다. 레이아웃의 클라이언트 컴포넌트가 바뀌지 않은 query 때문에 다시 그려질 때 생기던 문제입니다.",
  },
  {
    en: "A page keeps the query it was drawn with while the next page loads, so it no longer shows its own content beside the next page's query.",
    ko: "다음 페이지를 불러오는 동안에도 페이지는 자신을 그릴 때의 query를 유지하므로, 자기 내용에 다음 페이지의 query가 섞여 보이지 않습니다.",
  },
  {
    en: "A job in the SQLite queue that runs longer than its lease is no longer claimed again, or failed as stalled, while it still runs.",
    ko: "SQLite 큐에서 lease보다 오래 도는 작업이 아직 실행 중인데 다시 가져가지거나 멈춘 작업으로 실패 처리되는 문제가 사라졌습니다.",
  },
  {
    en: "A store selector that builds a new object no longer re-renders without end.",
    ko: "새 객체를 만드는 스토어 selector가 끝없이 다시 렌더되는 문제가 사라졌습니다.",
  },
  {
    en: "On a real iPhone, akan start-ios no longer sits on a black screen for about a minute after the splash.",
    ko: "실제 iPhone에서 akan start-ios가 스플래시 뒤 1분가량 검은 화면에 머무는 문제가 사라졌습니다.",
  },
  {
    en: "On Windows, a URL the CLI opens in the browser is no longer read as shell syntax.",
    ko: "Windows에서 CLI가 브라우저로 여는 URL이 셸 문법으로 해석되지 않습니다.",
  },
];

const upgradeSteps = `akan update
akan verify <app-or-lib>
akan agent install`;

const upgradeChecks: UpgradeCheck[] = [
  {
    title: { en: "Look for fields that set a limit", ko: "제한을 설정한 필드를 찾아보세요" },
    desc: {
      en: 'A request that passed before can now answer 400. Check the fields that set min, max, minlength, maxlength or type: "email", and the callers, seeds and fixtures that send values outside them. Widen the option or fix the data; a limit meant only as documentation belongs in meta.',
      ko: '전에는 통과하던 요청이 이제 400으로 답할 수 있습니다. min, max, minlength, maxlength, type: "email"을 설정한 필드와, 그 밖의 값을 보내는 호출자·시드·픽스처를 확인하세요. 옵션을 넓히거나 데이터를 고치고, 문서용으로만 둔 제한은 meta로 옮기세요.',
    },
    href: "/conventions/module/constant",
  },
  {
    title: { en: "Remove four env variables", ko: "env 변수 네 개를 지우세요" },
    desc: {
      en: "AKAN_PUBLIC_RSC_PARTIAL_COMMIT, AKAN_SUPPRESS_LATE_REDIRECT_STDERR, AKAN_DEV_CSR and AKAN_DEV_CSR_REBUILD are no longer read.",
      ko: "AKAN_PUBLIC_RSC_PARTIAL_COMMIT, AKAN_SUPPRESS_LATE_REDIRECT_STDERR, AKAN_DEV_CSR, AKAN_DEV_CSR_REBUILD는 더 이상 읽지 않습니다.",
    },
  },
  {
    title: { en: "On/off flags read true and false", ko: "켜고 끄는 플래그는 true와 false를 읽습니다" },
    desc: {
      en: "Every server flag takes 1 or true, 0 or false. AKAN_LOG_TO_FILE=false now turns file logging off, and AKAN_LOG_STREAM=true now forwards every level.",
      ko: "모든 서버 플래그가 1 또는 true, 0 또는 false를 받습니다. AKAN_LOG_TO_FILE=false는 이제 파일 로깅을 끄고, AKAN_LOG_STREAM=true는 모든 레벨을 전달합니다.",
    },
    href: "/cheatsheet/observability/logging",
  },
  {
    title: { en: "Update the server before a Binary client", ko: "Binary 클라이언트보다 서버를 먼저 올리세요" },
    desc: {
      en: "A websocket message now sends a Binary arg as bytes, which a server older than its client answers with 400. Update a separately deployed server first.",
      ko: "웹소켓 메시지가 이제 Binary 인자를 바이트로 보내는데, 클라이언트보다 오래된 서버는 여기에 400으로 답합니다. 따로 배포하는 서버를 먼저 올리세요.",
    },
    href: "/cheatsheet/performance/realtime",
  },
  {
    title: { en: "Desktop deep links open by themselves", ko: "데스크톱 딥 링크는 스스로 열립니다" },
    desc: {
      en: "A desktop app now opens its deep links itself, as a phone app does. An app that listened to urlOpen on desktop for this should drop that listener, or each link opens twice.",
      ko: "데스크톱 앱이 폰 앱처럼 딥 링크를 스스로 엽니다. 이를 위해 데스크톱에서 urlOpen을 듣던 앱은 그 리스너를 지워야 합니다. 그대로 두면 링크가 두 번 열립니다.",
    },
    href: "/cheatsheet/mobile/links",
  },
  {
    title: { en: "Read the page's location in a layout", ko: "레이아웃에서는 페이지의 위치를 읽으세요" },
    desc: {
      en: "st.use.path() now starts from the address bar, so a server-rendered component that puts it in its markup no longer matches the server's HTML when it hydrates: read usePage() or usePageLocation() there. A component that reads st.use.searchParams() beside its page's props switches to usePageLocation(), so it does not mix two pages while the next one loads.",
      ko: "st.use.path()가 이제 주소창의 경로에서 시작하므로, 서버에서 그리는 컴포넌트가 이 값을 마크업에 넣으면 하이드레이션 때 서버의 HTML과 어긋납니다. 그런 곳에서는 usePage()나 usePageLocation()을 읽으세요. 페이지의 props와 함께 st.use.searchParams()를 읽는 컴포넌트도 usePageLocation()으로 바꿔야 다음 페이지를 불러오는 동안 두 페이지의 값이 섞이지 않습니다.",
    },
    href: "/references/akanjs/webkit",
  },
  {
    title: { en: "Breakpoints use Tailwind's names", ko: "브레이크포인트는 Tailwind의 이름을 씁니다" },
    desc: {
      en: "Responsive and responsiveWidths are removed. A Table column's responsive and showHeader take base, sm, md, lg, xl and 2xl: below 640px is base, not xs.",
      ko: "Responsive와 responsiveWidths가 제거됐습니다. Table 컬럼의 responsive와 showHeader는 base, sm, md, lg, xl, 2xl을 받습니다. 640px 미만은 xs가 아니라 base입니다.",
    },
    href: "/references/ui/display",
  },
  {
    title: { en: "UI names that are gone", ko: "없어진 UI 이름" },
    desc: {
      en: "useDebounce(fn, [], 300) becomes useDebounce(fn, 300). LegacyModal becomes Modal, System.Root is dropped, and Link's noCache, Pagination's renderEmpty and KeyboardAvoiding's keyboardSticky are removed. Typecheck points at each one.",
      ko: "useDebounce(fn, [], 300)은 useDebounce(fn, 300)이 됩니다. LegacyModal은 Modal로 바꾸고, System.Root는 지우며, Link의 noCache, Pagination의 renderEmpty, KeyboardAvoiding의 keyboardSticky는 제거됐습니다. 타입 검사가 하나씩 짚어 줍니다.",
    },
    href: "/references/ui/overview",
  },
  {
    title: { en: "Imports that moved", ko: "옮겨진 import" },
    desc: {
      en: "The agent runtime moved from akanjs/store to akanjs/store/agent, the code-agent wire from akanjs/common to @akanjs/code/wire, and the pipeline plan contract to @akanjs/devkit/pipeline. Typecheck names each import, and the changelog lists them.",
      ko: "에이전트 런타임은 akanjs/store에서 akanjs/store/agent로, 코드 에이전트 wire는 akanjs/common에서 @akanjs/code/wire로, 파이프라인 plan 계약은 @akanjs/devkit/pipeline으로 옮겨졌습니다. 타입 검사가 import마다 알려 주고, 목록은 변경 로그에 있습니다.",
    },
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 3.5: 선언한 대로 지켜집니다 | Akan.js 블로그"
        : "Akan.js 3.5: what you declare is enforced | Akan.js Blog";
    const description =
      lang === "ko"
        ? "필드의 제한이 요청을 거부하고, 옵트인한 페이지는 레이아웃 없이 혼자 바뀌며, 모든 실패에 코드가 붙고, 폰 앱의 화면이 끊기지 않으며, 테스트가 실행 중인 서버에 닿습니다. 3.5.0에서 바뀐 것과 3.4에서 올릴 때 확인할 것을 정리했습니다."
        : "A field's limits now refuse a request, a page that opts in changes without its layouts, every failure carries a code, a phone app's pages hold together, and a test reaches the running server. What changed in 3.5.0, and what to check when you upgrade from 3.4.";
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
              <JellyKicker>Akan.js 3.5</JellyKicker>
            </div>
            <p className="mb-4 text-foreground/50 text-sm">
              {l.trans({ en: "Release note · Dec 20, 2026", ko: "릴리즈 노트 · 2026년 12월 20일" })}
            </p>
            <h1 className="font-black text-4xl leading-[1.08] md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 3.5: what you declare is enforced",
                ko: "Akan.js 3.5: 선언한 대로 지켜집니다",
              })}
            </h1>
            <p className="mt-6 text-foreground/70 text-lg leading-8">
              {l.trans({
                en: "3.5 is about saying a thing once and having it hold. A limit written on a field is now checked on the server, in the form and in the schema. A fact about a module, a platform or a native app has one owner that every tool reads. A failure carries a code instead of only a sentence. Along the way a phone app's pages stopped going blank, and a test can reach the server it runs against. This post walks through the changes in plain words, then lists what to check when you upgrade from 3.4.",
                ko: "3.5는 한 번 적은 것이 그대로 지켜지게 하는 릴리스입니다. 필드에 적은 제한은 이제 서버와 폼, 스키마에서 모두 검사됩니다. 모듈, 플랫폼, 네이티브 앱에 관한 사실은 주인이 하나이고 모든 도구가 그것을 읽습니다. 실패는 문장만이 아니라 코드를 가집니다. 그 과정에서 폰 앱의 화면이 비는 문제들이 사라졌고, 테스트는 자신이 상대하는 서버에 직접 닿을 수 있게 됐습니다. 이 글은 바뀐 것을 쉬운 말로 훑고, 3.4에서 올라올 때 확인할 것을 정리합니다.",
              })}
            </p>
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
                  <p className="font-black text-4xl text-primary">{item.value}</p>
                  <p className="mt-2 text-foreground/70 text-sm leading-6 group-hover:text-foreground">
                    {l.trans(item.label)}
                  </p>
                </a>
              ))}
            </div>
            <nav className="mt-6 flex flex-wrap gap-2">
              {features.map((feature) => (
                <a
                  key={feature.id}
                  href={`#v35-${feature.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(feature.nav)}
                </a>
              ))}
              <a
                href="#v35-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Upgrading from 3.4", ko: "3.4에서 올라올 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v35-features" title={l.trans({ en: "What's new", ko: "새로워진 것" })}>
              <p className="font-bold text-primary text-sm uppercase tracking-[0.2em]">
                {l.trans({ en: "What's new", ko: "새로워진 것" })}
              </p>
              <h2 className="mt-3 font-black text-3xl">
                {l.trans({ en: "Seven changes worth knowing", ko: "알아 둘 일곱 가지 변화" })}
              </h2>
            </Scroll.Slide>

            {features.map((feature, idx) => (
              <Scroll.Slide
                key={feature.id}
                id={`v35-${feature.id}`}
                title={l.trans(feature.nav)}
                className={idx === 0 ? "mt-12" : "mt-16"}
              >
                <p className="font-black font-mono text-primary text-sm">{String(idx + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 font-black text-3xl">{l.trans(feature.title)}</h3>
                <p className="mt-3 font-semibold text-foreground/85 text-lg leading-7">{l.trans(feature.lead)}</p>
                {feature.body.map((paragraph) => (
                  <p key={paragraph.en} className="mt-4 text-foreground/75 leading-7">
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
                        className="inline-flex items-center gap-1 font-semibold text-primary text-sm hover:underline"
                      >
                        {l.trans(link.label)} <BsArrowRight />
                      </Link>
                    ))}
                  </p>
                ) : null}
              </Scroll.Slide>
            ))}

            <Scroll.Slide
              id="v35-team"
              title={l.trans({ en: "For your team", ko: "개발팀이 느끼는 변화" })}
              className="mt-20"
            >
              <p className="font-bold text-primary text-sm uppercase tracking-[0.2em]">
                {l.trans({ en: "Everyday work", ko: "매일의 작업" })}
              </p>
              <h2 className="mt-3 font-black text-3xl">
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
                    <p className="mt-2 text-foreground/65 text-sm leading-6">{l.trans(item.desc)}</p>
                  </Link>
                ))}
              </div>
            </Scroll.Slide>

            <Scroll.Slide id="v35-performance" title={l.trans({ en: "Performance", ko: "성능" })} className="mt-20">
              <p className="font-bold text-primary text-sm uppercase tracking-[0.2em]">
                {l.trans({ en: "Performance", ko: "성능" })}
              </p>
              <h2 className="mt-3 font-black text-3xl">{l.trans({ en: "The numbers", ko: "숫자로 보기" })}</h2>
              <p className="mt-4 text-foreground/75 leading-7">
                {l.trans({
                  en: "3.5 is not a performance release, but three changes show up in numbers. Builds drop framework code a bundle never calls, which took 15.5 kB off both the console runtime and the first script a CSR page loads. The dev gateway behind akan start-ios and start-android now passes compression through, so a phone pulls the dev bundle compressed.",
                  ko: "3.5는 성능 릴리스가 아니지만, 세 가지 변화는 숫자로 드러납니다. 빌드가 번들이 부르지 않는 프레임워크 코드를 빼면서 콘솔 런타임과 CSR 페이지의 첫 스크립트가 각각 15.5 kB 줄었습니다. akan start-ios와 start-android 뒤의 개발 게이트웨이는 이제 압축을 그대로 전달해, 폰이 개발 번들을 압축된 채로 받습니다.",
                })}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-3">
                {performanceStats.map((stat) => (
                  <div key={stat.label.en} className="jelly-glass rounded-3xl p-5">
                    <p className="font-black text-4xl text-primary">{stat.value}</p>
                    <p className="mt-2 font-semibold text-foreground/80 text-sm leading-6">{l.trans(stat.label)}</p>
                    <p className="mt-1 font-mono text-foreground/45 text-xs">{stat.detail}</p>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-foreground/45 text-xs leading-5">
                {l.trans({
                  en: "Each size was measured before and after the change behind it. The dev bundle is one app's, plain against brotli. A tab under an async layout often drew past 300 ms on a phone, which showed the layout's loading fallback for a moment.",
                  ko: "각 크기는 해당 변경의 전과 후를 측정한 값입니다. 개발 번들은 한 앱의 값으로, 압축 없이 받을 때와 brotli로 받을 때를 비교했습니다. 비동기 레이아웃 아래의 탭은 폰에서 300 ms를 넘겨 그려지는 일이 잦았고, 그때마다 레이아웃의 로딩 폴백이 잠깐 보였습니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide id="v35-fixes" title={l.trans({ en: "Fixes", ko: "수정" })} className="mt-16">
              <h2 className="font-black text-2xl md:text-3xl">
                {l.trans({ en: "Fixed along the way", ko: "함께 고쳐진 것" })}
              </h2>
              <ul className="mt-6 list-disc space-y-3 pl-5 text-foreground/75 leading-7">
                {fixes.map((fix) => (
                  <li key={fix.en}>{l.trans(fix)}</li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide
              id="v35-upgrade"
              title={l.trans({ en: "Upgrading from 3.4", ko: "3.4에서 올라올 때" })}
              className="mt-16"
            >
              <h2 className="font-black text-2xl md:text-3xl">
                {l.trans({ en: "Upgrading from 3.4", ko: "3.4에서 올라올 때" })}
              </h2>
              <p className="mt-3 text-foreground/65 leading-7">
                {l.trans({
                  en: "3.5 keeps the requirements of 3.4: Bun 1.4.4 or newer and React 19.3.1. For now, stay on Bun 1.4.x with 3.5: on Bun 1.5, a page or layout you edit in a CSR dev page shows the change only after a reload. Production builds and SSR are not affected. Update the workspace, verify each app and library, and refresh the agent guide. Typecheck finds the removed and moved names. The first six items below are the ones it cannot find, so go through them before a deploy.",
                  ko: "3.5의 요구 사항은 3.4와 같습니다. Bun 1.4.4 이상과 React 19.3.1입니다. 다만 당분간 3.5는 Bun 1.4.x에서 쓰세요. Bun 1.5에서는 CSR 개발 페이지에서 페이지나 레이아웃을 고치면 새로고침해야 바뀐 내용이 보입니다. 프로덕션 빌드와 SSR은 영향이 없습니다. 워크스페이스를 업데이트하고, 앱과 라이브러리마다 verify를 돌리고, 에이전트 가이드를 새로 받으세요. 없어지거나 옮겨진 이름은 타입 검사가 찾아 줍니다. 아래 목록의 처음 여섯 항목은 타입 검사가 찾지 못하니, 배포 전에 확인하세요.",
                })}
              </p>
              <Code.Snippet className="mt-5 w-full" title="Terminal" code={upgradeSteps} showLineNumbers={false} />
              <ol className="mt-6 space-y-3">
                {upgradeChecks.map((check, idx) => (
                  <li key={check.title.en} className="jelly-glass flex gap-4 rounded-3xl p-4">
                    <span className="font-black font-mono text-primary text-sm">{idx + 1}</span>
                    <div className="min-w-0">
                      <p className="font-bold">{l.trans(check.title)}</p>
                      <p className="wrap-anywhere mt-1 text-foreground/65 text-sm leading-6">{l.trans(check.desc)}</p>
                      {check.href ? (
                        <Link
                          href={check.href}
                          className="mt-2 inline-flex items-center gap-1 font-semibold text-primary text-sm hover:underline"
                        >
                          {l.trans({ en: "Details", ko: "자세히" })} <BsArrowRight />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-6 text-foreground/65 leading-7">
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
