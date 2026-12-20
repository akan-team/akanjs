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
    href: "#v34-csr",
    value: "57%",
    label: { en: "less script read when a CSR app starts", ko: "CSR 앱이 시작할 때 읽는 스크립트 감소" },
  },
  {
    href: "#v34-features",
    value: "8",
    label: { en: "changes worth knowing", ko: "알아 둘 변화" },
  },
  {
    href: "#v34-static",
    value: "64 MB",
    label: { en: "one process serves an app without SSR", ko: "SSR 없는 앱을 서비스하는 프로세스 하나" },
  },
];

const features: Feature[] = [
  {
    id: "hosted",
    nav: { en: "Hosted apps", ko: "호스팅된 앱" },
    title: { en: "One server, many apps", ko: "서버 하나에 여러 앱" },
    lead: {
      en: "An app nobody is using costs no memory, and wakes in a fraction of a second.",
      ko: "아무도 쓰지 않는 앱은 메모리를 차지하지 않고, 1초도 안 되어 깨어납니다.",
    },
    body: [
      {
        en: "A server can now serve other built apps under a path of its own. Each one runs as a separate process with its own env and its own database. It starts at the first request under its path, 0.1 to 0.2 seconds for a small app, and stops once it has been idle. Its API, websocket, MCP endpoint and pages all work under that path.",
        ko: "이제 서버가 자기 경로 아래에서 다른 빌드된 앱들을 서비스할 수 있습니다. 앱마다 자기 env와 데이터베이스를 가진 별도 프로세스로 돕니다. 그 경로로 첫 요청이 올 때 시작하고(작은 앱은 0.1~0.2초), 한동안 쓰이지 않으면 멈춥니다. 앱의 API, 웹소켓, MCP 엔드포인트, 페이지가 모두 그 경로 아래에서 동작합니다.",
      },
      {
        en: "The host decides who gets in before any request reaches an app, and tells the app who is calling. It can also name a tenant, such as an organization, and each tenant then gets a process and data of its own. A stopped app is started again when one of its scheduled jobs is due.",
        ko: "어떤 요청이든 앱에 닿기 전에 호스트가 누구를 들여보낼지 정하고, 누가 부르는지 앱에 알려 줍니다. 조직 같은 테넌트를 지정할 수도 있고, 그러면 테넌트마다 프로세스와 데이터가 따로 생깁니다. 멈춰 있는 앱은 예약된 작업 시간이 되면 다시 시작됩니다.",
      },
    ],
    snippet: {
      title: "apps/myapp/lib/option.ts",
      code: `export const option = new AkanOption().hostApps({
  path: "/apps",
  apps: { ticket: { dir: "/srv/apps/ticket", env: ticketEnv } },
  admit: async (req) => {
    const session = await sessionOf(req);
    if (!session) return new Response("Sign in first", { status: 401 });
    return { tenant: session.orgId, context: { userId: session.userId } };
  },
});`,
    },
    links: [{ href: "/docs/core/runtime", label: { en: "Runtime", ko: "런타임" } }],
  },
  {
    id: "csr",
    nav: { en: "CSR start", ko: "CSR 시작" },
    title: { en: "A CSR app starts on less", ko: "CSR 앱은 더 적게 읽고 시작합니다" },
    lead: {
      en: "On a Galaxy S23, a 196-route app paints 25% sooner and holds 62% less memory.",
      ko: "Galaxy S23에서 라우트 196개 앱의 첫 화면이 25% 빨라지고 메모리는 62% 줄었습니다.",
    },
    body: [
      {
        en: "A CSR page, the kind a native app runs, used to be one script. The phone read all of it at every start, whichever screen the user opened. akan build now writes it as chunks, and a route's chunk is read the first time that route is visited. Each locale's texts are a file of their own, read only for the locale the page is in.",
        ko: "네이티브 앱이 실행하는 CSR 페이지는 지금까지 스크립트 하나였습니다. 사용자가 어떤 화면을 열든 폰은 시작할 때마다 전부를 읽었습니다. 이제 akan build는 이를 청크로 나눠 쓰고, 라우트의 청크는 그 라우트를 처음 방문할 때 읽습니다. 로케일별 문구는 각각 파일이 되어, 페이지가 쓰는 로케일의 것만 읽습니다.",
      },
      {
        en: "A small first script also sends the data requests the page made at its last start while the rest of the app is still loading, so the answers are often there by the time the page asks. A link prefetches its route's chunks, and an over-the-air update fetches only the chunks that changed.",
        ko: "작은 첫 스크립트는 앱의 나머지가 불러와지는 동안, 지난번 시작 때 페이지가 보낸 데이터 요청을 미리 보냅니다. 그래서 페이지가 요청할 때쯤이면 답이 이미 와 있는 경우가 많습니다. 링크는 자기 라우트의 청크를 미리 읽고, OTA 업데이트는 바뀐 청크만 받습니다.",
      },
    ],
    links: [{ href: "/docs/core/runtime", label: { en: "Runtime", ko: "런타임" } }],
  },
  {
    id: "static",
    nav: { en: "No SSR", ko: "SSR 없이" },
    title: { en: "A server that renders nothing", ko: "아무것도 렌더하지 않는 서버" },
    lead: {
      en: "An app that needs no server rendering runs in one small process.",
      ko: "서버 렌더가 필요 없는 앱은 작은 프로세스 하나로 돕니다.",
    },
    body: [
      {
        en: "Start a server with AKAN_SSR=false AKAN_CSR=true and it answers every page path with the built CSR document, beside the API. It starts no render worker, so the minimal sample app runs in a single 64 MB process. That suits an internal tool, a dashboard behind a sign-in, or a hosted app.",
        ko: "서버를 AKAN_SSR=false AKAN_CSR=true로 시작하면 API와 함께, 모든 페이지 경로에 빌드된 CSR 문서로 답합니다. 렌더 워커를 띄우지 않으므로 minimal 샘플 앱이 64MB 프로세스 하나로 돕니다. 사내 도구, 로그인 뒤의 대시보드, 호스팅된 앱에 맞습니다.",
      },
      {
        en: "A link preview or a crawler still needs a title. Hand the server one function and it writes the title, meta tags and canonical link of that document for each request, without rendering the page.",
        ko: "링크 미리보기나 크롤러에는 여전히 제목이 필요합니다. 서버에 함수 하나를 넘기면, 페이지를 렌더하지 않고도 요청마다 그 문서의 title, meta 태그, canonical 링크를 써 줍니다.",
      },
    ],
    snippet: { title: "Terminal", code: "AKAN_SSR=false AKAN_CSR=true bun main.js" },
    links: [
      { href: "/docs/core/runtime", label: { en: "Runtime", ko: "런타임" } },
      { href: "/references/akanjs/server", label: { en: "Server options", ko: "서버 옵션" } },
    ],
  },
  {
    id: "routes",
    nav: { en: "Routes", ko: "라우트" },
    title: { en: "Routes that draw less", ko: "덜 그리는 라우트" },
    lead: {
      en: "A tab bar is drawn once, and a pane a phone never shows is never built.",
      ko: "탭 바는 한 번만 그리고, 폰이 보여 주지 않는 패널은 만들지 않습니다.",
    },
    body: [
      {
        en: "In a native app every tab page used to carry its own copy of the layout around it. A layout marked keep is drawn once and stays while the pages under it change. A refresh can be limited to the page, so its layouts are left as they are.",
        ko: "네이티브 앱에서는 탭 페이지마다 자기를 감싼 레이아웃을 한 벌씩 가지고 있었습니다. keep으로 표시한 레이아웃은 한 번만 그려지고, 그 아래 페이지가 바뀌는 동안 그대로 남습니다. refresh를 페이지로 한정해 레이아웃은 그대로 둘 수도 있습니다.",
      },
      {
        en: "A page can also declare a breakpoint and receive whether the screen is that wide. A side pane only a tablet shows is then not drawn, loaded or subscribed on a phone, where hiding it with CSS still paid for all three.",
        ko: "페이지가 브레이크포인트를 선언하고, 화면이 그만큼 넓은지를 받을 수도 있습니다. 그러면 태블릿에서만 보이는 사이드 패널은 폰에서 그려지지도, 불러와지지도, 구독되지도 않습니다. CSS로 숨기면 이 세 가지 비용을 그대로 치렀습니다.",
      },
    ],
    snippet: {
      title: "page/orders/_index.tsx",
      code: `export default page()
  .breakpoint("md")
  .render(({ md }) => (md ? <OrdersWithDetail /> : <OrderList />));`,
    },
    links: [{ href: "/cheatsheet/mobile/ui", label: { en: "Native UI", ko: "네이티브 UI" } }],
  },
  {
    id: "widgets",
    nav: { en: "Widgets", ko: "위젯" },
    title: { en: "Widgets, Live Activities and controls", ko: "위젯, 라이브 액티비티, 컨트롤" },
    lead: {
      en: "Your app shows up on the home screen and the lock screen, with no Swift or Kotlin.",
      ko: "Swift나 Kotlin 없이, 앱이 홈 화면과 잠금 화면에 나타납니다.",
    },
    body: [
      {
        en: "A native target declares its widgets in akan.config.ts, and the page stores what each one shows: a small tree of text, images, progress bars and timers, and the data to fill it. The same template draws an iOS home or lock screen widget and an Android home screen widget.",
        ko: "네이티브 타깃은 akan.config.ts에 위젯을 선언하고, 각 위젯이 보여 줄 것은 페이지가 저장합니다. 텍스트, 이미지, 진행 막대, 타이머로 된 작은 트리와 그것을 채울 데이터입니다. 같은 템플릿이 iOS 홈·잠금 화면 위젯과 Android 홈 화면 위젯을 그립니다.",
      },
      {
        en: "A delivery or a timer can run as an iOS Live Activity, and as an Android Live Update from the same template, and the server can update it while the app sleeps. A widget can carry buttons, and iOS 18 Control Center controls are declared the same way.",
        ko: "배달이나 타이머는 iOS 라이브 액티비티로, 같은 템플릿으로 Android Live Update로 띄울 수 있고, 앱이 잠든 동안에도 서버가 갱신할 수 있습니다. 위젯에 버튼을 넣을 수 있고, iOS 18 제어 센터 컨트롤도 같은 방식으로 선언합니다.",
      },
    ],
    snippet: {
      title: "apps/myapp/webkit/useOrderWidget.tsx",
      code: `import { w, widget } from "akanjs/client/native/widget";

const template = {
  default: w.vstack([w.text("{{title}}", { font: "headline" }), w.progress("progress")]),
  url: "myapp://orders/{{id}}",
};

await widget.setTemplate({ kind: "order", template });
await widget.setData({ kind: "order", data: order });`,
    },
    links: [{ href: "/cheatsheet/mobile/widgets", label: { en: "Widgets", ko: "위젯" } }],
  },
  {
    id: "desktop",
    nav: { en: "Desktop", ko: "데스크톱" },
    title: {
      en: "Desktop apps: a companion window, and releases like a phone's",
      ko: "데스크톱 앱: 컴패니언 창, 그리고 폰 앱 같은 릴리스",
    },
    lead: {
      en: "A small window that floats over other apps, and an update that can be rolled back.",
      ko: "다른 앱 위에 떠 있는 작은 창, 그리고 되돌릴 수 있는 업데이트.",
    },
    body: [
      {
        en: "A desktop window can now be a small transparent companion: it stays on top, sits above the Dock, takes a click without pulling the whole app forward, and can stay out of screen recordings. That is the shape of an assistant, a timer or a now-playing bar.",
        ko: "이제 데스크톱 창을 작고 투명한 컴패니언으로 만들 수 있습니다. 항상 위에 있고, Dock보다 위에 놓이며, 클릭해도 앱 전체가 앞으로 나오지 않고, 화면 녹화에 찍히지 않게 할 수 있습니다. 어시스턴트, 타이머, 재생 중 막대에 맞는 모양입니다.",
      },
      {
        en: "A desktop app is also released the way a phone app already was. It reports whether an update was applied, an update can be signed on a machine that holds no key, a bad release can be rolled back, the pipeline has a step for it, and a Linux install updates itself.",
        ko: "데스크톱 앱도 폰 앱과 같은 방식으로 릴리스합니다. 업데이트가 적용됐는지 보고하고, 키가 없는 머신에서 업데이트를 서명할 수 있으며, 잘못된 릴리스는 되돌릴 수 있고, 파이프라인에 이를 위한 단계가 있으며, Linux 설치본은 스스로 업데이트합니다.",
      },
    ],
    snippet: { title: "Terminal", code: "akan pack-update myapp --platform desktop" },
    links: [{ href: "/cheatsheet/mobile/desktop-release", label: { en: "Desktop release", ko: "데스크톱 릴리스" } }],
  },
  {
    id: "servers",
    nav: { en: "Servers", ko: "서버 전환" },
    title: { en: "One build, several servers", ko: "빌드 하나로 여러 서버" },
    lead: {
      en: "The same store build can talk to another region or a customer's own server.",
      ko: "같은 스토어 빌드가 다른 리전이나 고객사 자체 서버와 통신할 수 있습니다.",
    },
    body: [
      {
        en: "A native build now calls the server its target names and prints which one it chose, so a build never quietly points at the wrong address. A target can also list other servers it may talk to, and the app can switch to one of them while it runs. Each server keeps its own sign-in, so switching back does not sign the user out.",
        ko: "이제 네이티브 빌드는 타깃이 지정한 서버를 호출하고 어느 서버를 골랐는지 출력하므로, 빌드가 조용히 엉뚱한 주소를 가리키는 일이 없습니다. 타깃은 통신해도 되는 다른 서버 목록을 가질 수 있고, 앱은 실행 중에 그중 하나로 전환할 수 있습니다. 서버마다 로그인이 따로 유지되므로, 되돌아와도 로그아웃되지 않습니다.",
      },
    ],
    snippet: {
      title: "apps/myapp/webkit/useRegion.tsx",
      code: `await setServerOrigin("https://eu.myapp.com", { persist: true });`,
    },
    links: [{ href: "/cheatsheet/mobile/setup", label: { en: "Native setup", ko: "네이티브 설정" } }],
  },
  {
    id: "code",
    nav: { en: "akan code", ko: "akan code" },
    title: {
      en: "akan code works in any folder, and in the background",
      ko: "어느 폴더에서나, 백그라운드에서도 도는 akan code",
    },
    lead: {
      en: "The coding agent leaves the workspace and survives a cut reply.",
      ko: "코딩 에이전트가 워크스페이스 밖에서도 돌고, 답이 끊겨도 이어 갑니다.",
    },
    body: [
      {
        en: "The office profile runs the agent in any folder, not only an Akan workspace, with a lean prompt and no terminal UI, which is how another program drives it. In that mode a sub-agent can work in the background while the main conversation goes on, and can be listed, stopped and resumed.",
        ko: "office 프로필은 Akan 워크스페이스가 아닌 어느 폴더에서나, 가벼운 프롬프트로 터미널 UI 없이 에이전트를 실행합니다. 다른 프로그램이 에이전트를 구동하는 방식입니다. 이 모드에서는 메인 대화가 이어지는 동안 서브 에이전트가 백그라운드에서 일할 수 있고, 목록을 보고 멈추고 재개할 수 있습니다.",
      },
      {
        en: "The engine also recovers from more on its own: it continues a reply the model cut short, repairs a tool call that came back malformed, and checks the summary it writes when it compacts a long conversation.",
        ko: "엔진이 스스로 복구하는 범위도 넓어졌습니다. 모델이 중간에 끊은 답을 이어 가고, 형식이 깨져 돌아온 도구 호출을 고치며, 긴 대화를 압축할 때 쓰는 요약을 검사합니다.",
      },
    ],
    snippet: { title: "Terminal", code: "akan code --profile office --rpc true" },
    links: [{ href: "/references/cli/code", label: { en: "akan code", ko: "akan code" } }],
  },
];

const teamImprovements: Improvement[] = [
  {
    title: { en: "add-field reaches a library", ko: "라이브러리까지 닿는 add-field" },
    desc: {
      en: "The add-field and add-enum-field workflows now work on a library module, and --optional writes an optional field.",
      ko: "add-field와 add-enum-field 워크플로가 라이브러리 모듈에서도 동작하고, --optional로 선택 필드를 씁니다.",
    },
    href: "/references/cli/workflow",
  },
  {
    title: { en: "Preview names a sign-in wall", ko: "로그인 벽을 알려 주는 미리 보기" },
    desc: {
      en: "akan preview marks a page that stopped at a sign-in form as auth instead of ok, and says what to configure to get past it.",
      ko: "akan preview가 로그인 폼에서 멈춘 페이지를 ok가 아니라 auth로 표시하고, 넘어가려면 무엇을 설정할지 알려 줍니다.",
    },
    href: "/references/cli/application",
  },
  {
    title: { en: "Migrations that cannot be undone say so", ko: "되돌릴 수 없는 마이그레이션은 그렇다고 말합니다" },
    desc: {
      en: "Mark a migration irreversible with a reason and its rollback is refused, instead of running and restoring nothing.",
      ko: "마이그레이션에 이유와 함께 irreversible을 표시하면, 롤백이 실행되어 아무것도 복구하지 못하는 대신 거부됩니다.",
    },
    href: "/cheatsheet/dev/migration",
  },
  {
    title: { en: "Sort keys an agent can read", ko: "에이전트가 읽을 수 있는 정렬 키" },
    desc: {
      en: "A list's sort argument names its keys in the MCP tool schema, OpenAPI and the API explorer, so a client picks one instead of guessing.",
      ko: "목록의 sort 인자가 MCP 도구 스키마, OpenAPI, API 탐색기에 키 이름을 적어 주므로, 클라이언트가 추측하지 않고 고릅니다.",
    },
    href: "/cheatsheet/interface/mcp",
  },
  {
    title: { en: "A sleeping dev server wakes on save", ko: "저장하면 깨어나는 개발 서버" },
    desc: {
      en: "A dev server suspended for idleness also checks source files every 2 seconds, so a save wakes it even when macOS reports the change late.",
      ko: "쉬느라 멈춘 개발 서버가 2초마다 소스 파일도 확인하므로, macOS가 변경을 늦게 알려도 저장하면 깨어납니다.",
    },
    href: "/references/cli/application",
  },
  {
    title: { en: "Dev commands clean up on SIGTERM", ko: "SIGTERM에도 정리하는 개발 명령" },
    desc: {
      en: "akan start-desktop, start-ios, start-android and akan start --dbup stop the app and the local database on SIGTERM and SIGHUP, as they did on Ctrl+C.",
      ko: "akan start-desktop, start-ios, start-android, akan start --dbup이 Ctrl+C 때처럼 SIGTERM과 SIGHUP에도 앱과 로컬 데이터베이스를 멈춥니다.",
    },
    href: "/references/cli/application",
  },
];

const performanceStats: Stat[] = [
  {
    value: "−57%",
    label: { en: "script a 196-route CSR app reads at start", ko: "라우트 196개 CSR 앱이 시작할 때 읽는 스크립트" },
    detail: "17.5 MB → 7.6 MB",
  },
  {
    value: "−62%",
    label: { en: "JS heap after that app starts", ko: "그 앱이 시작한 뒤의 JS 힙" },
    detail: "125 MB → 48 MB",
  },
  {
    value: "−25%",
    label: { en: "first paint of that app", ko: "그 앱의 첫 화면" },
    detail: "1.55 s → 1.17 s",
  },
  {
    value: "−14%",
    label: {
      en: "first paint of a two-locale app, with per-locale texts",
      ko: "로케일별 문구를 쓴 로케일 두 개 앱의 첫 화면",
    },
    detail: "1.2 s → 1.03 s",
  },
  {
    value: "64 MB",
    label: { en: "the minimal app without SSR, in one process", ko: "SSR 없는 minimal 앱, 프로세스 하나" },
    detail: "AKAN_SSR=false AKAN_CSR=true",
  },
  {
    value: "0.2 s",
    label: { en: "to start a small hosted app, at most", ko: "작은 호스팅된 앱이 시작하는 데 걸리는 최대 시간" },
    detail: "0.1 s – 0.2 s",
  },
];

const fixes: Phrase[] = [
  {
    en: "A model whose slice declares no list no longer makes every page answer 500 while akan verify and akan test passed.",
    ko: "slice에 목록을 선언하지 않은 모델이 있으면 akan verify와 akan test는 통과하는데 모든 페이지가 500으로 답하던 문제가 사라졌습니다.",
  },
  {
    en: "A workspace that installed akanjs from npm builds the framework's own client components, such as the fallback a loading view shows at the press.",
    ko: "npm에서 akanjs를 설치한 워크스페이스에서도, 누르는 즉시 뜨는 로딩 화면 같은 프레임워크 자체 클라이언트 컴포넌트가 빌드됩니다.",
  },
  {
    en: "The framework's own not-found and error pages no longer overflow a phone-width screen.",
    ko: "프레임워크가 제공하는 not-found와 에러 페이지가 폰 너비 화면을 넘치지 않습니다.",
  },
  {
    en: "On Windows a gateway serves from a long runtime folder, where a socket path used to be too long to bind.",
    ko: "Windows에서 런타임 폴더 경로가 길어도 게이트웨이가 서비스합니다. 전에는 소켓 경로가 너무 길어 바인드하지 못했습니다.",
  },
  {
    en: "A desktop build rebuilds the native shell after an akanjs upgrade, where a kept build folder used to reuse the previous release's shell.",
    ko: "akanjs를 올린 뒤의 데스크톱 빌드가 네이티브 셸을 다시 빌드합니다. 전에는 남아 있던 빌드 폴더에서 이전 릴리스의 셸을 재사용했습니다.",
  },
  {
    en: "A tool with no parameters no longer makes Anthropic refuse the agent's whole turn.",
    ko: "매개변수가 없는 도구 때문에 Anthropic이 에이전트의 턴 전체를 거부하던 문제가 사라졌습니다.",
  },
];

const upgradeSteps = `akan update
akan verify <app-or-lib>
akan agent install`;

const upgradeChecks: UpgradeCheck[] = [
  {
    title: { en: "Native apps need iOS 18.4 and WebView 122", ko: "네이티브 앱은 iOS 18.4와 WebView 122가 필요합니다" },
    desc: {
      en: "iOS builds target 18.4 and later (it was 16.0), so iPhone 8, 8 Plus and X are no longer served. android.minWebViewVersion defaults to 122 and takes no lower value: remove the key or raise it. Below those versions every query and mutation failed before it was sent. Rebuild the app.",
      ko: "iOS 빌드의 대상은 18.4 이상입니다(전에는 16.0). iPhone 8, 8 Plus, X는 더 이상 지원되지 않습니다. android.minWebViewVersion의 기본값은 122이고 더 낮은 값은 받지 않으니, 키를 지우거나 값을 올리세요. 그 아래 버전에서는 모든 쿼리와 뮤테이션이 전송 전에 실패했습니다. 앱을 다시 빌드하세요.",
    },
    href: "/cheatsheet/mobile/setup",
  },
  {
    title: { en: "Copy csr/_akan with the CSR pages", ko: "CSR 페이지와 함께 csr/_akan을 복사하세요" },
    desc: {
      en: "A built CSR page loads its chunks and texts from csr/_akan/. A deployment that copied only csr/*.html out of the build copies that folder too.",
      ko: "빌드된 CSR 페이지는 청크와 문구를 csr/_akan/에서 불러옵니다. 빌드에서 csr/*.html만 복사하던 배포는 그 폴더도 함께 복사해야 합니다.",
    },
  },
  {
    title: { en: "Reads at start may run once more", ko: "시작할 때의 조회는 한 번 더 실행될 수 있습니다" },
    desc: {
      en: "A query a CSR page calls at start is sent early at the next start, so it runs one extra time after the page stops asking for it. A read that is not safe to repeat should be a mutation.",
      ko: "CSR 페이지가 시작할 때 부르는 쿼리는 다음 시작 때 미리 전송되므로, 페이지가 더 이상 부르지 않게 된 뒤에도 한 번 더 실행됩니다. 반복하면 안 되는 조회는 뮤테이션이어야 합니다.",
    },
  },
  {
    title: {
      en: "AKAN_SSR=false with AKAN_CSR=true serves pages",
      ko: "AKAN_SSR=false와 AKAN_CSR=true는 페이지를 서비스합니다",
    },
    desc: {
      en: "A deployment that set both used to serve the API alone and now serves the CSR document too. Drop AKAN_CSR to keep it API-only.",
      ko: "둘 다 설정한 배포는 전에는 API만 서비스했고, 이제는 CSR 문서도 서비스합니다. API 전용으로 두려면 AKAN_CSR을 빼세요.",
    },
    href: "/docs/core/runtime",
  },
  {
    title: { en: "Check which server a native build calls", ko: "네이티브 빌드가 어느 서버를 부르는지 확인하세요" },
    desc: {
      en: "An app whose routes name a domain now calls that domain; the build prints the address it chose. To keep the address a store build already uses, set the target's serverUrl or AKAN_PUBLIC_SERVER_URL.",
      ko: "routes에 도메인을 적은 앱은 이제 그 도메인을 호출하고, 빌드가 고른 주소를 출력합니다. 이미 배포된 스토어 빌드의 주소를 유지하려면 타깃의 serverUrl이나 AKAN_PUBLIC_SERVER_URL을 설정하세요.",
    },
    href: "/cheatsheet/mobile/setup",
  },
  {
    title: { en: "Desktop apps post update reports", ko: "데스크톱 앱도 업데이트 리포트를 보냅니다" },
    desc: {
      en: "An endpoint at updates.report.url now hears from desktop apps as well, with platform macos, windows or linux and two new fields. An endpoint that rejects unknown values should accept them.",
      ko: "updates.report.url의 엔드포인트는 이제 데스크톱 앱의 리포트도 받습니다. platform은 macos, windows, linux이고 필드가 두 개 늘었습니다. 모르는 값을 거부하는 엔드포인트는 이 값들을 받도록 고치세요.",
    },
    href: "/cheatsheet/mobile/desktop-release",
  },
  {
    title: {
      en: "An allowed-origin change takes two hours on phones",
      ko: "허용 origin 변경은 폰에서 두 시간 걸립니다",
    },
    desc: {
      en: "A native app keeps a preflight answer for two hours, so after a server changes the origins it allows, an Android app may hold the old answer that long.",
      ko: "네이티브 앱은 preflight 응답을 두 시간 동안 보관합니다. 서버가 허용 origin을 바꾼 뒤에도 Android 앱은 그동안 이전 응답을 쓸 수 있습니다.",
    },
  },
  {
    title: { en: "Types that gained a member", ko: "멤버가 늘어난 타입" },
    desc: {
      en: "A switch that TypeScript checks for exhaustiveness, or a test fake built by hand, needs the new cases and fields. Typecheck points at each one, and the changelog lists the types.",
      ko: "TypeScript가 빠짐없이 검사하는 switch나 손으로 만든 테스트 fake에는 새 case와 필드가 필요합니다. 타입 검사가 하나씩 짚어 주고, 해당 타입 목록은 변경 로그에 있습니다.",
    },
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 3.4: 서버 하나에 여러 앱, 더 빨리 뜨는 앱 | Akan.js 블로그"
        : "Akan.js 3.4: many apps on one server, apps that start faster | Akan.js Blog";
    const description =
      lang === "ko"
        ? "서버 하나가 다른 앱들을 필요할 때만 띄워 서비스하고, CSR 앱은 더 적게 읽고 시작하며, 네이티브 앱은 위젯과 라이브 액티비티를 얻고, 데스크톱 앱은 폰 앱처럼 릴리스됩니다. 3.4.0에서 바뀐 것과 3.3에서 올릴 때 확인할 것을 정리했습니다."
        : "One server serves other apps and starts each only when it is asked for, a CSR app reads less before it starts, native apps get widgets and Live Activities, and a desktop app is released the way a phone app is. What changed in 3.4.0, and what to check when you upgrade from 3.3.";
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
              <JellyKicker>Akan.js 3.4</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note · Dec 13, 2026", ko: "릴리즈 노트 · 2026년 12월 13일" })}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 3.4: many apps on one server, apps that start faster",
                ko: "Akan.js 3.4: 서버 하나에 여러 앱, 더 빨리 뜨는 앱",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "3.4 is about where an app runs. One server can now serve many small apps and start each only when someone asks for it. An app that runs inside a phone starts on less script and less memory. And a native app reaches past its own window: widgets on the home screen, a Live Activity on the lock screen, a small desktop window that stays on top. This post walks through the changes in plain words, then lists what to check when you upgrade from 3.3.",
                ko: "3.4는 앱이 어디에서 도는가에 관한 릴리스입니다. 서버 하나가 작은 앱 여러 개를 서비스하면서, 누군가 요청할 때만 각 앱을 띄울 수 있습니다. 폰 안에서 도는 앱은 더 적은 스크립트와 메모리로 시작합니다. 네이티브 앱은 자기 창 바깥까지 닿습니다. 홈 화면의 위젯, 잠금 화면의 라이브 액티비티, 항상 위에 떠 있는 작은 데스크톱 창입니다. 이 글은 바뀐 것을 쉬운 말로 훑고, 3.3에서 올라올 때 확인할 것을 정리합니다.",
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
                  href={`#v34-${feature.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(feature.nav)}
                </a>
              ))}
              <a
                href="#v34-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Upgrading from 3.3", ko: "3.3에서 올라올 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v34-features" title={l.trans({ en: "What's new", ko: "새로워진 것" })}>
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "What's new", ko: "새로워진 것" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Eight changes worth knowing", ko: "알아 둘 여덟 가지 변화" })}
              </h2>
            </Scroll.Slide>

            {features.map((feature, idx) => (
              <Scroll.Slide
                key={feature.id}
                id={`v34-${feature.id}`}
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
              id="v34-team"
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

            <Scroll.Slide id="v34-performance" title={l.trans({ en: "Performance", ko: "성능" })} className="mt-20">
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Performance", ko: "성능" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">{l.trans({ en: "The numbers", ko: "숫자로 보기" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "The CSR figures come from a production app of 196 routes on a Galaxy S23. The page used to be one script that the phone read in full at every start; it is now chunks, and a route's chunk is read at its first visit. A dictionary file per locale then took a two-locale app's first paint down again.",
                  ko: "CSR 수치는 라우트 196개인 프로덕션 앱을 Galaxy S23에서 잰 값입니다. 전에는 페이지가 스크립트 하나였고 폰이 시작할 때마다 전부 읽었습니다. 이제는 청크로 나뉘고, 라우트의 청크는 처음 방문할 때 읽습니다. 그 뒤 로케일별 사전 파일이 로케일 두 개인 앱의 첫 화면을 한 번 더 줄였습니다.",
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
                  en: "Each figure was measured before and after the change behind it. The hosted app start is the time from the first request to a small app's answer.",
                  ko: "각 수치는 해당 변경의 전과 후를 측정한 값입니다. 호스팅된 앱의 시작 시간은 첫 요청부터 작은 앱이 응답하기까지 걸린 시간입니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide id="v34-fixes" title={l.trans({ en: "Fixes", ko: "수정" })} className="mt-16">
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
              id="v34-upgrade"
              title={l.trans({ en: "Upgrading from 3.3", ko: "3.3에서 올라올 때" })}
              className="mt-16"
            >
              <h2 className="text-2xl font-black md:text-3xl">
                {l.trans({ en: "Upgrading from 3.3", ko: "3.3에서 올라올 때" })}
              </h2>
              <p className="mt-3 leading-7 text-foreground/65">
                {l.trans({
                  en: "3.4 keeps the requirements of 3.3: Bun 1.4.4 or newer and React 19.3.1. Update the workspace, verify each app and library, and refresh the agent guide. A web-only app has little to do. An app with a native target or a CSR build should go through the list below before it is released.",
                  ko: "3.4의 요구 사항은 3.3과 같습니다. Bun 1.4.4 이상과 React 19.3.1입니다. 워크스페이스를 업데이트하고, 앱과 라이브러리마다 verify를 돌리고, 에이전트 가이드를 새로 받으세요. 웹만 있는 앱은 할 일이 거의 없습니다. 네이티브 타깃이나 CSR 빌드가 있는 앱은 릴리스 전에 아래 목록을 확인하세요.",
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
                  en: "The changelog has every option, flag and changed type, including the notes for agents, stores and pipeline executors that most apps will not need.",
                  ko: "모든 옵션과 플래그, 바뀐 타입은 변경 로그에 있습니다. 대부분의 앱에는 필요 없는 에이전트, 스토어, 파이프라인 실행기 관련 안내도 거기에 있습니다.",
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
