import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "akanjs/client | Akan.js" : "akanjs/client | Akan.js";
    const description =
      lang === "ko"
        ? "route chain과 router, cn, 인증 helper, 기기 접근, 폰트 선언."
        : "The route chain, router, cn, auth helpers, device access and font declarations.";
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
    const chip = "mt-2 block overflow-x-auto whitespace-nowrap rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs";

    const exportRows = [
      {
        name: ["page", "layout", "rootLayout"],
        desc: l.trans({
          en: "The route chain: the one default export of every route file.",
          ko: "route chain입니다. 모든 route 파일이 default export 하나로 내보내는 것입니다.",
        }),
      },
      {
        name: "PageConfig",
        desc: l.trans({
          en: "What `.config()` takes: transition, safe area, cache and SSR mode.",
          ko: "`.config()`가 받는 설정입니다. transition, safe area, cache, SSR 방식을 정합니다.",
        }),
      },
      {
        name: "router",
        desc: l.trans({
          en: "Moves between routes and adds the locale and basePath for you.",
          ko: "route 사이를 이동합니다. locale과 basePath는 알아서 붙습니다.",
        }),
      },
      {
        name: "cn",
        desc: l.trans({
          en: "Joins class names and resolves Tailwind conflicts.",
          ko: "class 이름을 합치고 Tailwind 충돌을 정리합니다.",
        }),
      },
      {
        name: ["ModelProps", "ModelsProps"],
        desc: l.trans({
          en: "Prop types for components that draw one record or a list.",
          ko: "레코드 하나 또는 목록을 그리는 컴포넌트의 props 타입입니다.",
        }),
      },
      {
        name: ["usePage", "msg", "Err", "fetch", "sig"],
        desc: l.trans({
          en: "Runtime proxies without your app's types. Import the typed ones from `@apps/<app>/client`.",
          ko: "앱의 타입이 붙지 않은 런타임 프록시입니다. 타입이 붙은 것은 `@apps/<app>/client`에서 import합니다.",
        }),
      },
      {
        name: ["getCookie", "getAccount", "getAuthToken"],
        desc: l.trans({
          en: "Read cookies, the auth token and the signed-in account.",
          ko: "cookie, 인증 토큰, 로그인한 계정을 읽습니다.",
        }),
      },
      {
        name: ["setAuth", "initAuth", "resetAuth"],
        desc: l.trans({
          en: "Save or clear the auth token in fetch, the cookie and storage at once.",
          ko: "fetch, cookie, storage에 있는 인증 토큰을 한 번에 저장하거나 지웁니다.",
        }),
      },
      {
        name: "resolveServerUrl",
        desc: l.trans({
          en: "Puts a stored `/api/…` URL on the server's origin when a CSR page is served elsewhere, such as in a desktop app.",
          ko: "CSR 페이지가 데스크톱 앱처럼 다른 곳에서 뜰 때, 저장된 `/api/…` URL을 서버 origin의 URL로 바꿉니다.",
        }),
      },
      {
        name: ["usePendingNavigation", "PendingLocation"],
        desc: l.trans({
          en: "The `{ href, pathname, path, searchParams }` a navigation is loading, from the press until its page or `.loading()` shows, for a skeleton or dimmed pane. `null` otherwise, and for a page the browser already holds.",
          ko: "내비게이션이 불러오는 중인 위치 `{ href, pathname, path, searchParams }`입니다. 누른 순간부터 새 페이지나 `.loading()`이 보일 때까지 값이 있어, 스켈레톤을 띄우거나 영역을 흐리게 할 때 씁니다. 그 밖에는, 그리고 브라우저가 이미 가진 페이지로 갈 때는 `null`입니다.",
        }),
      },
      {
        name: "Device",
        desc: l.trans({
          en: "Platform, safe area, keyboard, haptics and scroll of the device.",
          ko: "기기의 platform, safe area, 키보드, 햅틱, 스크롤을 다룹니다.",
        }),
      },
      {
        name: "Font",
        desc: l.trans({
          en: "The type of one font entry in `rootLayout().fonts([...])`.",
          ko: "`rootLayout().fonts([...])`에 넣는 폰트 항목 하나의 타입입니다.",
        }),
      },
      {
        name: "isMcpView",
        desc: l.trans({
          en: "True when the page runs as an MCP App view inside an agent host's chat, where it posts nothing to its parent frame.",
          ko: "페이지가 agent 호스트 채팅 안의 MCP App view로 실행 중이면 true입니다. 이때는 부모 프레임에 아무 메시지도 보내지 않습니다.",
        }),
      },
      {
        name: ["breakpointQuery", "TailwindBreakpoint"],
        desc: l.trans({
          en: "The media query Tailwind's `md:` (or, with `{ below: true }`, `max-md:`) matches, for `matchMedia` in a component.",
          ko: "Tailwind의 `md:`(또는 `{ below: true }`이면 `max-md:`)가 맞추는 media query입니다. 컴포넌트에서 `matchMedia`에 씁니다.",
        }),
      },
      {
        name: ["transitionTypes", "TransitionType", "ResponsiveValue"],
        desc: l.trans({
          en: "The page transitions `.config({ transition })` takes, and the type of a value per breakpoint.",
          ko: "`.config({ transition })`가 받는 페이지 전환 목록과, breakpoint마다 두는 값의 타입입니다.",
        }),
      },
      {
        name: ["resolveRouteModule", "isRouteDefinition"],
        desc: l.trans({
          en: "Used by route loaders. App code never calls them.",
          ko: "route loader가 쓰는 함수입니다. 앱 코드에서는 호출하지 않습니다.",
        }),
      },
    ];

    const routerRows = [
      {
        name: "push(href, { scrollToTop, shallow, external })",
        desc: l.trans({
          en: "Goes to a route and adds a history entry. A URL on another origin is refused unless `external: true`. Browser only; on the server, use `redirect()`.",
          ko: "route로 이동하고 history 항목을 하나 추가합니다. 다른 origin의 URL은 `external: true` 없이는 거부합니다. 브라우저에서만 되며, 서버에서는 `redirect()`를 씁니다.",
        }),
      },
      {
        name: "replace(href, { shallow, external })",
        desc: l.trans({
          en: "Goes to a route in place of the current history entry. Takes `external` as `push` does. Browser only; on the server, use `redirect()`.",
          ko: "현재 history 항목을 바꾸면서 이동합니다. `external`은 `push`와 같습니다. 브라우저에서만 되며, 서버에서는 `redirect()`를 씁니다.",
        }),
      },
      {
        name: "back()",
        desc: l.trans({ en: "Goes back one entry. Browser only.", ko: "한 단계 뒤로 갑니다. 브라우저에서만 됩니다." }),
      },
      {
        name: "postPathChange(change)",
        desc: l.trans({
          en: "Tells the frame that embeds this page where it went: a new path, or `{ page }` of a paginated list. Posts nothing in an MCP App view.",
          ko: "이 페이지를 embed한 프레임에 어디로 갔는지 알립니다. 새 경로나 페이지 목록의 `{ page }`입니다. MCP App view에서는 아무것도 보내지 않습니다.",
        }),
      },
      {
        name: "backOrFallback(href?)",
        desc: l.trans({
          en: "Goes back, or replaces with `href` when there is no history. Defaults to the index path. A browser tab this app opened, with nothing to go back to, is closed instead.",
          ko: "뒤로 갈 기록이 있으면 뒤로 가고, 없으면 `href`로 교체합니다. 기본값은 index 경로입니다. 이 앱이 연 브라우저 탭이고 돌아갈 기록이 없으면 대신 그 탭을 닫습니다.",
        }),
      },
      {
        name: "backOrReplace(href)",
        desc: l.trans({
          en: "Leaves a page state a `push` opened in the query (a record in `?id=`): goes back when the entry under this one is `href`, else replaces this entry with `href`, keeping the scroll. Browser only.",
          ko: "`push`로 쿼리에 연 페이지 상태(예: `?id=`의 레코드)를 닫습니다. 바로 아래 기록이 `href`이면 뒤로 가고, 아니면 스크롤 위치를 둔 채 현재 기록을 `href`로 교체합니다. 브라우저에서만 됩니다.",
        }),
      },
      {
        name: "refresh({ scope })",
        desc: l.trans({
          en: 'Renders the current route again: its guards, layouts and page. `{ scope: "page" }` renders the page alone and keeps the layouts and the guards\' verdict, for a change only the page shows; in a native app that skips every read the layouts make. On the web one request answers the whole route, so scope is only a hint. Browser only.',
          ko: '현재 route를 다시 렌더링합니다. guard, layout, page가 모두 다시 돕니다. `{ scope: "page" }`는 page만 다시 그리고 layout과 guard 판정은 그대로 둡니다. page에만 보이는 변화에 쓰며, native 앱에서는 layout이 하는 읽기가 전부 빠집니다. 웹에서는 요청 하나가 route 전체를 답하므로 scope는 힌트일 뿐입니다. 브라우저에서만 됩니다.',
        }),
      },
      {
        name: "redirect(href, { method, status, external })",
        desc: l.trans({
          en: "On the server, answers with a redirect (307 by default). In the browser, navigates: a guard's or a render's first one counts, and 20 in a row that end nowhere show an error page. A URL on another origin goes to the index path instead unless `external: true`.",
          ko: "서버에서는 redirect로 응답하고(기본 307), 브라우저에서는 이동합니다. 이때 guard나 render가 처음 부른 것만 유효하며, 20번을 이어 가도 끝나지 않으면 오류 화면을 보여 줍니다. 다른 origin의 URL은 `external: true`가 없으면 대신 index 경로로 갑니다.",
        }),
      },
      {
        name: "notFound()",
        desc: l.trans({
          en: 'Shows the nearest layout\'s .notFound() view with a 404. Raised in a body under a .loading() after the page has begun streaming, the view still shows but a browser keeps status 200; crawlers and ssr: "block" routes get the 404.',
          ko: '가장 가까운 layout의 .notFound() 화면을 404와 함께 보여 줍니다. .loading() 아래의 body에서 페이지가 스트리밍을 시작한 뒤에 부르면 화면은 그대로 나오지만 브라우저는 200 상태를 받고, 크롤러와 ssr: "block" route는 404를 받습니다.',
        }),
      },
      {
        name: "isNotFoundView()",
        desc: l.trans({
          en: "Whether the page on screen is the not-found view, drawn for an unmatched path or a `notFound()`.",
          ko: "지금 화면이 not-found 화면인지 알려 줍니다. 맞는 페이지가 없는 경로나 `notFound()`가 그리는 화면입니다.",
        }),
      },
      {
        name: "setLang(lang)",
        desc: l.trans({
          en: "Switches the locale and stays on the same route. The app starts in it next time, unless the address names another. Browser only.",
          ko: "같은 route에 머문 채 locale만 바꿉니다. 주소가 다른 locale을 가리키지 않으면 다음 실행에도 이 locale로 시작합니다. 브라우저에서만 됩니다.",
        }),
      },
      {
        name: "keepLang(lang)",
        desc: l.trans({
          en: "Keeps a locale for the next start as `setLang` does, and leaves the page as it is. For a language read from the account. Browser only.",
          ko: "`setLang`처럼 다음 실행에 쓸 locale을 저장하되 지금 페이지는 그대로 둡니다. 계정에 저장된 언어를 이 브라우저에 맞출 때 씁니다. 브라우저에서만 됩니다.",
        }),
      },
      {
        name: "getPath()",
        desc: l.trans({
          en: "The current route without the locale and basePath. Browser only.",
          ko: "locale과 basePath를 뺀 현재 route입니다. 브라우저에서만 됩니다.",
        }),
      },
      {
        name: "getFullPath(withLang?)",
        desc: l.trans({
          en: "The current route with the locale and basePath, as `/en/office/docs/7`. `false` leaves the locale out. Browser only.",
          ko: "locale과 basePath를 붙인 현재 route입니다(예: `/en/office/docs/7`). `false`를 넘기면 locale을 뺍니다. 브라우저에서만 됩니다.",
        }),
      },
      {
        name: "getDestination()",
        desc: l.trans({
          en: "Where the app is going, or is: a `PendingLocation`. Add a query value to its `href`, never to `getPath()`.",
          ko: "앱이 가고 있는, 또는 지금 있는 주소(`PendingLocation`)입니다. 쿼리 값은 `getPath()`가 아니라 이 `href`에 더하세요.",
        }),
      },
      {
        name: "getPrefixedPath(path)",
        desc: l.trans({
          en: "Adds the locale and basePath to a path when the app has a basePath.",
          ko: "앱에 basePath가 있으면 경로 앞에 locale과 basePath를 붙입니다.",
        }),
      },
      {
        name: "navigation()",
        desc: l.trans({
          en: "The last push, replace or back as a promise. It rejects when a navigation guard or the route refused to move.",
          ko: "마지막 push·replace·back을 promise로 돌려줍니다. navigation guard나 route가 이동을 거부하면 reject됩니다.",
        }),
      },
      {
        name: "addNavigationGuard(guard)",
        desc: l.trans({
          en: "Asks `guard({ kind, isBack, from, to })` before each in-app move; `false` keeps the page. `isBack` marks a step back, also when no page is under this one and the move is a `replace`. Returns the remover. A page uses `useNavigationGuard`.",
          ko: "앱 안의 이동마다 먼저 `guard({ kind, isBack, from, to })`를 묻고, `false`면 페이지에 머뭅니다. `isBack`은 뒤로 가기를 뜻하며, 뒤에 화면이 없어 `replace`로 바뀐 이동에도 붙습니다. 해제 함수를 돌려줍니다. 페이지에서는 `useNavigationGuard`를 씁니다.",
        }),
      },
      {
        name: "prefetch(href, { priority })",
        desc: (
          <>
            <div>
              {l.trans({
                en: 'Loads a route\'s page before the click, in a built app only. On an SSR page it asks the server for the page, and `priority: "low"` waits behind hovered links; a write this tab sends through `fetch` drops what was prefetched, unless it passes `{ keepsReads: true }`.',
                ko: '클릭 전에 route의 페이지를 미리 불러옵니다. 빌드된 앱에서만 됩니다. SSR 페이지에서는 서버에 그 페이지를 요청하며, `priority: "low"`는 hover된 링크 뒤에 줄을 섭니다. 이 탭이 `fetch`로 보낸 쓰기는 미리 불러 둔 페이지를 버리며, `{ keepsReads: true }`를 넘긴 쓰기는 그대로 둡니다.',
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: 'On a CSR page it reads the script chunks of the page and its layouts and renders nothing, and `priority: "low"` reads one per idle moment. Returns a call that withdraws it while it still waits.',
                ko: 'CSR 페이지에서는 그 페이지와 레이아웃의 스크립트 조각만 읽고 렌더하지 않으며, `priority: "low"`는 한가할 때 하나씩 읽습니다. 아직 기다리는 요청을 거두는 함수를 돌려줍니다.',
              })}
            </div>
          </>
        ),
      },
    ];

    const modelPropRows = [
      {
        key: "user",
        type: "cnst.LightUser",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({
          en: "The record, under the key named by the first type argument.",
          ko: "그릴 레코드입니다. 첫 번째 타입 인자로 정한 이름의 prop으로 들어옵니다.",
        }),
      },
      {
        key: "className",
        type: "string",
        desc: l.trans({ en: "Classes from the caller.", ko: "부모가 넘기는 class입니다." }),
      },
      {
        key: "href",
        type: "string",
        desc: l.trans({ en: "Where the card links to.", ko: "카드를 눌렀을 때 이동할 경로입니다." }),
      },
      {
        key: "onClick",
        type: "(model) => unknown",
        desc: l.trans({ en: "Called with the record when it is clicked.", ko: "클릭하면 레코드를 인자로 호출됩니다." }),
      },
      {
        key: "slice",
        type: "SliceMeta",
        desc: l.trans({ en: "The slice the record came from.", ko: "레코드를 가져온 slice입니다." }),
      },
      {
        key: "actions",
        type: "DataAction[]",
        desc: l.trans({
          en: '`"edit"`, `"view"`, `"remove"` or an element, shown as row actions.',
          ko: '행 동작으로 보여 줄 `"edit"`, `"view"`, `"remove"` 또는 엘리먼트입니다.',
        }),
      },
      {
        key: "columns",
        type: "DataColumn[]",
        desc: l.trans({
          en: "Columns to show when the record is drawn as a table row.",
          ko: "레코드를 표의 행으로 그릴 때 보여 줄 열입니다.",
        }),
      },
    ];

    const modelsPropRows = [
      {
        key: "init",
        type: "FetchInitForm",
        desc: l.trans({
          en: "How to load the list: `page`, `limit`, `sort`, `insight` and so on.",
          ko: "목록을 불러오는 설정입니다. `page`, `limit`, `sort`, `insight` 등을 담습니다.",
        }),
      },
      {
        key: "query",
        type: "QuerySetting",
        desc: l.trans({
          en: "Which filter to list with, as `{ queryKey, args }`.",
          ko: "어떤 filter로 목록을 만들지 `{ queryKey, args }`로 정합니다.",
        }),
      },
      {
        key: "slice",
        type: "SliceMeta",
        desc: l.trans({ en: "The slice the list came from.", ko: "목록을 가져온 slice입니다." }),
      },
      {
        key: "onClickItem",
        type: "(model) => unknown",
        desc: l.trans({ en: "Called with the clicked record.", ko: "클릭한 레코드를 인자로 호출됩니다." }),
      },
      {
        key: "className",
        type: "string",
        desc: l.trans({ en: "Classes from the caller.", ko: "부모가 넘기는 class입니다." }),
      },
    ];

    const stageColumns = [
      { key: "page", label: "page", code: true },
      { key: "layout", label: "layout", code: true },
      { key: "root", label: "rootLayout", code: true },
    ];
    const onEvery = { page: true, layout: true, root: true };
    const onPage = { page: true, layout: false, root: false };
    const onLayouts = { page: false, layout: true, root: true };
    const onRoot = { page: false, layout: false, root: true };

    const stageGroups = [
      {
        label: l.trans({ en: "Every chain", ko: "모든 chain" }),
        rows: [
          {
            name: ".param(name, Type)",
            desc: l.trans({
              en: "One `[name]` segment of the path. A page declares every segment in its path.",
              ko: "경로의 `[name]` segment 하나를 선언합니다. page는 자기 경로의 segment를 모두 선언합니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".search(name, Type)",
            desc: l.trans({
              en: "One query key. Written as `[Type]`, it is a list.",
              ko: "query key 하나를 선언합니다. `[Type]`으로 쓰면 목록이 됩니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".config(options)",
            desc: l.trans({
              en: "A `PageConfig`: transition, safe area, cache and SSR mode.",
              ko: "`PageConfig`로 transition, safe area, cache, SSR 방식을 정합니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".head(node | fn)",
            desc: l.trans({
              en: "The `<title>`, `<meta>` and `<link>` tags, written as JSX. A CSR app reads the `<title>` alone.",
              ko: "`<title>`, `<meta>`, `<link>` 태그를 JSX로 적습니다. CSR 앱은 `<title>`만 읽습니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".guard(fn)",
            desc: l.trans({
              en: "Runs before anything on the route renders, and refuses with a redirect or a not-found.",
              ko: "route를 그리기 전에 먼저 실행되며, redirect나 not-found로 거절합니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".loading(fn, option?)",
            desc: l.trans({
              en: "Shown while render awaits, with path values but no search values. On a page(), { atPress: true } also shows it once a press to another path of the same page (/chat/a to /chat/b) has waited 150 ms; { atPress: { delayMs } } sets the wait. It is the fallback drawn for the path being left, so draw nothing from its arguments.",
              ko: "render가 기다리는 동안 보여 주며, path 값은 받지만 search 값은 받지 않습니다. page()에서 { atPress: true }를 주면, 같은 페이지의 다른 경로로 이동할 때(/chat/a에서 /chat/b)도 150ms를 기다린 시점부터 보여 주고, { atPress: { delayMs } }로 그 시간을 정합니다. 이때 보이는 화면은 떠나는 경로에서 그려 둔 것이므로 인자에 따라 달라지지 않게 그립니다.",
            }),
            marks: onEvery,
          },
          {
            name: ".render(fn)",
            desc: l.trans({
              en: "The last stage. Draws the route from the typed arguments.",
              ko: "마지막 stage입니다. 타입이 맞춰진 인자로 route를 그립니다.",
            }),
            marks: onEvery,
          },
        ],
      },
      {
        label: l.trans({ en: "Page only", ko: "page 전용" }),
        rows: [
          {
            name: ".prompt(name, desc)",
            desc: l.trans({
              en: "Publishes the screen as an MCP prompt: a briefing of what the page fetched.",
              ko: "화면을 MCP prompt로 공개합니다. page가 가져온 데이터를 담은 브리핑입니다.",
            }),
            marks: onPage,
          },
          {
            name: ".app(name, desc, load)",
            desc: l.trans({
              en: "Publishes one component of the page as an MCP App: a read-only tool with its own view.",
              ko: "page의 컴포넌트 하나를 MCP App으로 공개합니다. 자기 view가 있는 읽기 전용 tool입니다.",
            }),
            marks: onPage,
          },
        ],
      },
      {
        label: l.trans({ en: "Layouts only", ko: "layout 전용" }),
        rows: [
          {
            name: ".notFound(fn)",
            desc: l.trans({
              en: "What the subtree shows when a page is not found.",
              ko: "하위 경로에서 페이지를 찾지 못했을 때 보여 줄 화면입니다.",
            }),
            marks: onLayouts,
          },
          {
            name: ".error(fn)",
            desc: l.trans({
              en: "What the subtree shows when rendering throws.",
              ko: "하위 route를 렌더링하다 오류가 나면 보여 줄 화면입니다.",
            }),
            marks: onLayouts,
          },
        ],
      },
      {
        label: l.trans({ en: "Root layout only", ko: "root layout 전용" }),
        rows: [
          {
            name: ".fonts(Font[])",
            desc: l.trans({
              en: "Fonts the build subsets and preloads.",
              ko: "빌드가 subset하고 preload할 폰트입니다.",
            }),
            marks: onRoot,
          },
          {
            name: ".theme(name)",
            desc: l.trans({ en: "The theme the page opens with.", ko: "페이지가 처음 열릴 때의 테마입니다." }),
            marks: onRoot,
          },
          {
            name: ".manifest(obj)",
            desc: l.trans({ en: "The web app manifest.", ko: "web app manifest입니다." }),
            marks: onRoot,
          },
          {
            name: ".layoutStyle(…)",
            desc: l.trans({
              en: "Full-width web layout, or a centered phone column.",
              ko: "창을 꽉 채우는 web 레이아웃과 가운데 폰 화면 열 중에서 고릅니다.",
            }),
            marks: onRoot,
          },
          {
            name: ".viewport(obj)",
            desc: l.trans({ en: "The viewport and theme-color meta.", ko: "viewport와 theme-color meta입니다." }),
            marks: onRoot,
          },
          {
            name: ".reconnect(on?)",
            desc: l.trans({ en: "The connection-lost overlay.", ko: "연결이 끊겼을 때 뜨는 오버레이입니다." }),
            marks: onRoot,
          },
          {
            name: ".wsConnect(on?)",
            desc: l.trans({
              en: "When the websocket opens: on load, on first use, or only on `fetch.instance.connect()`.",
              ko: "websocket을 여는 시점입니다. 로드 시, 처음 쓸 때, 또는 `fetch.instance.connect()`를 부를 때만 엽니다.",
            }),
            marks: onRoot,
          },
          {
            name: ".notices(obj)",
            desc: l.trans({
              en: "What a page says of a newer version and of a lost line.",
              ko: "새 버전이 나왔을 때와 연결이 끊겼을 때 페이지가 띄우는 알림입니다.",
            }),
            marks: onRoot,
          },
        ],
      },
    ];

    const argTypeColumns = [
      { key: "declared", label: l.trans({ en: "Declared as", ko: "선언" }), code: true },
      { key: "value", label: l.trans({ en: "Arrives as", ko: "받는 값" }), code: true },
      { key: "note", label: l.trans({ en: "Note", ko: "참고" }) },
    ];
    const argTypeRows = [
      { declared: "ID · String", value: "string", note: "" },
      { declared: "Int · Float", value: "number", note: "" },
      { declared: "Boolean", value: "boolean", note: "" },
      {
        declared: "Date",
        value: "Dayjs",
        note: l.trans({ en: "A day.js date.", ko: "day.js 날짜 값입니다." }),
      },
      {
        declared: "cnst.TicketStatus",
        value: '"open" | …',
        note: l.trans({
          en: "An `enumOf` class arrives as its value union.",
          ko: "`enumOf` 클래스는 값 union으로 옵니다.",
        }),
      },
      {
        declared: "[String]",
        value: "string[]",
        note: l.trans({
          en: "Search only. Repeat the key: `?tags=a&tags=b`.",
          ko: "search 전용입니다. key를 반복해 씁니다: `?tags=a&tags=b`.",
        }),
      },
    ];

    const layoutStageRows = [
      {
        key: ".notFound(fn)",
        type: "({ pathname, params, searchParams }) => node",
        desc: l.trans({
          en: "What the subtree shows when a page is not found. Replaces the legacy `NotFound` export.",
          ko: "하위 경로에서 페이지를 찾지 못했을 때의 화면입니다. 예전 `NotFound` export를 대신합니다.",
        }),
      },
      {
        key: ".error(fn)",
        type: "({ error, digest, pathname }) => node",
        desc: l.trans({
          en: "What the subtree shows when rendering throws. Replaces the legacy `Error` export.",
          ko: "하위 route 렌더링 중 오류가 났을 때의 화면입니다. 예전 `Error` export를 대신합니다.",
        }),
      },
    ];

    const rootStageRows = [
      {
        key: ".fonts(fonts)",
        type: "Font[]",
        desc: l.trans({
          en: "Fonts to subset and preload. Write the list out in this file; see `Font / createFont` below.",
          ko: "subset하고 preload할 폰트입니다. 목록은 이 파일에 값으로 풀어 씁니다. 아래 `Font / createFont`를 보세요.",
        }),
      },
      {
        key: ".theme(theme)",
        type: '"system" | "css" | string',
        desc: l.trans({
          en: "`system` follows the OS, `css` sets no `data-theme`, and any other name is set as is.",
          ko: "`system`은 OS 설정을 따르고, `css`는 `data-theme`를 달지 않으며, 그 밖의 이름은 그대로 답니다.",
        }),
      },
      {
        key: ".manifest(manifest)",
        type: "WebAppManifest",
        desc: l.trans({
          en: "The PWA manifest, served at `/manifest.webmanifest`; a CSR or native bundle carries it inline.",
          ko: "PWA manifest입니다. `/manifest.webmanifest`로 제공하고, CSR·네이티브 번들은 안에 담아 둡니다.",
        }),
      },
      {
        key: ".layoutStyle(style)",
        type: '"web" | "mobile"',
        default: '"web"',
        desc: l.trans({
          en: "`mobile` centers the app in a column at most 600px wide, and fills a narrower screen.",
          ko: "`mobile`은 앱을 가운데 최대 600px 폭의 열에 그리고, 그보다 좁은 화면은 꽉 채웁니다.",
        }),
      },
      {
        key: ".viewport(viewport)",
        type: "RouteViewport",
        desc: l.trans({
          en: "`fitCover` draws under the notch (native default), `interactiveWidget` the keyboard mode, `themeColor` one or per theme.",
          ko: "`fitCover`는 노치 아래까지(네이티브 기본값), `interactiveWidget`은 키보드 방식, `themeColor`는 하나 또는 테마별 색입니다.",
        }),
      },
      {
        key: ".reconnect(on = true)",
        type: "boolean",
        default: 'operationMode === "local"',
        desc: l.trans({
          en: "Shows an overlay while the websocket is disconnected.",
          ko: "websocket 연결이 끊긴 동안 오버레이를 띄웁니다.",
        }),
      },
      {
        key: ".wsConnect(on = true)",
        type: "boolean",
        default: "first use",
        desc: l.trans({
          en: "Unset, the websocket opens at the first subscribe or message, or on load while `.reconnect()` is on. `true` connects on load. With `false`, call `fetch.instance.connect()` before subscribing.",
          ko: "선언하지 않으면 첫 구독이나 메시지에서 websocket을 열고, `.reconnect()`가 켜져 있으면 로드 시 엽니다. `true`면 로드 시 연결합니다. `false`라면 구독 전에 `fetch.instance.connect()`를 부릅니다.",
        }),
      },
      {
        key: ".notices({ newVersion?, lineLost?, unattended? })",
        type: '{ newVersion?: "whenTyped" | "always" | "never"; lineLost?: boolean; unattended?: boolean }',
        default: '{ newVersion: "whenTyped", lineLost: true, unattended: false }',
        desc: l.trans({
          en: "Says when a deploy or a failed page needs a reload: `whenTyped` asks before losing typed text, `never` shows no toast.",
          ko: "배포나 페이지 실패로 새로고침이 필요할 때의 알림입니다. `whenTyped`는 입력한 내용이 사라질 때만 묻고, `never`는 토스트를 띄우지 않습니다.",
        }),
      },
    ];

    const pageConfigRows = [
      {
        key: "transition",
        type: '"none" | "fade" | "bottomUp" | "stack" | "scaleOut" | { base, sm?, md?, lg?, xl?, "2xl"? }',
        default: l.trans({ en: "by platform", ko: "플랫폼별" }),
        desc: l.trans({
          en: "Enter animation, or one per breakpoint. Nested routes use `stack` on iOS, `scaleOut` on Android, `none` elsewhere.",
          ko: "들어올 때의 애니메이션 하나, 또는 breakpoint마다 하나입니다. 하위 route는 iOS에서 `stack`, Android에서 `scaleOut`, 그 밖에는 `none`입니다.",
        }),
      },
      {
        key: "previousPageStays",
        type: 'number | "untilDrawn"',
        default: "2000",
        desc: l.trans({
          en: "In the app, with `none`: ms the page before stays usable on screen while this one is drawn. `untilDrawn` sets no limit.",
          ko: "앱에서 `none`일 때, 이 페이지를 그리는 동안 이전 페이지를 쓸 수 있게 화면에 두는 시간(ms)입니다. `untilDrawn`은 제한이 없습니다.",
        }),
      },
      {
        key: "remount",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "With `none`: `false` keeps one mounted page across its addresses (chat rooms). Give per-address state a `key`.",
          ko: "`none`일 때 `false`면 채팅방처럼 주소가 바뀌어도 페이지를 마운트된 채로 둡니다. 주소마다 다른 상태에는 `key`를 줍니다.",
        }),
      },
      {
        key: "safeArea",
        type: 'boolean | "top" | "bottom" | { top, bottom, android }',
        default: l.trans({ en: "on in the app, off on the web", ko: "앱은 켜짐, 웹은 꺼짐" }),
        desc: l.trans({
          en: "Pads the page for the notch and the home bar. The web needs `.viewport({ fitCover: true })`.",
          ko: "노치와 홈 바만큼 페이지에 여백을 줍니다. 웹에서는 `.viewport({ fitCover: true })`가 있어야 합니다.",
        }),
      },
      {
        key: "topInset",
        type: 'number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }',
        default: l.trans({ en: "0; in the app, the chrome's height", ko: "0, 앱에서는 chrome 높이" }),
        desc: l.trans({
          en: "Space kept for a fixed top bar: px, or px per breakpoint from its width up. `true` means 48.",
          ko: "고정된 상단 바를 위해 비워 둘 높이입니다. px 하나, 또는 breakpoint마다 그 너비부터 쓸 px이며 `true`는 48입니다.",
        }),
      },
      {
        key: "bottomInset",
        type: 'number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }',
        default: l.trans({ en: "0; in the app, the chrome's height", ko: "0, 앱에서는 chrome 높이" }),
        desc: l.trans({
          en: "Space kept for a fixed bottom bar, in the same forms. `{ base: 48, md: 0 }` reserves a phone-only bar.",
          ko: "고정된 하단 바를 위해 비워 둘 높이이며 형식은 같습니다. `{ base: 48, md: 0 }`은 폰에서만 보이는 바의 자리입니다.",
        }),
      },
      {
        key: "overlay",
        type: 'boolean | "top" | "bottom"',
        default: "false",
        desc: l.trans({
          en: "Runs the page under that side's safe area and inset, for a translucent bar; scrollers pad by `--akan-overlay-*`.",
          ko: "반투명한 바를 위해 그쪽 safe area와 inset 밑으로 페이지를 깔며, 스크롤 영역은 `--akan-overlay-*`만큼 여백을 줍니다.",
        }),
      },
      {
        key: "navbarMotion",
        type: '"crossfade" | "page"',
        default: '"crossfade"',
        desc: l.trans({
          en: "In the app, `page` moves the navbar with its page on every transition, for a bar with no fill of its own; `crossfade` keeps one bar and crossfades.",
          ko: "앱에서 `page`는 전환마다 navbar를 자기 페이지와 함께 움직여, 배경 없는 바에 맞습니다. `crossfade`는 바 하나를 두고 겹쳐 바꿉니다.",
        }),
      },
      {
        key: "gesture",
        type: "boolean",
        default: l.trans({ en: "on for nested routes on iOS", ko: "iOS의 하위 route에서만 켜짐" }),
        desc: l.trans({
          en: "Allows swipe-back. With no page under, it opens the app's `indexPath`.",
          ko: "밀어서 뒤로 가기를 허용합니다. 아래에 페이지가 없으면 앱의 `indexPath`로 갑니다.",
        }),
      },
      {
        key: "cache",
        type: "boolean",
        default: l.trans({ en: "true for top-level routes", ko: "최상위 route는 true" }),
        desc: l.trans({
          en: "In the app shell, keeps the page's last render to show again on return.",
          ko: "앱 셸에서 페이지의 마지막 렌더를 보관했다가 돌아오면 다시 보여 줍니다.",
        }),
      },
      {
        key: "ssr",
        type: '"stream" | "block" | "static"',
        default: '"stream"',
        desc: l.trans({
          en: "`stream` sends the shell first; `block` waits for every section; `static` sends HTML with no client code.",
          ko: "`stream`은 셸부터 보내고, `block`은 모든 섹션을 기다리며, `static`은 클라이언트 코드 없이 HTML만 보냅니다.",
        }),
      },
      {
        key: "topSafeAreaColor",
        type: "string",
        default: l.trans({ en: "background color", ko: "배경색" }),
        desc: l.trans({ en: "Color painted behind the top safe area.", ko: "상단 safe area 뒤에 칠할 색입니다." }),
      },
      {
        key: "bottomSafeAreaColor",
        type: "string",
        default: l.trans({ en: "background color", ko: "배경색" }),
        desc: l.trans({ en: "Color painted behind the bottom safe area.", ko: "하단 safe area 뒤에 칠할 색입니다." }),
      },
      {
        key: "prefetch",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` answers a Link's prefetch of the page without rendering it; the click renders it. On a layout, it covers every page below.",
          ko: "`false`면 Link의 prefetch에 페이지를 렌더하지 않고 답하며, 클릭하면 렌더합니다. layout에 두면 그 아래 모든 페이지에 적용됩니다.",
        }),
      },
      {
        key: "pageCache",
        type: "{ ttl?, tags? }",
        desc: l.trans({
          en: "How long (ms) the server keeps the page, and the `tags` by which `PageCacheControl` drops it. A layout's tags add up.",
          ko: "서버가 페이지를 보관하는 시간(`ttl`, 밀리초)과 `PageCacheControl`이 페이지를 버릴 때 쓰는 `tags`입니다. layout의 tag도 합칩니다.",
        }),
      },
      {
        key: "canonicalQuery",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` keys the page in the RSC and HTML result caches on its query exactly as requested, instead of sorted and without the `AKAN_ROUTE_CACHE_TRACKING_PARAMS`. On a layout, it covers every page below.",
          ko: "`false`면 RSC·HTML 결과 캐시가 페이지를 정렬하고 `AKAN_ROUTE_CACHE_TRACKING_PARAMS`를 뺀 쿼리 대신 요청 그대로의 쿼리로 저장합니다. layout에 두면 그 아래 모든 페이지에 적용됩니다.",
        }),
      },
      {
        key: "rscPatchHeadSafe",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "`true` renders the page alone under the layouts on screen: on a move from a sibling page or another param or query, and when a kept page is read again. Its `.head()` must be plain `title`, `meta` and `link` tags; layouts may draw on the server only from args declared with `.param()` or `.search()`. Otherwise it comes whole.",
          ko: "`true`면 형제 페이지나 다른 param·쿼리에서 옮길 때, 그리고 기억해 둔 페이지를 다시 읽을 때 화면의 layout은 그대로 두고 페이지만 렌더합니다. `.head()`는 `title`·`meta`·`link` 태그만 써야 하고, layout은 `.param()`·`.search()`로 선언한 인자로만 서버에서 그려야 합니다. 그렇지 않으면 페이지를 통째로 받습니다.",
        }),
      },
      {
        key: "stackOn",
        type: "string",
        default: l.trans({ en: "the link's leading routes", ko: "링크 앞쪽 경로의 route" }),
        desc: l.trans({
          en: "The screen a native app's deep link lays under the page with nothing behind it: a route pattern taking the link's params (`/org/:orgId`), whose `stackOn` chains on. It is drawn once the visitor goes back to it. On a layout, it covers every page below.",
          ko: "딥링크가 뒤에 아무것도 없이 네이티브 앱을 이 페이지로 열 때 그 밑에 깔 화면입니다. 링크의 param으로 채우는 route 패턴(`/org/:orgId`)이며, 그 화면의 `stackOn`이 이어집니다. 사용자가 그 화면으로 돌아갈 때 그려집니다. layout에 두면 그 아래 모든 페이지에 적용됩니다.",
        }),
      },
      {
        key: "keep",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: 'On a layout, in a native app: its pages that turn without a transition (`transition: "none"`, a tab bar\'s pages) share one instance of it and the layouts above it. Its render runs once for them, so output by path belongs in a `usePage()` component. A sliding page keeps its own chain, also after the window is turned. Not inherited.',
          ko: 'layout에 두면 네이티브 앱에서 그 아래의 전환 없이 바뀌는 페이지들(`transition: "none"`, 탭 바의 페이지)이 이 layout과 그 위 layout들의 인스턴스 하나 아래에 그려집니다. layout의 render는 그 페이지들에 대해 한 번만 실행되므로, 경로에 따라 달라지는 출력은 `usePage()`를 읽는 컴포넌트에 둡니다. 밀려 들어오는 페이지는 자기 chain을 따로 가지며, 창 너비가 바뀌어도 그대로입니다. 아래로 상속되지 않습니다.',
        }),
      },
      {
        key: "devOnly",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Keeps the route out of `akan build`. It still serves under `akan start`.",
          ko: "route를 `akan build`에서 뺍니다. `akan start`에서는 계속 열립니다.",
        }),
      },
    ];

    const promptArgRows = [
      {
        name: ".prompt(name, …)",
        desc: l.trans({
          en: "The prompt name: letters, digits, `_` and `-`, up to 64 characters. Unique across every page's prompts and apps.",
          ko: "prompt 이름입니다. 영문자, 숫자, `_`, `-`만 쓰고 64자까지입니다. 모든 page의 prompt와 app을 통틀어 하나뿐이어야 합니다.",
        }),
      },
      {
        name: ".prompt(…, description)",
        desc: l.trans({
          en: "The whole instruction the model receives. English, and never empty.",
          ko: "model이 받는 지시문 전체입니다. 영어로, 비워 두지 않고 씁니다.",
        }),
      },
      {
        name: ".param(name, Type, { desc })",
        desc: l.trans({
          en: "A required prompt argument. Give it a `desc`.",
          ko: "필수 prompt 인자가 됩니다. `desc`를 적어 주세요.",
        }),
      },
      {
        name: ".search(name, Type, { desc })",
        desc: l.trans({
          en: "An optional prompt argument. A list is typed comma-separated.",
          ko: "선택 prompt 인자가 됩니다. 목록은 쉼표로 구분해 입력합니다.",
        }),
      },
    ];

    const refusalAnswerRows = [
      {
        when: l.trans({ en: "A redirect, 401 or 403, no token", ko: "redirect나 401·403, token 없음" }),
        answer: l.trans({
          en: "A 401 challenge, so the client signs in first.",
          ko: "401 challenge입니다. 클라이언트가 먼저 로그인하게 합니다.",
        }),
      },
      {
        when: l.trans({ en: "A redirect, 401 or 403, with a token", ko: "redirect나 401·403, token 있음" }),
        answer: "`This screen is not available to the signed-in account.`",
      },
      {
        when: l.trans({ en: "The page answers not-found", ko: "page가 not-found로 응답함" }),
        answer: "`No screen exists for these arguments.`",
      },
      {
        when: l.trans({ en: "Any other error", ko: "그 밖의 오류" }),
        answer: "`The page failed to load.`",
      },
    ];

    const promptAnswerColumns = [
      { key: "when", label: l.trans({ en: "When", ko: "상황" }) },
      { key: "answer", label: l.trans({ en: "prompts/get answers", ko: "prompts/get의 답" }) },
    ];
    const promptAnswerRows = [
      {
        when: l.trans({ en: "The page runs", ko: "page가 정상 실행됨" }),
        answer: l.trans({
          en: "The description, one resource per `fetch.*` query, and a `Tools for this screen: …` line.",
          ko: "description, `fetch.*` query마다 resource 하나, 그리고 `Tools for this screen: …` 한 줄입니다.",
        }),
      },
      {
        when: l.trans({ en: "A required argument is missing", ko: "필수 인자가 빠짐" }),
        answer: l.trans({
          en: "One message per argument, pointing at the `<model>List…` tool that finds the id.",
          ko: "빠진 인자마다 메시지 하나로, id를 찾을 `<model>List…` tool을 알려 줍니다.",
        }),
      },
      ...refusalAnswerRows,
    ];

    const appArgRows = [
      {
        name: ".app(name, …)",
        desc: l.trans({
          en: "The tool name: letters, digits, `_` and `-`, up to 64 characters, as a string literal. Unique across every page's prompts and apps, and never `lang`, a `.param()` or `.search()` name, or the page's `.prompt()`. An endpoint of the same name keeps it, with a boot warning.",
          ko: "tool 이름입니다. 영문자, 숫자, `_`, `-`만 쓰고 64자까지이며, 문자열 리터럴로 씁니다. 모든 page의 prompt와 app을 통틀어 하나뿐이고, `lang`, `.param()`·`.search()` 이름, 그 page의 `.prompt()`와 같을 수 없습니다. 같은 이름의 endpoint가 있으면 endpoint가 이름을 가지며, 부팅 때 경고가 나옵니다.",
        }),
      },
      {
        name: ".app(…, description, …)",
        desc: l.trans({
          en: "The tool description the model reads. English, and never empty.",
          ko: "model이 읽는 tool 설명입니다. 영어로, 비워 두지 않고 씁니다.",
        }),
      },
      {
        name: ".app(…, load)",
        desc: l.trans({
          en: "Gets the page's typed arguments and `lang` and returns the element, usually a `Zone` fed by unawaited `fetch.*` fields. It may only query. Gate with `.guard()`, never inside `load`.",
          ko: "page의 타입이 맞춰진 인자와 `lang`을 받아 엘리먼트를 돌려줍니다. 보통 await하지 않은 `fetch.*` 필드를 넘긴 `Zone`입니다. query만 할 수 있으며, 접근 제한은 `load` 안이 아니라 `.guard()`로 합니다.",
        }),
      },
      {
        name: ".param(name, Type, { desc })",
        desc: l.trans({
          en: "A required tool argument. Give it a `desc`.",
          ko: "필수 tool 인자가 됩니다. `desc`를 적어 주세요.",
        }),
      },
      {
        name: ".search(name, Type, { desc })",
        desc: l.trans({
          en: "An optional tool argument. A list is comma-separated.",
          ko: "선택 tool 인자가 됩니다. 목록은 쉼표로 구분합니다.",
        }),
      },
    ];

    const appAnswerColumns = [
      { key: "when", label: l.trans({ en: "When", ko: "상황" }) },
      { key: "answer", label: l.trans({ en: "tools/call answers", ko: "tools/call의 답" }) },
    ];
    const appAnswerRows = [
      {
        when: l.trans({ en: "The load runs", ko: "load가 정상 실행됨" }),
        answer: l.trans({
          en: "The same briefing a prompt gives, of what the load fetched, then `Open the full screen: <page URL>`.",
          ko: "load가 가져온 데이터로 만든, prompt와 같은 브리핑과 `Open the full screen: <page URL>` 한 줄입니다.",
        }),
      },
      ...refusalAnswerRows,
    ];

    const guardRefusalRows = [
      {
        name: "router.redirect(href)",
        desc: l.trans({
          en: "Sends the visitor to `href`. On the server, a real 307, even after an awaited query.",
          ko: "방문자를 `href`로 보냅니다. 서버에서는 query를 await한 뒤라도 실제 307 응답입니다.",
        }),
      },
      {
        name: "router.notFound()",
        desc: l.trans({
          en: "Shows the nearest layout's `.notFound()` view. On the server, a 404.",
          ko: "가장 가까운 layout의 `.notFound()` 화면을 보여 줍니다. 서버에서는 404 응답입니다.",
        }),
      },
      {
        name: 'getSelf({ unauthorize: "/signin" })',
        desc: l.trans({
          en: "Redirects to `unauthorize` when no one is signed in.",
          ko: "로그인한 계정이 없으면 `unauthorize`로 redirect합니다.",
        }),
      },
      {
        name: 'signedIn({ path, unauthorize = "/signin" })',
        desc: l.trans({
          en: "The same check, from `@libs/shared/webkit`, with `?redirect=<path>` on `unauthorize`; a bare string is `unauthorize`. Call it inside an arrow, `.guard((_, { path }) => signedIn({ path }))`: `.guard(signedIn)` would hand it the route's arguments.",
          ko: "같은 검사를 하는 `@libs/shared/webkit`의 helper로, `unauthorize`에 `?redirect=<path>`를 붙입니다. 문자열 하나를 넘기면 `unauthorize`입니다. `.guard((_, { path }) => signedIn({ path }))`처럼 arrow 안에서 부릅니다. `.guard(signedIn)`으로 넘기면 route의 인자가 들어갑니다.",
        }),
      },
    ];

    const guardRunColumns = [
      { key: "where", label: l.trans({ en: "Where", ko: "실행 위치" }) },
      { key: "what", label: l.trans({ en: "What happens", ko: "동작" }) },
    ];
    const guardRunRows = [
      {
        where: l.trans({ en: "Server render", ko: "서버 렌더링" }),
        what: l.trans({
          en: "Guards run in order, root layout first and page last, before any layout body and before the route's arguments are checked. A redirect is a real 307 and a not-found a 404, even after an awaited query. A query in a guard that the server refuses with 403 or 404 answers not-found, so the page never confirms the record exists.",
          ko: "guard는 root layout부터 page까지 차례로, 어떤 layout body보다도 먼저, route 인자를 검사하기 전에 실행됩니다. query를 await한 뒤라도 redirect는 실제 307, not-found는 404 응답입니다. guard 안의 query를 서버가 403이나 404로 거절하면 not-found로 응답하므로, page가 그 레코드의 존재를 알려 주지 않습니다.",
        }),
      },
      {
        where: l.trans({ en: "Client navigation", ko: "클라이언트 이동" }),
        what: (
          <>
            <div>
              {l.trans({
                en: "A page's layers wait for its guards. The verdict is kept by what the guards read and lasts while a layer of that location is on screen; a page back in front asks again in the background while what it drew stays, and a refusal blanks it.",
                ko: "page의 layer는 guard를 기다립니다. 판정은 guard가 읽는 값 기준으로 보관되고 그 주소의 layer가 화면에 있는 동안 유지되며, 다시 맨 앞에 온 page는 그린 내용을 둔 채 뒤에서 다시 묻고, 거절되면 비웁니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "A guard that moves the router ends the chain, and the page draws nothing. Root layouts are drawn once for every page and are not gated themselves, but their guards still run in each page's chain.",
                ko: "guard가 router를 움직이면 chain이 끝나고 page는 아무것도 그리지 않습니다. root layout은 모든 page에 한 번만 그려져서 그 자체는 막히지 않지만, 그 guard는 page마다 chain 안에서 실행됩니다.",
              })}
            </div>
          </>
        ),
      },
      {
        where: "MCP",
        what: (
          <>
            <div>
              {l.trans({
                en: "A page prompt or app tool runs the route's guards before anything else, and a refusal ends it as a redirect or a not-found. `prompts/list` and the page tools in `tools/list` show only the screens whose guards admit the caller.",
                ko: "page prompt와 app tool은 무엇보다 먼저 route의 guard를 실행하고, 거절되면 redirect나 not-found로 끝납니다. `prompts/list`와 `tools/list`의 page tool에는 guard가 호출자를 들여보내는 화면만 나옵니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "A listing knows no arguments: a guard that reads one admits the caller there and is checked again on the call. If the guards do not answer within 1 s, the list is served unfiltered; the calls are still checked.",
                ko: "목록에는 인자가 없으므로, 인자를 읽는 guard는 목록에서는 통과로 보고 호출할 때 다시 검사합니다. guard가 1초 안에 답하지 않으면 목록을 거르지 않고 보내지만, 호출은 그대로 검사합니다.",
              })}
            </div>
          </>
        ),
      },
    ];

    const fontRows = [
      {
        key: "name",
        type: "string",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({
          en: "Family name. It also names the `--font-<name>` variable and the `font-<name>` class.",
          ko: "폰트 family 이름입니다. `--font-<name>` 변수와 `font-<name>` class의 이름도 됩니다.",
        }),
      },
      {
        key: "paths",
        type: "{ src, weight, style?, preload? }[]",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({
          en: "One file per weight and style. `src` starts with `/` and is read from `public/`. Only the regular face is preloaded: 400, or the weight a browser draws regular text with when there is no 400. The rest load when text first uses them. `preload: true` also preloads a weight the first screen shows; `preload: false` never preloads one.",
          ko: "굵기·스타일마다 파일 하나입니다. `src`는 `/`로 시작하고 `public/`에서 읽습니다. preload는 regular 굵기 하나만 합니다. 400이고, 400이 없으면 브라우저가 보통 글자에 대신 쓰는 굵기입니다. 나머지는 글자가 처음 쓸 때 받습니다. 첫 화면에 나오는 굵기는 `preload: true`로 더하고, `preload: false`인 굵기는 preload하지 않습니다.",
        }),
      },
      {
        key: "default",
        type: "boolean",
        desc: l.trans({
          en: "Applies this font to the whole app. One font per root layout at most.",
          ko: "앱 전체에 이 폰트를 적용합니다. root layout마다 하나까지만 됩니다.",
        }),
      },
      {
        key: "subsets",
        type: "string[]",
        default: '["latin"]',
        desc: l.trans({
          en: "Character sets to keep, such as `latin` or `ks-x-1001` for Korean.",
          ko: "남길 문자 집합입니다. 예를 들어 `latin`, 한국어는 `ks-x-1001`입니다.",
        }),
      },
      {
        key: "split",
        type: '"auto"',
        desc: l.trans({
          en: "Cuts each file by letters: Latin and common Hangul, preloaded, and rarer ones, fetched when a page shows one.",
          ko: "파일을 글자에 따라 나눕니다. 라틴 문자와 자주 쓰는 한글은 미리 받고, 드문 글자는 화면에 나올 때 받습니다.",
        }),
      },
      {
        key: "subset",
        type: "false",
        desc: l.trans({
          en: "Skips subsetting. The file is only converted to woff2.",
          ko: "subset을 건너뜁니다. 파일을 woff2로 바꾸기만 합니다.",
        }),
      },
      {
        key: "optimize",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` serves the file from `src` as is, with no build step and no preload.",
          ko: "`false`면 빌드 단계와 preload 없이 `src` 파일을 그대로 씁니다.",
        }),
      },
      {
        key: "preload",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "Adds a preload link for the regular face and for each path set to `preload: true`. `false` preloads none of this font's files.",
          ko: "regular 굵기와 `preload: true`인 path마다 preload 링크를 답니다. `false`면 이 폰트의 파일을 하나도 preload하지 않습니다.",
        }),
      },
      {
        key: "display",
        type: '"auto" | "block" | "swap" | "fallback" | "optional"',
        default: '"swap"',
        desc: l.trans({ en: "The CSS `font-display` value.", ko: "CSS `font-display` 값입니다." }),
      },
      {
        key: "variable",
        type: "string",
        default: "--font-<name>",
        desc: l.trans({
          en: "The CSS variable that holds the font family.",
          ko: "폰트 family를 담는 CSS 변수 이름입니다.",
        }),
      },
      {
        key: "className",
        type: "string",
        default: "font-<name>",
        desc: l.trans({
          en: "The class a `default` font puts on the app.",
          ko: "`default` 폰트가 앱에 붙이는 class 이름입니다.",
        }),
      },
    ];

    const pageRuntimeRows = [
      {
        name: "usePage()",
        desc: l.trans({
          en: "Returns `{ l, lang, path }`. Works in server components too.",
          ko: "`{ l, lang, path }`를 돌려줍니다. 서버 컴포넌트에서도 됩니다.",
        }),
      },
      {
        name: "l(key, params?)",
        desc: l.trans({
          en: "Translates a dictionary key such as `project.name`.",
          ko: "`project.name` 같은 dictionary key를 번역합니다.",
        }),
      },
      {
        name: "l.trans({ en, ko })",
        desc: l.trans({
          en: "Picks the text for the current locale, falling back to the default locale.",
          ko: "현재 locale의 문구를 고릅니다. 없으면 기본 locale의 문구를 씁니다.",
        }),
      },
      {
        name: "l.rich(key)",
        desc: l.trans({
          en: "Renders a translation that contains HTML tags.",
          ko: "HTML 태그가 들어 있는 번역을 그대로 렌더링합니다.",
        }),
      },
      {
        name: "l._(key)",
        desc: l.trans({
          en: "Same as `l`, without type-checking the key.",
          ko: "`l`과 같지만 key의 타입을 검사하지 않습니다.",
        }),
      },
      {
        name: "msg.success(key, { key, duration, data })",
        desc: l.trans({
          en: "A toast from a dictionary key. Without `duration` it stays long enough to read, 3 seconds at least; 0 keeps it until a toast with its `key` replaces it. `info`, `warning`, `error`, `loading` too.",
          ko: "dictionary key로 toast를 띄웁니다. `duration`이 없으면 읽을 만큼, 짧아도 3초 보이고, 0이면 같은 `key`의 toast가 대신할 때까지 남습니다. `info`, `warning`, `error`, `loading`도 같습니다.",
        }),
      },
      {
        name: "new Err(key, data?)",
        desc: l.trans({
          en: "The translated error class. Keys look like `<module>.error.<key>`; the status is 400.",
          ko: "번역되는 오류 클래스입니다. key는 `<module>.error.<key>` 모양이고 status는 400입니다.",
        }),
      },
      {
        name: ["Err.BadRequest", "Err.Unauthorized", "Err.Forbidden", "Err.NotFound", "Err.Conflict"],
        desc: l.trans({
          en: "Subclasses with their own status: 400, 401, 403, 404 and 409.",
          ko: "각자 status를 가진 하위 클래스입니다. 차례로 400, 401, 403, 404, 409입니다.",
        }),
      },
      {
        name: "Err.is(error, ...keys)",
        desc: l.trans({
          en: "Narrows an unknown error to an `Err`, one carrying one of `keys` when any are named.",
          ko: "알 수 없는 error를 `Err`로 좁힙니다. `keys`를 넘기면 그중 하나를 가진 `Err`일 때만 통과합니다.",
        }),
      },
    ];

    const fetchRows = [
      {
        name: "fetch.<endpoint>(...args)",
        desc: l.trans({
          en: "Calls one generated or custom endpoint, such as `fetch.user(id)`.",
          ko: "생성된 endpoint나 직접 만든 endpoint 하나를 호출합니다. 예: `fetch.user(id)`.",
        }),
      },
      {
        name: "fetch.init<Model><Suffix>(...args)",
        desc: l.trans({
          en: "Loads a slice's list and insight in a route, for a Zone's `init` prop.",
          ko: "route에서 slice의 목록과 insight를 불러와 Zone의 `init` prop으로 넘깁니다.",
        }),
      },
      {
        name: ["fetch.view<Model>(id)", "fetch.edit<Model>(id)"],
        desc: l.trans({
          en: "Loads one record as `{ project, projectView }` or `{ project, projectEdit }`.",
          ko: "레코드 하나를 `{ project, projectView }` 또는 `{ project, projectEdit }`로 불러옵니다.",
        }),
      },
      {
        name: "fetch.instance",
        desc: l.trans({
          en: "The client itself, with `setTimeout(ms)` and `connect()`.",
          ko: "클라이언트 자체입니다. `setTimeout(ms)`, `connect()`가 있습니다.",
        }),
      },
      {
        name: "sig.<model>",
        desc: l.trans({
          en: "The model's slices and endpoints. `store(sig.project, …)` is built from it.",
          ko: "model의 slice와 endpoint 정보입니다. `store(sig.project, …)`가 이것으로 만들어집니다.",
        }),
      },
    ];

    const cookieRows = [
      {
        name: "getCookie(key)",
        desc: l.trans({
          en: "Reads a cookie, on the server and in the browser. A name sent more than once reads as unset.",
          ko: "cookie를 읽습니다. 서버와 브라우저 모두에서 되며, 두 번 이상 온 이름은 없는 것으로 읽습니다.",
        }),
      },
      {
        name: "setCookie(key, value, options?)",
        desc: l.trans({
          en: "Writes a cookie in the browser (`path=/`, `SameSite=Lax`, `Secure` unless the page is on `http:`; `options` overrides the keys it names). `getCookie` reads the same value back; a `%XX` you encoded stays as is. `maxAge` keeps it that many seconds, in Safari seven days at most; without it, until the browser closes. Does nothing on the server.",
          ko: "브라우저에 cookie를 씁니다(`path=/`, `SameSite=Lax`, `http:` 페이지가 아니면 `Secure`; `options`는 적은 항목만 바꿉니다). cookie에 담을 수 없는 문자는 이스케이프해 `getCookie`가 같은 값을 읽고, 직접 인코딩한 `%XX`는 그대로 둡니다. `maxAge`는 cookie를 두는 시간(초)이고(Safari에서는 최대 7일), 없으면 브라우저를 닫을 때 사라집니다. 서버에서는 아무 일도 하지 않습니다.",
        }),
      },
      {
        name: "removeCookie(key)",
        desc: l.trans({ en: "Deletes a cookie in the browser.", ko: "브라우저에서 cookie를 지웁니다." }),
      },
      {
        name: "getHeader(key)",
        desc: l.trans({
          en: "Reads a request header on the server. Empty in the browser.",
          ko: "서버에서 요청 header를 읽습니다. 브라우저에서는 비어 있습니다.",
        }),
      },
      {
        name: "getAuthToken()",
        desc: l.trans({ en: "The app's JWT from the cookie jar.", ko: "cookie에 있는 이 앱의 JWT입니다." }),
      },
      {
        name: "getStoredAuthToken(origin?)",
        desc: l.trans({
          en: "The JWT from client storage: localStorage on the web, the native runtime's secure storage (iOS Keychain, Android Keystore) in the app. One per server: the one called now, or `origin` (`null`, the home server).",
          ko: "클라이언트 storage의 JWT입니다. 웹은 localStorage, 앱은 네이티브 런타임의 secure storage(iOS Keychain, Android Keystore)에서 읽습니다. 서버마다 따로이며, 지금 호출하는 서버나 `origin`(`null`은 홈 서버)의 것을 읽습니다.",
        }),
      },
      {
        name: "clearStoredAuthToken(origin?)",
        desc: l.trans({
          en: "Forgets the JWT kept for a server, to sign out of one the app switched away from.",
          ko: "한 서버의 JWT를 지웁니다. 앱이 떠나온 서버에서 로그아웃할 때 씁니다.",
        }),
      },
      {
        name: "authTokenKey()",
        desc: l.trans({
          en: "The session cookie name: `__Host-jwt:<appName>`, or `jwt:<appName>` on a local server.",
          ko: "세션 cookie 이름인 `__Host-jwt:<appName>`입니다. local 서버에서는 `jwt:<appName>`입니다.",
        }),
      },
      {
        name: "getAccount<T>()",
        desc: l.trans({
          en: "Decodes the JWT into the account. Another app's or environment's token, or one it cannot read, reads as signed out.",
          ko: "JWT를 계정으로 풀어 줍니다. 다른 앱·환경의 token이거나 읽을 수 없는 token이면 로그아웃 상태로 봅니다.",
        }),
      },
    ];

    const authRows = [
      {
        name: "setAuth({ jwt })",
        desc: l.trans({
          en: "Gives `fetch` the token and saves it to the cookie and client storage. With no token beside a session the server holds in HttpOnly cookies, `fetch` sends none and the socket reconnects on the cookie.",
          ko: "`fetch`에 token을 주고 cookie와 클라이언트 storage에 저장합니다. 서버가 HttpOnly cookie로 세션을 쥐고 있는데 token이 없으면 `fetch`는 token을 보내지 않고 socket은 cookie로 다시 연결합니다.",
        }),
      },
      {
        name: "initAuth({ jwt? })",
        desc: l.trans({
          en: "Restores the token from the cookie at startup. Ignores another app's token, and reads a cookie sent twice as signed out.",
          ko: "시작할 때 cookie에서 token을 되살립니다. 다른 앱의 token은 무시하고, 두 번 온 cookie는 로그아웃 상태로 읽습니다.",
        }),
      },
      {
        name: "resetAuth({ sessionEnded? })",
        desc: l.trans({
          en: "Clears the token from `fetch`, the cookie and client storage, for a session you drop entirely. The person's drafts and open forms go with it, unless `sessionEnded` says nobody signed out.",
          ko: "`fetch`, cookie, 클라이언트 storage에서 token을 모두 지웁니다. 세션을 완전히 버릴 때 씁니다. 그 사람의 draft와 열린 폼의 입력도 함께 지우며, 로그아웃이 아니라 세션이 끝난 것이면 `sessionEnded`를 줘서 남깁니다.",
        }),
      },
      {
        name: "setServerOrigin(origin, { jwt?, sessionEnded?, href?, persist? })",
        desc: l.trans({
          en: "Points a native CSR app at a server in `allowedServerOrigins` (`null`: its home), else rejects with `serverOriginRefused`. Open requests end; each server keeps its token. To sign in there, call it with that `origin`, then switch with the `jwt` and `href`, the page to open. `jwt: null` signs out; `sessionEnded` keeps form drafts. `persist` includes the next launch.",
          ko: "네이티브 CSR 앱이 target의 `allowedServerOrigins`에 있는 서버를 호출하게 합니다(`null`은 빌드가 호출하던 서버). 그 밖의 서버는 `serverOriginRefused`로 거절합니다. 진행 중인 요청과 room은 끝나고 token은 서버마다 따로 남습니다. 로그인은 호출의 `origin` 옵션으로 세션부터 받은 뒤, 그 token을 `jwt`(`null`은 로그아웃, 저절로 끝난 세션이면 `sessionEnded`도 함께)로, 열 페이지를 `href`로 넘겨 옮깁니다. `persist`면 다음 실행도 그 서버에서 시작합니다.",
        }),
      },
      {
        name: "serverKeyOf(key, origin?)",
        desc: l.trans({
          en: "A storage key of the server called now, or of `origin`: the home server's is `key` itself, any other `<key>@<origin>`. Keep your own per-server secrets, a refresh token say, under it.",
          ko: "지금 호출하는 서버(또는 `origin`)의 storage key입니다. 홈 서버는 `key` 그대로, 다른 서버는 `<key>@<origin>`입니다. refresh token처럼 서버마다 따로 둘 값을 이 key에 저장합니다.",
        }),
      },
    ];

    const deviceRows = [
      {
        name: "Device.getDevice()",
        desc: l.trans({
          en: "Returns the loaded device. Throws before the framework has loaded it.",
          ko: "불러온 device를 돌려줍니다. 프레임워크가 불러오기 전에는 오류를 던집니다.",
        }),
      },
      {
        name: "info.platform",
        desc: l.trans({ en: '`"ios"`, `"android"` or `"web"`.', ko: '`"ios"`, `"android"`, `"web"` 중 하나입니다.' }),
      },
      {
        name: "lang",
        desc: l.trans({ en: "The locale the app opened with.", ko: "앱이 열릴 때의 locale입니다." }),
      },
      {
        name: ["topSafeArea", "bottomSafeArea"],
        desc: l.trans({
          en: "Notch and home-bar insets in px. 0 on the web.",
          ko: "노치와 홈 바 높이(px)입니다. 웹에서는 0입니다.",
        }),
      },
      {
        name: "isMobile",
        desc: l.trans({
          en: "True on a touch device or a mobile browser. `isMobileDevice()` is the same check.",
          ko: "터치 기기나 모바일 브라우저면 true입니다. `isMobileDevice()`도 같은 검사입니다.",
        }),
      },
      {
        name: "vibrate(type?)",
        desc: l.trans({
          en: 'Haptic feedback: `"light"`, `"medium"` (default), `"heavy"`, or on a phone a duration in ms.',
          ko: '햅틱 진동입니다. `"light"`, `"medium"`(기본), `"heavy"`를 넘기고, 휴대폰에서는 ms 단위 길이도 됩니다.',
        }),
      },
      {
        name: "hideKeyboard()",
        desc: l.trans({ en: "Closes the native keyboard.", ko: "네이티브 키보드를 닫습니다." }),
      },
      {
        name: ["listenKeyboardChanged(fn)", "unlistenKeyboardChanged()"],
        desc: l.trans({
          en: "Reports the keyboard height as it opens and closes.",
          ko: "키보드가 열리고 닫힐 때 높이를 알려 줍니다.",
        }),
      },
      {
        name: ["getScrollTop()", "setScrollTop(y)"],
        desc: l.trans({
          en: "Reads or sets the page's scroll position.",
          ko: "페이지의 스크롤 위치를 읽거나 바꿉니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-client" title="akanjs/client">
          <Docs.Title>akanjs/client</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/client` is what route files and client code import from the framework: the route chain, navigation, class merging, auth helpers, device access and font declarations.",
                ko: "`akanjs/client`는 route 파일과 클라이언트 코드가 프레임워크에서 가져다 쓰는 모듈입니다. route chain, 페이지 이동, class 병합, 인증 helper, 기기 접근, 폰트 선언이 들어 있습니다.",
              })}
            </div>
            <code className={chip}>{'import { cn, page, router } from "akanjs/client";'}</code>
            <Docs.IntroTable type={l.trans({ en: "Export", ko: "export" })} items={exportRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Most of it runs on the server too.</strong> <code>page()</code>, <code>cn</code>,{" "}
                      <code>getCookie</code> and <code>getAccount</code> work in server components;{" "}
                      <code>router.back()</code>, <code>setCookie</code> and <code>Device</code> need the browser.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>대부분은 서버에서도 동작합니다.</strong> <code>page()</code>, <code>cn</code>,{" "}
                      <code>getCookie</code>, <code>getAccount</code>는 서버 컴포넌트에서 쓸 수 있고,{" "}
                      <code>router.back()</code>, <code>setCookie</code>, <code>Device</code>는 브라우저가 필요합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Typed helpers come from your app.</strong> <code>usePage</code>, <code>fetch</code>,{" "}
                      <code>msg</code>, <code>Err</code> and <code>sig</code> here do not know your app's types. Import
                      them from <code>{"@apps/<app>/client"}</code> to get your own dictionary keys and endpoints.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>타입이 붙은 helper는 앱에서 가져옵니다.</strong> 여기의 <code>usePage</code>,{" "}
                      <code>fetch</code>, <code>msg</code>, <code>Err</code>, <code>sig</code>는 앱의 타입을 모릅니다.
                      앱의 dictionary key와 endpoint가 타입으로 붙은 <code>{"@apps/<app>/client"}</code>에서
                      import합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="router" title="router">
          <Docs.Title>router</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`router` moves between routes from stores, event handlers and utilities. Give it the app path: it adds the locale and basePath itself.",
                ko: "`router`는 store, 이벤트 핸들러, 유틸리티에서 route 사이를 이동할 때 씁니다. 앱 안의 경로만 넘기면 locale과 basePath는 알아서 붙입니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Method", ko: "메서드" })} items={routerRows} />
            <div>
              {l.trans({
                en: "A store action that opens the record it just created:",
                ko: "방금 만든 레코드의 페이지로 이동하는 store action입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/project/project.store.ts"
            code={`import { router } from "akanjs/client";
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ProjectStore extends store(sig.project, () => ({
  // state
})) {
  async duplicateProject(projectId: string) {
    const project = await fetch.duplicateProject(projectId);
    router.push(\`/project/\${project.id}\`); // → /en/project/<id>
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Paths are app-internal.</strong> Write <code>/profile</code>, not <code>/en/profile</code>
                      . A path that already starts with the locale is accepted too.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>경로는 앱 안의 경로로 씁니다.</strong> <code>/en/profile</code>이 아니라{" "}
                      <code>/profile</code>로 씁니다. locale로 시작하는 경로를 넘겨도 됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Redirect from a guard.</strong> In a route's <code>.guard()</code>,{" "}
                      <code>router.redirect("/signin")</code> answers the request with a 307 before anything renders,
                      even after an awaited query.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>redirect는 guard에서 합니다.</strong> route의 <code>.guard()</code> 안에서{" "}
                      <code>router.redirect("/signin")</code>을 부르면 무엇이든 그리기 전에 307 redirect로 응답하며,
                      query를 await한 뒤에도 그렇습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A page visited before shows at once.</strong> A link or Back on an SSR page draws it from
                      memory, which holds the last 16 until the account changes or one refuses the visitor. After 15
                      seconds, or a write through <code>fetch</code>, it is asked for again behind and swapped in,
                      keeping scroll, open forms and component state.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>한 번 본 페이지는 바로 보입니다.</strong> SSR 페이지에서 링크나 뒤로 가기로 다시 가면
                      메모리에 있는 마지막 화면을 먼저 그립니다. 15초가 지났거나 그 뒤로 이 탭이 <code>fetch</code>로
                      무언가를 썼으면, 페이지를 뒤에서 다시 받아 바꿔 그립니다. 스크롤, 열린 폼, 컴포넌트 상태는 그대로
                      남습니다. 최근 16개 페이지를 보관하며, 계정이 바뀌거나 그중 하나가 접근을 거절하면 모두 버립니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Two quick moves build on each other.</strong> <code>router.getPath()</code> and{" "}
                      <code>window.location</code> keep the old address until the new page is drawn.{" "}
                      <code>router.getDestination()</code> is the address the last <code>push</code> or{" "}
                      <code>replace</code> is loading, so a query value added to it keeps the one before. A move a
                      navigation guard still holds is not in it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>연달아 한 이동은 서로 이어집니다.</strong> <code>router.getPath()</code>와{" "}
                      <code>window.location</code>은 새 페이지가 그려질 때까지 이전 주소입니다.{" "}
                      <code>router.getDestination()</code>은 마지막 <code>push</code>나 <code>replace</code>가 불러오는
                      주소라서, 여기에 쿼리 값을 더하면 앞의 값이 남습니다. navigation guard가 아직 붙들고 있는 이동은
                      들어 있지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>shallow</code> keeps the page.
                      </strong>{" "}
                      An SSR move that keeps the path writes the URL and the store's search params without asking the
                      server, back and forward included. Client components see it at once, a server{" "}
                      <code>.search()</code> at the next full navigation. A new path, one loading and a CSR app navigate
                      normally. A page's own shallow <code>replace</code> stops no move.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>shallow</code>는 페이지를 그대로 둡니다.
                      </strong>{" "}
                      SSR 페이지에서 경로가 같은 push·replace는 서버에 페이지를 묻지 않고 URL과 store의 search param만
                      바꾸며, 그런 항목 사이의 뒤로·앞으로 가기도 그대로 shallow입니다. 클라이언트 컴포넌트는 바로 보고,
                      서버 컴포넌트의 <code>.search()</code>는 다음 전체 이동 때 봅니다. 경로가 다르거나, CSR 앱이거나,
                      같은 경로의 페이지를 아직 불러오는 중이면 평소처럼 이동합니다. 페이지가 스스로 하는 shallow{" "}
                      <code>replace</code>는 이미 열리고 있는 다른 페이지를 멈추지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                <div>
                  {l.trans({
                    en: (
                      <>
                        <strong>A navigation guard keeps an unsaved page.</strong> It is asked for <code>push</code>,{" "}
                        <code>replace</code>, <code>back</code>, a <code>Link</code>, the browser's back and forward, a
                        native back or swipe, and the agent's <code>navigate</code>; a refused browser back is undone
                        before the page changes.
                      </>
                    ),
                    ko: (
                      <>
                        <strong>navigation guard는 저장하지 않은 페이지를 지킵니다.</strong> <code>push</code>,{" "}
                        <code>replace</code>, <code>back</code>, <code>Link</code>, 브라우저 뒤로·앞으로 가기, 네이티브
                        뒤로 버튼과 스와이프, 에이전트의 <code>navigate</code>에서 물으며, 거부한 브라우저 뒤로 가기는
                        화면이 바뀌기 전에 되돌립니다.
                      </>
                    ),
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: (
                      <>
                        A guard that throws or rejects keeps the page too, and a move made while one is still deciding
                        takes the place of the first. Redirects, <code>notFound()</code>, <code>setLang</code> and moves
                        off the origin are not asked — closing the tab is <code>beforeunload</code>'s.
                      </>
                    ),
                    ko: (
                      <>
                        throw하거나 reject하는 guard도 페이지에 머물게 하고, guard가 아직 답하는 중에 시작한 이동은 앞의
                        이동을 대신합니다. redirect, <code>notFound()</code>, <code>setLang</code>, 다른 origin으로의
                        이동은 묻지 않습니다. 탭 닫기는 <code>beforeunload</code>가 맡습니다.
                      </>
                    ),
                  })}
                </div>
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="cn" title="cn">
          <Docs.Title>cn</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`cn` is the only class-combining function. It joins class strings and resolves Tailwind conflicts, Akan's semantic tokens included.",
                ko: "`cn`은 class를 합치는 유일한 함수입니다. class 문자열을 이어 붙이고, Akan 시맨틱 토큰까지 포함해 Tailwind 충돌을 정리합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A component that adds one conditional class and takes the caller's className last:",
                ko: "조건부 class 하나를 더하고, 부모의 className을 맨 뒤에 받는 컴포넌트입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/ui/Chip.tsx"
            language="tsx"
            code={`import { cn } from "akanjs/client";
import type { ReactNode } from "react";

interface ChipProps {
  className?: string;
  isActive?: boolean;
  children: ReactNode;
}
export const Chip = ({ className, isActive = false, children }: ChipProps) => {
  return (
    <span
      className={cn(
        "rounded-field px-3 py-1",
        isActive && "bg-primary text-primary-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Only for a condition or a merge.</strong> A fixed class string stays a plain string. Reach
                      for <code>cn</code> when a part is conditional or the caller passes <code>className</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>조건이나 병합이 있을 때만 씁니다.</strong> 고정된 class는 그냥 문자열로 둡니다. 조건부
                      조각이 있거나 부모가 <code>className</code>을 넘길 때 <code>cn</code>을 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The caller goes last.</strong> The last class wins a conflict, so the incoming{" "}
                      <code>className</code> can override the defaults.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>부모의 class는 맨 뒤에 둡니다.</strong> 충돌하면 뒤의 class가 이기므로, 넘겨받은{" "}
                      <code>className</code>이 기본값을 덮을 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Tokens resolve too.</strong> <code>cn("bg-primary", "bg-open")</code> keeps only{" "}
                      <code>bg-open</code>, because the semantic color and radius tokens are registered.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>시맨틱 토큰도 충돌을 정리합니다.</strong> 색상·radius 토큰이 등록되어 있어서{" "}
                      <code>cn("bg-primary", "bg-open")</code>은 <code>bg-open</code>만 남깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>No object syntax.</strong> Write <code>{'cond && "x"'}</code>, not{" "}
                      <code>{"{ x: cond }"}</code>. <code>clsx</code> and a raw <code>twMerge</code> are not used.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>객체 문법은 쓰지 않습니다.</strong> <code>{"{ x: cond }"}</code> 대신{" "}
                      <code>{'cond && "x"'}</code>로 씁니다. <code>clsx</code>나 <code>twMerge</code>를 직접 쓰지
                      않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ModelProps-ModelsProps" title="ModelProps / ModelsProps">
          <Docs.Title>ModelProps / ModelsProps</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: '`ModelProps` types a Unit that draws one record: `ModelProps<"user", cnst.LightUser>` puts the record under `user`. `ModelsProps` types a component that draws a list.',
                ko: '`ModelProps`는 레코드 하나를 그리는 Unit의 props 타입입니다. `ModelProps<"user", cnst.LightUser>`로 쓰면 레코드가 `user` prop으로 들어옵니다. `ModelsProps`는 목록을 그리는 컴포넌트의 props 타입입니다.',
              })}
            </div>
            <Docs.SubSubTitle>
              <span className="font-mono">ModelProps&lt;"user", cnst.LightUser&gt;</span>
            </Docs.SubSubTitle>
            <Docs.OptionTable items={modelPropRows} />
            <Docs.SubSubTitle>
              <span className="font-mono">ModelsProps&lt;cnst.LightUser&gt;</span>
            </Docs.SubSubTitle>
            <Docs.OptionTable items={modelsPropRows} />
            <div>
              {l.trans({
                en: "A Unit card that links to the record:",
                ko: "레코드 페이지로 링크하는 Unit 카드입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/user/User.Unit.tsx"
            language="tsx"
            code={`import type { cnst } from "@apps/myapp/client";
import type { ModelProps } from "akanjs/client";
import { Link } from "akanjs/ui";

export const Card = ({ user, href }: ModelProps<"user", cnst.LightUser>) => {
  return (
    <Link href={href ?? \`/user/\${user.id}\`}>
      {user.nickname}
    </Link>
  );
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Units and Views take the model.</strong> They are server components, so a{" "}
                      <code>cnst</code> model prop never has to cross to the browser.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Unit과 View는 model을 받습니다.</strong> 서버 컴포넌트라서 <code>cnst</code> model을
                      prop으로 받아도 브라우저로 넘길 일이 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Utils and Zones take an id.</strong> They are client components: take{" "}
                      <code>userId: string</code> and read the model from the store. A current Zone types its{" "}
                      <code>init</code> prop with <code>ClientInit</code> from <code>akanjs/fetch</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Util과 Zone은 id를 받습니다.</strong> 클라이언트 컴포넌트이므로{" "}
                      <code>userId: string</code>을 받고 model은 store에서 읽습니다. 요즘 Zone은 <code>init</code>{" "}
                      prop을 <code>akanjs/fetch</code>의 <code>ClientInit</code>으로 타입을 붙입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="page-layout-rootLayout" title="page / layout / rootLayout">
          <Docs.Title>page / layout / rootLayout</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every route file has exactly one export: a chain that starts with `page()`, `layout()` or `rootLayout()` and ends with `.render()`. Each route setting is one stage of that chain.",
                ko: "모든 route 파일의 export는 하나뿐입니다. `page()`, `layout()`, `rootLayout()` 중 하나로 시작해 `.render()`로 끝나는 chain입니다. route 설정은 모두 그 chain의 stage 하나입니다.",
              })}
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: "`page()` goes in a page file: `<name>.tsx` or `_index.tsx`.",
                  ko: "`page()`는 page 파일, 즉 `<name>.tsx`나 `_index.tsx`에 씁니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "`layout()` goes in a `_layout.tsx`.",
                  ko: "`layout()`은 `_layout.tsx`에 씁니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "`rootLayout()` goes in the root `_layout.tsx` of the app or of a basePath.",
                  ko: "`rootLayout()`은 앱이나 basePath의 최상위 `_layout.tsx`에 씁니다.",
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Stages by chain", ko: "chain별 stage" })}</Docs.SubSubTitle>
            <Docs.Matrix
              type={l.trans({ en: "Stage", ko: "stage" })}
              columns={stageColumns}
              groups={stageGroups}
              markLabel={l.trans({ en: "Available", ko: "쓸 수 있음" })}
              emptyLabel={l.trans({ en: "Not available", ko: "쓸 수 없음" })}
            />
            <Docs.SubSubTitle>{l.trans({ en: "What render receives", ko: "render가 받는 값" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Each declared argument arrives already typed:",
                ko: "선언한 인자는 타입이 맞춰진 값으로 들어옵니다:",
              })}
            </div>
            <Docs.Table columns={argTypeColumns} rows={argTypeRows} stacked />
            <div>
              {l.trans({
                en: "A page that reads one path segment and two query keys:",
                ko: "path segment 하나와 query key 둘을 읽는 page입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/project/[projectId]/_index.tsx"
            language="tsx"
            code={`import { fetch, Project } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";
import { Loading } from "akanjs/ui";

export default page()
  .param("projectId", ID)
  .search("tab", String)
  .search("tags", [String])
  .config({ transition: "stack" })
  .head(({ projectId }) => <title>{projectId}</title>)
  .loading(() => <Loading.Skeleton active />)
  .render(async ({ projectId, tab, tags }) => {
    const { projectView } = await fetch.viewProject(projectId);
    return (
      <Project.Zone.View view={projectView} tab={tab} tags={tags ?? []} />
    );
  });`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Every search value is optional.</strong> A missing or unreadable one arrives as{" "}
                      <code>undefined</code>. A path value that fails its type answers not-found.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>search 값은 모두 optional입니다.</strong> 없거나 읽을 수 없으면 <code>undefined</code>로
                      옵니다. path 값이 타입에 맞지 않으면 not-found로 응답합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>lang is always there.</strong> Every route sits under the locale segment, so every stage
                      receives <code>lang</code> as a string. Never declare it with <code>.param()</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>lang은 늘 들어옵니다.</strong> 모든 route는 locale segment 아래에 있으므로 모든 stage가{" "}
                      <code>lang</code>을 문자열로 받습니다. <code>.param()</code>으로 선언하지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Render is not a React component.</strong> Call <code>usePage()</code>,{" "}
                      <code>getSelf()</code> and <code>fetch.*</code> inside it, and make it <code>async</code> only
                      when it awaits.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>render callback은 React 컴포넌트가 아닙니다.</strong> 그 안에서 <code>usePage()</code>,{" "}
                      <code>getSelf()</code>, <code>fetch.*</code>를 부르고, await할 때만 <code>async</code>를 붙입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A route only reads while it renders.</strong> A mutation sent from <code>.render()</code>,{" "}
                      <code>.guard()</code> or <code>.head()</code> throws <code>base.error.mutationInRender</code>,
                      since opening a link would perform it. Send it from a user action; pass{" "}
                      <code>{"{ duringRender: true }"}</code> only for a write that is harmless to repeat and safe for
                      anyone to trigger.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>route는 렌더링하는 동안 읽기만 합니다.</strong> <code>.render()</code>,{" "}
                      <code>.guard()</code>, <code>.head()</code>에서 mutation을 보내면 링크를 열기만 해도 쓰기가
                      일어나므로 <code>base.error.mutationInRender</code>를 던집니다. 쓰기는 사용자 동작에서 보내고,
                      반복해도 무해하고 누가 일으켜도 안전한 쓰기에만 <code>{"{ duringRender: true }"}</code>를
                      넘깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Names are string literals.</strong> A <code>[projectId]</code> folder needs{" "}
                      <code>.param("projectId", ID)</code> with that literal name; the same goes for{" "}
                      <code>.prompt("name", …)</code> and <code>.app("name", …)</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이름은 문자열 리터럴로 씁니다.</strong> <code>[projectId]</code> 폴더에는 그 이름 그대로{" "}
                      <code>.param("projectId", ID)</code>가 있어야 합니다. <code>.prompt("name", …)</code>와{" "}
                      <code>.app("name", …)</code>도 같습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A route file exports only its chain.</strong> A named export beside the chain, or{" "}
                    <code>page()</code> in a <code>_layout.tsx</code>, breaks the build.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>route 파일은 chain 하나만 export합니다.</strong> chain 옆에 named export를 두거나{" "}
                    <code>_layout.tsx</code>에서 <code>page()</code>를 쓰면 빌드가 깨집니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="layout-rootLayout-stages"
          title={l.trans({ en: "layout / rootLayout Stages", ko: "layout / rootLayout 전용 stage" })}
        >
          <Docs.Title>{l.trans({ en: "layout / rootLayout Stages", ko: "layout / rootLayout 전용 stage" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`layout()` takes every `page()` stage except `.prompt()` and `.app()`, and its render also receives `children`. It may declare only the `[x]` segments it reads.",
                ko: "`layout()`은 `.prompt()`와 `.app()`을 뺀 `page()`의 stage를 모두 받고, render에 `children`도 함께 받습니다. 자기가 읽는 `[x]` segment만 선언해도 됩니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "layout() adds", ko: "layout()이 더하는 것" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={layoutStageRows} />
            <Docs.SubSubTitle>{l.trans({ en: "rootLayout() adds", ko: "rootLayout()이 더하는 것" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "These are app-wide settings, so only the root `_layout.tsx` of an app or a basePath sets them.",
                ko: "앱 전체에 걸리는 설정이라서 앱이나 basePath의 최상위 `_layout.tsx`에서만 정합니다.",
              })}
            </div>
            <Docs.OptionTable items={rootStageRows} />
            <div>
              {l.trans({
                en: 'An app\'s root layout. `import "./styles.css";` stays its first line:',
                ko: '앱의 root layout입니다. `import "./styles.css";`는 첫 줄에 그대로 둡니다:',
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/_layout.tsx"
            language="tsx"
            code={`import "./styles.css";
import { rootLayout } from "akanjs/client";

export default rootLayout()
  .fonts([
    {
      name: "notosans",
      default: true,
      paths: [{ src: "/fonts/NotoSansKR.woff2", weight: 400 }],
    },
  ])
  .theme("dark")
  .layoutStyle("web")
  .head(<link rel="icon" href="/favicon.ico" />)
  .render(({ children }) => children);`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "A nested layout that reads one segment and draws a not-found screen for its subtree:",
                ko: "segment 하나를 읽고, 하위 경로의 not-found 화면을 정하는 중첩 layout입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/org/[orgId]/_layout.tsx"
            language="tsx"
            code={`import { Org } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { layout } from "akanjs/client";

export default layout()
  .param("orgId", ID)
  .notFound(({ pathname }) => <p>{pathname}</p>)
  .render(({ orgId, children }) => (
    <Org.Zone.Shell orgId={orgId}>{children}</Org.Zone.Shell>
  ));`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A theme cookie wins.</strong> Once the user picks a theme, the <code>theme</code> cookie
                      overrides <code>.theme()</code> on the next load.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>theme cookie가 우선입니다.</strong> 사용자가 테마를 고르면 다음부터는 <code>theme</code>{" "}
                      cookie가 <code>.theme()</code>보다 앞섭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>No argument means on.</strong> <code>.reconnect()</code> and <code>.wsConnect()</code>{" "}
                      with no argument are <code>true</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>인자가 없으면 켜짐입니다.</strong> 인자 없이 부른 <code>.reconnect()</code>와{" "}
                      <code>.wsConnect()</code>는 <code>true</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Work outside a field is not counted.</strong> A drawing or a picked date held only in a
                      component's state is lost without a question. Keep it in a store form, or set{" "}
                      <code>newVersion: "always"</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>입력 필드 밖의 작업은 세지 않습니다.</strong> 그림이나 고른 날짜처럼 컴포넌트 state에만
                      있는 내용은 묻지 않고 사라집니다. store 폼에 두거나 <code>newVersion: "always"</code>로 정합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A call that is gone asks, and never reloads by itself.</strong> Where a newer server has
                      no more the endpoint that a button calls, the page offers the refresh in place of the action's
                      error, unless <code>newVersion</code> is <code>never</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>사라진 endpoint를 부르면 묻기만 하고 스스로 새로고침하지 않습니다.</strong> 버튼이 부르는
                      endpoint가 새 서버에 없으면 액션 오류 대신 새로고침을 권합니다. <code>newVersion</code>이{" "}
                      <code>never</code>면 권하지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        A wall or a kiosk takes a new version by itself with <code>unattended: true</code>.
                      </strong>{" "}
                      After its websocket came back to another build, it reloads within minutes, once untouched for
                      five. Typed text, a dialog, an upload, a film without <code>loop</code> and a full screen begun by
                      a button hold it back. A touch inside an <code>{"<iframe>"}</code> does not. It needs a live list
                      or <code>.wsConnect()</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        벽걸이 화면이나 키오스크는 <code>unattended: true</code>로 새 버전을 스스로 받습니다.
                      </strong>{" "}
                      websocket이 다른 빌드에 다시 연결된 뒤, 5분 동안 아무도 만지지 않았으면 몇 분 안에 새로고침합니다.
                      입력한 글, 대화상자, 진행 중인 업로드, 반복하지 않는 영상, 버튼으로 켠 전체 화면이 있으면
                      기다립니다. <code>{"<iframe>"}</code> 안을 만진 것은 알지 못합니다. 라이브 목록이나{" "}
                      <code>.wsConnect()</code>로 websocket이 열려 있어야 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="PageConfig" title="PageConfig">
          <Docs.Title>PageConfig</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`PageConfig` is the object `.config()` takes. It sets how a route enters, how much room it keeps for the device edges, and how the server sends it.",
                ko: "`PageConfig`는 `.config()`가 받는 객체입니다. route가 어떻게 들어오는지, 기기 가장자리에 여백을 얼마나 두는지, 서버가 어떻게 보내는지를 정합니다.",
              })}
            </div>
            <Docs.OptionTable items={pageConfigRows} />
            <div>
              {l.trans({
                en: "A playground page that slides up, pads for the notch, and never ships to production:",
                ko: "아래에서 올라오고, 노치만큼 여백을 두며, 운영 빌드에는 들어가지 않는 playground page입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/playground.tsx"
            language="tsx"
            code={`import { Playground } from "@apps/myapp/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "bottomUp", safeArea: true, devOnly: true })
  .render(() => <Playground />);`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Configs merge down the tree.</strong> A layout's config applies to every route under it,
                      and the page's own value wins.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>설정은 트리를 따라 합쳐집니다.</strong> layout의 설정은 그 아래 모든 route에 적용되고,
                      page에 직접 적은 값이 이깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>devOnly is a literal.</strong> Write <code>true</code> or <code>false</code> in place or
                      in a <code>const</code> of the same file; after settings from another file, end with it. On a{" "}
                      <code>_layout.tsx</code> it drops every route under that folder.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>devOnly는 리터럴로 씁니다.</strong> 그 자리나 같은 파일의 <code>const</code>에{" "}
                      <code>true</code>나 <code>false</code>로 적고, 다른 파일의 설정을 합칠 때는 끝에 적습니다.{" "}
                      <code>_layout.tsx</code>에 두면 그 폴더 아래 route가 모두 빠집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>block trades speed for a clean error page.</strong> With <code>ssr: "block"</code> the
                      Loading fallback never reaches the browser. Use it only where SEO and first paint do not matter.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>block은 속도 대신 깔끔한 오류 화면을 택합니다.</strong> <code>ssr: "block"</code>이면
                      Loading 화면이 브라우저에 가지 않습니다. SEO와 첫 화면이 중요하지 않은 route에만 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>static is for a page that is only read.</strong> With <code>ssr: "static"</code> no React
                      or store reaches the browser: a <code>Link</code> loads the next page whole, and a menu, form or{" "}
                      <code>Link.Back</code>, its layouts' included, does nothing. Nor does <code>Link.Lang</code>: lead
                      to another language with <code>{'<a href="/ko/about">'}</code>, as <code>Link</code> puts the
                      page's own language in front.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>static은 읽기만 하는 페이지에 씁니다.</strong> <code>ssr: "static"</code>이면 React와
                      store가 브라우저에 가지 않습니다. <code>Link</code>는 다음 페이지를 통째로 불러오고, 메뉴와 폼,{" "}
                      <code>Link.Back</code>은 layout의 것까지 동작하지 않습니다. <code>Link.Lang</code>도
                      마찬가지입니다. <code>Link</code>는 지금 페이지의 언어를 앞에 붙이므로, 다른 언어로는{" "}
                      <code>{'<a href="/ko/about">'}</code>로 연결합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Crawlers always get the whole page.</strong> A search engine, an AI crawler or a link
                      preview receives every section already in place, whatever <code>ssr</code> says: it runs no script
                      to reveal a streamed one.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>크롤러는 언제나 완성된 페이지를 받습니다.</strong> 검색엔진, AI 크롤러, 링크 미리보기는{" "}
                      <code>ssr</code> 값과 상관없이 모든 섹션이 제자리에 들어간 HTML을 받습니다. 스트리밍된 섹션을
                      드러낼 스크립트를 실행하지 않기 때문입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="guard" title="guard">
          <Docs.Title>guard</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`.guard(fn)` decides who may open a route before any of it renders. `rootLayout()`, `layout()` and `page()` each take it at most once: a second `.guard()` throws when the module loads.",
                ko: "`.guard(fn)`은 route의 어떤 부분도 그리기 전에 누가 그 route를 열 수 있는지 정합니다. `rootLayout()`, `layout()`, `page()`마다 한 번까지만 쓸 수 있으며, 두 번째 `.guard()`는 module을 불러올 때 오류를 던집니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "`fn` receives the route's typed arguments and `lang` (a layout's guard gets no `children`), and a second `{ path }`: the requested in-app path with its search, as `router.push` takes it, `undefined` while MCP lists the screen. It may be `async`, and it refuses with one of these calls:",
                ko: "`fn`은 route의 타입이 맞춰진 인자와 `lang`을 받고(layout의 guard는 `children`을 받지 않음), 두 번째 인자로 `{ path }`를 받습니다. `path`는 요청한 앱 안 경로와 쿼리로 `router.push`가 받는 형태이며, MCP가 화면 목록을 만들 때는 `undefined`입니다. `async`여도 되고, 아래 호출 중 하나로 거절합니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Call", ko: "호출" })} items={guardRefusalRows} />
            <div>
              {l.trans({
                en: "Prefer a guard to `getSelf({ unauthorize })` in a layout body: it runs before anything renders, so the redirect is a real 307 on the server. A layout that lets only a signed-in visitor through:",
                ko: "layout body 안의 `getSelf({ unauthorize })`보다 guard를 씁니다. guard는 무엇이든 그리기 전에 실행되므로 서버에서 redirect가 실제 307이 됩니다. 로그인한 방문자만 통과시키는 layout입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/project/_layout.tsx"
            language="tsx"
            code={`import { signedIn } from "@libs/shared/webkit";
import { layout } from "akanjs/client";

export default layout()
  .guard((_, { path }) => signedIn({ path }))
  .render(({ children }) => <div className="flex flex-col">{children}</div>);`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "A page that sends an archived ticket back to the list. A guard may await a query:",
                ko: "보관된 티켓이면 목록으로 돌려보내는 page입니다. guard 안에서 query를 await해도 됩니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/ticket/[ticketId].tsx"
            language="tsx"
            code={`import { fetch, Ticket } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page, router } from "akanjs/client";

export default page()
  .param("ticketId", ID)
  .guard(async ({ ticketId }) => {
    const ticket = await fetch.ticket(ticketId);
    if (ticket.status === "archived") router.redirect("/tickets");
  })
  .render(({ ticketId }) => {
    const { ticketView } = fetch.viewTicket(ticketId);
    return <Ticket.Zone.View view={ticketView} />;
  });`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "Where it runs", ko: "실행되는 곳" })}</Docs.SubSubTitle>
            <Docs.Table columns={guardRunColumns} rows={guardRunRows} stacked />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A route guard is not authorization for data.</strong> It decides who may open a screen and
                    redirects early. Every query is still judged by its endpoint's signal guards (
                    <code>guards: [...]</code>), so keep both. <code>path</code> builds a redirect target, never a
                    reason to let someone in: CSR asks a guard again only when the route or an argument it declared
                    moves.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>route guard는 데이터 권한 검사가 아닙니다.</strong> 누가 화면을 열 수 있는지 정하고 일찍
                    redirect할 뿐입니다. 화면이 부르는 query는 여전히 그 endpoint의 signal guard(
                    <code>guards: [...]</code>)가 판단하므로, 둘 다 둡니다. <code>path</code>는 redirect 대상을 만들
                    때만 쓰고 들여보낼지 정하는 데는 쓰지 않습니다. CSR은 route나 guard가 선언한 인자가 바뀔 때만
                    guard에 다시 묻기 때문입니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="prompt" title="prompt">
          <Docs.Title>prompt</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`.prompt(name, description)` publishes a page as an MCP prompt: a briefing of what the page fetched, for an agent to read. The description is the whole instruction the model gets, in English. A prompt opens no view; a component a host should draw is declared with `.app()`, below.",
                ko: "`.prompt(name, description)`은 page를 MCP prompt로 공개합니다. page가 가져온 데이터를 에이전트가 읽도록 정리한 브리핑입니다. description은 model이 받는 지시문 전체이며 영어로 씁니다. prompt는 view를 열지 않으며, 호스트가 그려야 할 컴포넌트는 아래의 `.app()`으로 선언합니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Declaration", ko: "선언" })} items={promptArgRows} />
            <div>
              {l.trans({
                en: "A ticket board published as a prompt:",
                ko: "티켓 보드를 prompt로 공개하는 page입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/project/[projectId]/board.tsx"
            language="tsx"
            code={`import { cnst, fetch, Ticket } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("projectId", ID, { desc: "The project to brief." })
  .search("status", cnst.TicketStatus, { desc: "Only this status." })
  .prompt("briefProjectTickets", "Brief the ticket board of one project.")
  .render(({ projectId, status }) => {
    const { ticketInitInProject } = fetch.initTicketInProject(
      projectId,
      status,
    );
    return <Ticket.Zone.Board init={ticketInitInProject} />;
  });`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "What an agent gets back", ko: "에이전트가 받는 답" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`prompts/get` runs the route's guards and then the page body, under the caller's token, and attaches what the body fetched. It draws nothing. What it answers depends on how the run went:",
                ko: "`prompts/get`은 호출자의 token으로 route의 guard를 먼저, 이어서 page body를 실행하고, body가 가져온 데이터를 붙여 답합니다. 화면은 그리지 않습니다. 실행 결과에 따라 이렇게 답합니다:",
              })}
            </div>
            <Docs.Table columns={promptAnswerColumns} rows={promptAnswerRows} stacked />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Data is masked.</strong> Each resource is masked by its endpoint's return model and
                      addressed by an <code>akan://</code> uri. One document travels once, however many queries read it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데이터는 마스킹됩니다.</strong> resource마다 endpoint의 return model로 마스킹되고{" "}
                      <code>akan://</code> uri로 주소가 붙습니다. 같은 도큐먼트는 여러 query가 읽어도 한 번만 갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Only lists are cut.</strong> They are trimmed to <code>promptBudget</code> characters,
                      60,000 by default. Change it with <code>option.setMcp({"{ promptBudget }"})</code> or{" "}
                      <code>AKAN_MCP_PROMPT_BUDGET</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>잘리는 것은 목록뿐입니다.</strong> 목록은 <code>promptBudget</code>자(기본 60,000자)에
                      맞게 잘립니다. <code>option.setMcp({"{ promptBudget }"})</code>나{" "}
                      <code>AKAN_MCP_PROMPT_BUDGET</code>
                      으로 바꿉니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Tools are the screen's own.</strong> The last line names the published tools of the
                      modules the page fetched from, limited to what this caller may see.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>tool은 그 화면의 것만 알려 줍니다.</strong> 마지막 줄에는 page가 데이터를 가져온 모듈의
                      공개 tool 중 호출자가 볼 수 있는 것만 나옵니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>A prompt is always a page.</strong> <code>endpoint()</code> has no <code>prompt()</code>{" "}
                    kind, and <code>Msg</code> is not public.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>prompt는 언제나 page입니다.</strong> <code>endpoint()</code>에는 <code>prompt()</code>{" "}
                    종류가 없고, <code>Msg</code>는 공개 API가 아닙니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="app" title="app">
          <Docs.Title>app</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`.app(name, description, load)` publishes one component of a page as an MCP App: a read-only tool, with its own view that an MCP Apps host draws in the chat. On the web, the element `load` returns reaches `.render()` as the argument named `name`, so the page draws it with the rest. A page may declare several apps.",
                ko: "`.app(name, description, load)`은 page의 컴포넌트 하나를 MCP App으로 공개합니다. 읽기 전용 tool이며, MCP Apps 호스트가 채팅 안에 그리는 자기 view를 가집니다. 웹에서는 `load`가 돌려준 엘리먼트가 `name`이라는 인자로 `.render()`에 들어오므로, page가 나머지와 함께 그립니다. page 하나에 app을 여러 개 선언해도 됩니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Declaration", ko: "선언" })} items={appArgRows} />
            <div>
              {l.trans({
                en: "A ticket page that publishes the ticket's view as an app and keeps the close button in `.render()`:",
                ko: "티켓 view를 app으로 공개하고, 닫기 버튼은 `.render()`에 두는 page입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/ticket/[ticketId].tsx"
            language="tsx"
            code={`import { fetch, Ticket } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("ticketId", ID, { desc: "The ticket to show." })
  .app(
    "showTicket",
    "Show one ticket with its status and assignee.",
    ({ ticketId }) => {
      const { ticketView } = fetch.viewTicket(ticketId);
      return <Ticket.Zone.View view={ticketView} />;
    },
  )
  .render(({ ticketId, showTicket }) => (
    <div className="flex flex-col gap-4">
      {showTicket}
      <Ticket.Util.Close ticketId={ticketId} />
    </div>
  ));`}
          />
          <Docs.Description>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>load</code> may only query.
                    </strong>{" "}
                    A mutation, a file upload, a room subscription or a message sent while <code>load</code> runs throws{" "}
                    <code>base.error.mutationInApp</code> before anything is built or sent: on the server through every{" "}
                    <code>await</code>, in a browser for <code>load</code>'s synchronous part. Put the buttons and forms
                    that write in <code>.render()</code> around the element.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>load</code>는 query만 할 수 있습니다.
                    </strong>{" "}
                    <code>load</code>가 실행되는 동안 mutation, 파일 업로드, room 구독, message 전송을 하면 무엇을
                    만들거나 보내기 전에 <code>base.error.mutationInApp</code>을 던집니다. 서버에서는 모든{" "}
                    <code>await</code>에 걸쳐, 브라우저에서는 <code>load</code>의 동기 부분에서 그렇습니다. 쓰기를 하는
                    버튼이나 form은 엘리먼트를 감싸는 <code>.render()</code>에 둡니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>
              {l.trans({ en: "What a tool call answers", ko: "tool 호출이 받는 답" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A call checks the arguments against the page's declarations, runs the route's guards, then runs the app's `load` alone: no layout body and no `.render()`. A refusal is a tool error (`isError`):",
                ko: "호출은 인자를 page의 선언과 대조하고 route의 guard를 실행한 다음, app의 `load`만 따로 실행합니다. layout body와 `.render()`는 실행하지 않습니다. 거절은 tool 오류(`isError`)로 답합니다:",
              })}
            </div>
            <Docs.Table columns={appAnswerColumns} rows={appAnswerRows} stacked />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Read-only by declaration.</strong> The tool carries <code>readOnlyHint: true</code> and{" "}
                      <code>openWorldHint: false</code>, since <code>load</code> may only query.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>읽기 전용으로 선언됩니다.</strong> <code>load</code>는 query만 할 수 있으므로 tool에{" "}
                      <code>readOnlyHint: true</code>, <code>openWorldHint: false</code>가 붙습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The view gets more than the model.</strong> A host with the{" "}
                      <code>io.modelcontextprotocol/ui</code> extension also receives{" "}
                      <code>{"structuredContent: { href, params, searchParams }"}</code>, where the view starts, and in{" "}
                      <code>_meta</code> the raw values of the load's queries (<code>akanjs/snapshot</code>) and the
                      caller's claims (<code>akanjs/account</code>). <code>_meta</code> is never shown to the model.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>view는 model보다 많이 받습니다.</strong> <code>io.modelcontextprotocol/ui</code> 확장을
                      가진 호스트는 view가 시작할 위치인{" "}
                      <code>{"structuredContent: { href, params, searchParams }"}</code>도 받고, <code>_meta</code>로
                      load가 부른 query의 원래 값(<code>akanjs/snapshot</code>)과 호출자의 claim(
                      <code>akanjs/account</code>)을 받습니다. <code>_meta</code>는 model에게 보이지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "The view", ko: "view" })}</Docs.SubSubTitle>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One file per app.</strong> <code>akan build</code> writes a single-file{" "}
                      <code>{"dist/apps/<app>/mcp-apps/<name>.html"}</code> beside <code>csr/</code>.{" "}
                      <code>akan start</code> writes <code>.akan/artifact/mcp-apps/</code> when a host first reads a
                      view, and again after a save. The tool points at it as <code>{"ui://<app>/apps/<name>"}</code>.
                      With <code>{"web: { csr: false }"}</code>, the tool has no view.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>app마다 파일 하나입니다.</strong> <code>akan build</code>는 <code>csr/</code> 옆에 단일
                      파일 <code>{"dist/apps/<app>/mcp-apps/<name>.html"}</code>을 쓰고, <code>akan start</code>는
                      호스트가 view를 처음 읽을 때 <code>.akan/artifact/mcp-apps/</code>에 쓰며 파일을 저장하면 다시
                      씁니다. tool은 이 view를 <code>{"ui://<app>/apps/<name>"}</code>으로 가리키며,{" "}
                      <code>{"web: { csr: false }"}</code>면 view 없이 tool만 공개됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It draws the element alone.</strong> The view runs <code>load</code> again, in the host's
                      language when the app speaks it, and draws the element inside the <code>_overrides.tsx</code> over
                      the page and the root layout's <code>McpAppRoot</code>, which renders <code>System.App</code> from{" "}
                      <code>akanjs/ui</code>: the root layout's theme, fonts and providers, with no frame, router or
                      websocket. An <code>_overrides.tsx</code> the web draws outside the root layout (on its folder, or
                      on one above it with no layout of its own) wraps <code>McpAppRoot</code>, so the toasts and
                      approvals it draws take it too. No layout body and no <code>.render()</code> runs in a view, so a
                      layout's <code>{"<Agent.Guide>"}</code> does not reach the host; one inside the element does.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>엘리먼트만 그립니다.</strong> view는 <code>load</code>를 다시 실행하고(앱이 호스트의
                      언어를 지원하면 그 언어로), 엘리먼트를 페이지 위의 <code>_overrides.tsx</code>와 root layout의{" "}
                      <code>McpAppRoot</code> 안에 그립니다. <code>McpAppRoot</code>는 <code>akanjs/ui</code>의{" "}
                      <code>System.App</code>을 렌더링하므로, frame·router·websocket 없이 root layout의 테마, 폰트,
                      provider만 갖춥니다. 웹에서 root layout 바깥에 그려지는 <code>_overrides.tsx</code>(root layout의
                      폴더, 또는 그 위에서 자기 layout이 없는 폴더의 것)는 <code>McpAppRoot</code>를 감싸므로, 그 안의
                      토스트와 승인 창에도 적용됩니다. view에서는 layout body도 <code>.render()</code>도 실행되지
                      않으므로 layout의 <code>{"<Agent.Guide>"}</code>는 호스트에 닿지 않고, 엘리먼트 안에 둔 것은
                      닿습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>First reads come from the snapshot.</strong> They take no round trip. A later read, such
                      as a refetch or another page of a list, is relayed by the host as <code>tools/call</code> under
                      the host's credential, so its endpoint must be a published tool or an app-only one (
                      <code>mcp: false</code>).
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>첫 읽기는 snapshot에서 옵니다.</strong> 왕복 요청이 없습니다. 다시 불러오기나 목록의 다음
                      페이지 같은 이후의 읽기는 호스트가 자기 자격 증명으로 <code>tools/call</code>을 보내 전달하므로,
                      그 endpoint는 공개된 tool이거나 app 전용 tool(<code>mcp: false</code>)이어야 합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Links open the web page.</strong> A link or <code>router.push</code> to a screen of your
                      app opens that screen's web page through the host, in the view's language and under the page's
                      basePath. A view never navigates inside itself: a fragment of its own screen scrolls it, and{" "}
                      <code>router.back()</code> and <code>router.refresh()</code> do nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>링크는 웹 페이지를 엽니다.</strong> 앱의 화면으로 가는 링크나 <code>router.push</code>는
                      호스트를 통해 그 화면의 웹 페이지를 view의 언어와 페이지의 basePath로 엽니다. view는 자기 안에서
                      이동하지 않습니다. 자기 화면의 fragment는 view를 스크롤하고, <code>router.back()</code>과{" "}
                      <code>router.refresh()</code>는 아무것도 하지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Read-only deployments keep apps.</strong> Under{" "}
                      <code>option.setMcp({"{ readOnly: true }"})</code> or <code>AKAN_MCP_READONLY</code>, app tools
                      and their views stay. The view refuses a write before it reaches the host with{" "}
                      <code>base.error.readOnlyDeployment</code>, toasted in the person's language.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>읽기 전용 배포에도 app은 남습니다.</strong>{" "}
                      <code>option.setMcp({"{ readOnly: true }"})</code>나 <code>AKAN_MCP_READONLY</code>에서도 app
                      tool과 view는 그대로입니다. view는 쓰기가 호스트에 닿기 전에{" "}
                      <code>base.error.readOnlyDeployment</code>로 거절하고, 사용자의 언어로 toast를 띄웁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="resolveRouteModule-isRouteDefinition" title="resolveRouteModule / isRouteDefinition">
          <Docs.Title>resolveRouteModule / isRouteDefinition</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every route loader reads route files through these two functions. App code never calls them; you need them only when you write a tool that loads route files itself.",
                ko: "모든 route loader는 이 두 함수로 route 파일을 읽습니다. 앱 코드에서는 부르지 않고, route 파일을 직접 불러오는 도구를 만들 때만 씁니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Function", ko: "함수" })}
              items={[
                {
                  name: "resolveRouteModule(mod, key, { kind, pattern })",
                  desc: l.trans({
                    en: "Unfolds a chain's default export into the named-export shape, and refuses a module whose default is not a chain.",
                    ko: "chain의 default export를 named-export 모양으로 펼칩니다. default가 chain이 아닌 module은 거절합니다.",
                  }),
                },
                {
                  name: "isRouteDefinition(value)",
                  desc: l.trans({
                    en: "True when the value is a `page()`, `layout()` or `rootLayout()` chain.",
                    ko: "값이 `page()`, `layout()`, `rootLayout()` chain이면 true입니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: "A script that loads one route file the way the server does:",
                ko: "서버와 같은 방식으로 route 파일 하나를 불러오는 스크립트입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/script/inspectRoute.ts"
            code={`import { isRouteDefinition, resolveRouteModule } from "akanjs/client";

const key = "project/[projectId]/_index.tsx";
const mod = await import(\`../page/\${key}\`);
const { module, definition } = resolveRouteModule(mod, key, {
  kind: "page",
  pattern: "/:lang/project/:projectId",
});
isRouteDefinition(mod.default); // true: this file exports a chain
module.default; // the render every loader reads`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It returns both shapes.</strong> <code>module</code> is what loaders read;{" "}
                      <code>definition</code> is set only for a chain module.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>두 모양을 함께 돌려줍니다.</strong> <code>module</code>은 loader가 읽는 모양이고,{" "}
                      <code>definition</code>은 chain module일 때만 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It checks the file.</strong> A named export beside the chain is always rejected.{" "}
                      <code>kind</code> also rejects a chain in the wrong kind of file, and <code>pattern</code> rejects
                      a <code>.param()</code> that does not match the path.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>파일을 검사합니다.</strong> chain 옆의 named export는 언제나 거절합니다. <code>kind</code>
                      를 넘기면 파일 종류와 맞지 않는 chain을, <code>pattern</code>을 넘기면 경로와 맞지 않는{" "}
                      <code>.param()</code>을 함께 거절합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Font-createFont" title="Font / createFont">
          <Docs.Title>Font / createFont</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Font` is the type of one entry in `rootLayout().fonts([...])`. The build subsets each font, serves it from `/_akan/fonts`, and preloads its regular weight.",
                ko: "`Font`는 `rootLayout().fonts([...])`에 넣는 항목 하나의 타입입니다. 빌드가 폰트마다 subset을 만들고, `/_akan/fonts`에서 제공하며, regular 굵기를 preload합니다.",
              })}
            </div>
            <Docs.OptionTable items={fontRows} />
            <div>
              {l.trans({
                en: "A Korean font in two weights, applied to the whole app:",
                ko: "두 가지 굵기의 한글 폰트를 앱 전체에 적용하는 예입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/_layout.tsx"
            language="tsx"
            code={`import "./styles.css";
import { rootLayout } from "akanjs/client";

export default rootLayout()
  .fonts([
    {
      name: "notosans",
      default: true,
      paths: [
        { src: "/fonts/NotoSansKR-Regular.woff2", weight: 400 },
        { src: "/fonts/NotoSansKR-Bold.woff2", weight: 700 },
      ],
      subsets: ["latin", "ks-x-1001"],
    },
  ])
  .render(({ children }) => children);`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Paths are public URLs.</strong> <code>/fonts/NotoSansKR-Regular.woff2</code> is read from{" "}
                      <code>apps/myapp/public/fonts/</code>. A relative path such as <code>./font.woff2</code> is not
                      found.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>경로는 public URL입니다.</strong> <code>/fonts/NotoSansKR-Regular.woff2</code>는{" "}
                      <code>apps/myapp/public/fonts/</code>에서 읽습니다. <code>./font.woff2</code> 같은 상대 경로는
                      찾지 못합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A variable font is one path.</strong> Write its range, as in{" "}
                      <code>weight: "400 700"</code>, and the build cuts the font's weight axis to it, so weights you do
                      not use are not downloaded.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>가변 폰트는 path 하나로 씁니다.</strong> <code>weight: "400 700"</code>처럼 범위를 적으면
                      빌드가 폰트의 굵기 축을 그 범위로 줄여, 쓰지 않는 굵기는 내려받지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Split a font with many letters.</strong> With <code>split: "auto"</code> and{" "}
                      <code>{'subsets: ["latin", "ks-x-1001"]'}</code>, a page first fetches Latin and the 1,200 most
                      common Hangul letters, then a file of rarer ones only when it shows one. The files keep their
                      names when your text changes. Letters in <code>subsetText</code>, or in the files of{" "}
                      <code>subsetFiles</code>, join the first file.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>글자가 많은 폰트는 나눕니다.</strong> <code>split: "auto"</code>와{" "}
                      <code>{'subsets: ["latin", "ks-x-1001"]'}</code>를 함께 쓰면 페이지는 라틴 문자와 가장 많이 쓰는
                      한글 1,200자를 먼저 받고, 드문 글자의 파일은 그 글자가 나올 때만 받습니다. 앱의 글이 바뀌어도 파일
                      이름은 그대로입니다. <code>subsetText</code>의 글자와 <code>subsetFiles</code>로 적은 파일의
                      글자는 첫 파일에 들어갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>createFont is a shim.</strong> <code>createFont</code> and the named factories{" "}
                      <code>Noto_Sans_KR</code>, <code>Inter</code>, <code>Roboto</code> and{" "}
                      <code>Nanum_Gothic_Coding</code> return <code>null</code>. They keep old font-factory imports
                      loading; they declare nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>createFont는 자리만 채우는 shim입니다.</strong> <code>createFont</code>와 이름 붙은
                      factory인 <code>Noto_Sans_KR</code>, <code>Inter</code>, <code>Roboto</code>,{" "}
                      <code>Nanum_Gothic_Coding</code>은 <code>null</code>을 돌려줍니다. 예전 font factory import가
                      깨지지 않게 둔 것이며, 폰트를 선언하지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Write the font list out.</strong> The build reads <code>.fonts([...])</code> from the source
                    without running it, through a <code>const</code> or a spread of one in the same file. A list from{" "}
                    <code>.map()</code> or another file stops <code>akan verify</code> and <code>akan build</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>폰트 목록은 값으로 풀어 씁니다.</strong> 빌드는 <code>.fonts([...])</code>를 실행하지 않고
                    소스에서 읽으며, 같은 파일의 <code>const</code>와 그 spread까지 따라갑니다. <code>.map()</code>이나
                    다른 파일에서 만든 목록은 <code>akan verify</code>와 <code>akan build</code>를 멈춥니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="usePage-msg-Err" title="usePage / msg / Err">
          <Docs.Title>usePage / msg / Err</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Translation, toast messages and the error class. Import them from your app's `@apps/<app>/client`, where the keys are typed by your dictionary.",
                ko: "번역, toast 메시지, 오류 클래스입니다. 앱의 dictionary로 key 타입이 붙은 `@apps/<app>/client`에서 import합니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Call", ko: "호출" })} items={pageRuntimeRows} />
            <div>
              {l.trans({
                en: "`usePage()` works in a server View, so translated text never needs a client component:",
                ko: "`usePage()`는 서버 View에서도 되므로, 번역 문구 때문에 클라이언트 컴포넌트를 만들 필요가 없습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/project/Project.View.tsx"
            language="tsx"
            code={`import { type cnst, usePage } from "@apps/myapp/client";

interface GeneralProps {
  project: cnst.Project;
}
export const General = ({ project }: GeneralProps) => {
  const { l } = usePage();
  return (
    <section>
      <h3>{l("project.name")}</h3>
      <p>{project.name}</p>
      <p>{l.trans({ en: "Read only", ko: "읽기 전용" })}</p>
    </section>
  );
};`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "In a store, `msg` reports a failed check and confirms success:",
                ko: "store에서는 `msg`로 검사 실패를 알리고 성공을 확인해 줍니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/project/project.store.ts"
            code={`import { store } from "akanjs/store";

import { fetch, msg, sig } from "../useClient";

export class ProjectStore extends store(sig.project, () => ({
  // state
})) {
  async inviteMember(projectId: string, email: string) {
    if (!email.includes("@")) {
      msg.error("project.error.invalidEmail");
      return;
    }
    await fetch.inviteMember(projectId, email);
    msg.success("project.inviteMemberSuccess", { duration: 5 });
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Validation reports, never throws.</strong> On the client, call <code>msg.error(key)</code>{" "}
                      and return early.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>검증 실패는 알리기만 하고 throw하지 않습니다.</strong> 클라이언트에서는{" "}
                      <code>msg.error(key)</code>를 부르고 바로 return합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A store action does not catch.</strong> A failed <code>fetch.*</code> rejects with the
                      server's <code>Err</code>, and the framework shows it as a toast.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>store action은 catch하지 않습니다.</strong> 실패한 <code>fetch.*</code>는 서버의{" "}
                      <code>Err</code>로 reject되고, 프레임워크가 그것을 toast로 띄웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One toast per key.</strong> <code>option.key</code> replaces an earlier toast with the
                      same key, and <code>data</code> fills the translation's parameters.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>key가 같으면 toast는 하나입니다.</strong> <code>option.key</code>가 같은 toast는 앞의 것을
                      바꾸고, <code>data</code>는 번역문의 매개변수를 채웁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="fetch-sig" title="fetch / sig">
          <Docs.Title>fetch / sig</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`fetch` calls the server's endpoints and slices; `sig` describes each model's signal so a store can be built from it. Import both from your app: `@apps/<app>/client` in UI, `../useClient` inside `lib/`.",
                ko: "`fetch`는 서버의 endpoint와 slice를 호출하고, `sig`는 model마다 signal 정보를 담아 store를 만들 수 있게 합니다. 둘 다 앱에서 import합니다. UI에서는 `@apps/<app>/client`, `lib/` 안에서는 `../useClient`입니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={fetchRows} />
            <div>
              {l.trans({
                en: "A store built from `sig.project` that archives a project and updates its list:",
                ko: "`sig.project`로 만든 store가 프로젝트를 보관 처리하고 목록을 갱신하는 예입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/project/project.store.ts"
            code={`import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ProjectStore extends store(sig.project, () => ({
  // state
})) {
  async archiveProject(projectId: string) {
    const project = await fetch.archiveProject(projectId);
    const { projectList } = this.get();
    this.set({ projectList: projectList.set(project).save() });
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Typed only in your app.</strong> The <code>akanjs/client</code> exports forward to the
                      runtime your app client registered, without its types.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>타입은 앱에서만 붙습니다.</strong> <code>akanjs/client</code>의 export는 앱 client가
                      등록한 런타임으로 호출을 넘기지만, 앱의 타입은 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Load in the route.</strong> A client component reads <code>st.use.*</code> and writes{" "}
                      <code>st.do.*</code>; the route loads data and passes it down as <code>init</code> or{" "}
                      <code>view</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데이터는 route에서 불러옵니다.</strong> 클라이언트 컴포넌트는 <code>st.use.*</code>로 읽고{" "}
                      <code>st.do.*</code>로 씁니다. route가 데이터를 불러와 <code>init</code>이나 <code>view</code>로
                      넘깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Every call carries the token.</strong> After <code>setAuth</code>, each call sends the
                      JWT.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모든 호출에 token이 실립니다.</strong> <code>setAuth</code> 다음부터는 호출마다 JWT를
                      보냅니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="getCookie-setCookie-getAccount-getAuthToken"
          title="getCookie / setCookie / getAccount / getAuthToken"
        >
          <Docs.Title>getCookie / setCookie / getAccount / getAuthToken</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Read cookies and the signed-in account from any component, server or browser. The auth token sits in a cookie named per app.",
                ko: "서버든 브라우저든 어느 컴포넌트에서나 cookie와 로그인한 계정을 읽습니다. 인증 token은 앱마다 이름이 다른 cookie에 들어 있습니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Function", ko: "함수" })} items={cookieRows} />
            <div>
              {l.trans({
                en: "`libs/shared` builds `getSelf()` on top of `getAccount()`. Trimmed, it reads:",
                ko: "`libs/shared`의 `getSelf()`는 `getAccount()` 위에 만들어져 있습니다. 줄여 보면 이렇습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/webkit/cookie.ts"
            code={`import type { Self } from "@libs/shared/common";
import { getAccount, router } from "akanjs/client";

export const getSelf = (option?: { unauthorize: string }) => {
  // undefined when signed out, or when the token belongs to another app
  const self = getAccount<{ self?: Self }>().self;
  if (!self && option) router.redirect(option.unauthorize);
  return self;
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Why the key is per app.</strong> Cookies carry no port, so two apps on one host would
                      share a single <code>jwt</code> cookie. Read it with <code>getAuthToken()</code>, never by name.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>key가 앱마다 다른 이유.</strong> cookie에는 port가 없어서, 한 host의 두 앱이{" "}
                      <code>jwt</code> cookie 하나를 나눠 쓰게 됩니다. 이름으로 직접 읽지 말고{" "}
                      <code>getAuthToken()</code>을 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A first drawing takes its cookie from the server.</strong> The browser's may have changed
                      while the page was on its way, and React then throws the server's HTML away. Read it in a server
                      component and pass it down as a prop. In a client component, call <code>getCookie</code> from a
                      handler or an effect, not in <code>useState</code> or the render.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>처음 그릴 때 쓰는 cookie는 서버에서 받습니다.</strong> 페이지가 오는 동안 브라우저의
                      cookie가 바뀔 수 있고, 그러면 React가 서버의 HTML을 버리고 다시 그립니다. 서버 컴포넌트에서 읽어
                      prop으로 내려 주세요. 클라이언트 컴포넌트에서는 <code>getCookie</code>를 <code>useState</code>나
                      렌더링이 아니라 이벤트 핸들러나 effect에서 부릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>getAccount reads what the server honors.</strong> It decodes the app's cookie or an{" "}
                      <code>Authorization: Bearer</code> header, the same two credentials the server accepts.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>getAccount는 서버가 인정하는 것만 읽습니다.</strong> 앱의 cookie나{" "}
                      <code>Authorization: Bearer</code> header를 풉니다. 서버가 받아 주는 자격 증명도 이 두 가지입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="setAuth-initAuth-resetAuth" title="setAuth / initAuth / resetAuth">
          <Docs.Title>setAuth / initAuth / resetAuth</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "These three keep `fetch`, the cookie and client storage holding the same token. Call `setAuth` after sign-in; the framework already calls `initAuth` at startup.",
                ko: "이 세 함수는 `fetch`, cookie, 클라이언트 storage가 같은 token을 갖게 합니다. 로그인 뒤에는 `setAuth`를 부르고, `initAuth`는 프레임워크가 시작할 때 이미 부릅니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Function", ko: "함수" })} items={authRows} />
            <div>
              {l.trans({
                en: "Signing in from an account module of your own is one call to the server and one `setAuth`:",
                ko: "직접 만든 계정 모듈의 로그인은 서버 호출 한 번과 `setAuth` 한 번입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/member/member.store.ts"
            code={`import { setAuth } from "akanjs/client";
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class MemberStore extends store(sig.member, () => ({})) {
  async signinMember(email: string, password: string) {
    const { jwt } = await fetch.signinMember(email, password);
    setAuth({ jwt });
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Sign-out swaps the token too.</strong> The <code>libs/shared</code> stores call{" "}
                      <code>setAuth</code> after sign-in, and after sign-out with the token{" "}
                      <code>fetch.signoutUser(…)</code> returns.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>로그아웃도 token을 바꿔 끼웁니다.</strong> <code>libs/shared</code>의 store는 로그인 뒤에{" "}
                      <code>setAuth</code>를 부르고, 로그아웃 뒤에도 <code>fetch.signoutUser(…)</code>가 돌려준
                      token으로 다시 부릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Every tab follows the account.</strong> When <code>setAuth</code> or{" "}
                      <code>resetAuth</code> changes who is signed in, the origin's other tabs take over the new
                      credential, reconnect their socket and run <code>router.refresh()</code>, guards included; a token
                      refresh moves none, even with a new role. Call <code>resetAuth</code> after the server ended its
                      session. Clear your own state on the window's <code>akan:auth</code> event with{" "}
                      <code>event.detail.fromTab</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모든 탭이 계정을 따라갑니다.</strong> <code>setAuth</code>나 <code>resetAuth</code>로
                      로그인한 계정이 바뀌면, 같은 origin의 다른 탭도 새 인증을 넘겨받고 socket을 다시 연결한 뒤 guard를
                      포함해 <code>router.refresh()</code>를 합니다. token 갱신에는 역할이 바뀌어도 움직이지 않습니다.{" "}
                      <code>resetAuth</code>는 서버가 세션을 끝낸 뒤에 부르세요. store에 직접 둔 상태는 window의{" "}
                      <code>akan:auth</code> 이벤트에서 <code>event.detail.fromTab</code>이 <code>true</code>일 때 직접
                      비웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>An open form loses what somebody else typed.</strong> Once another person signs in, or its
                      person signs out, it is back as it opened. A visitor who signs in keeps theirs, unless their token
                      carries an id, which makes them a person too: to keep those words, read the form before{" "}
                      <code>setAuth</code> and set it again right after.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>열린 폼에 다른 사람의 입력은 남지 않습니다.</strong> 다른 사람이 로그인하거나 쓰던 사람이
                      로그아웃하면 폼은 처음 열린 상태로 돌아갑니다. 방문자가 쓰던 폼은 로그인해도 그대로지만, token에
                      id가 있는 방문자는 한 사람으로 칩니다. 그 입력을 남기려면 <code>setAuth</code> 전에 폼을 읽어 두고
                      바로 뒤에 다시 넣으세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A foreign token is dropped.</strong> <code>initAuth</code> ignores a token minted for
                      another app or environment, and clears it when it came from the cookie.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>다른 앱의 token은 버립니다.</strong> <code>initAuth</code>는 다른 앱이나 환경에서 발급된
                      token을 무시하고, cookie에서 온 것이면 지웁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="device" title="Device">
          <Docs.Title>Device</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Device` wraps what the native runtime exposes on a phone: platform, safe area, keyboard, haptics and scroll. The framework loads it once in the browser; read it with `Device.getDevice()`.",
                ko: "`Device`는 네이티브 런타임이 폰에서 제공하는 platform, safe area, 키보드, 햅틱, 스크롤을 감쌉니다. 프레임워크가 브라우저에서 한 번 불러 두므로 `Device.getDevice()`로 꺼내 씁니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={deviceRows} />
            <div>
              {l.trans({
                en: "A button that vibrates lightly before it acts:",
                ko: "동작하기 전에 가볍게 진동하는 버튼입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/ui/HapticButton.tsx"
            language="tsx"
            code={`"use client";
import { Device } from "akanjs/client";
import type { ReactNode } from "react";

interface HapticButtonProps {
  onClick: () => void;
  children: ReactNode;
}
export const HapticButton = ({ onClick, children }: HapticButtonProps) => {
  return (
    <button
      type="button"
      onClick={() => {
        void Device.getDevice().vibrate("light");
        onClick();
      }}
    >
      {children}
    </button>
  );
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Browser only.</strong> On the server and before boot, <code>Device.getDevice()</code>{" "}
                      throws. Call it from an event handler or an effect.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>브라우저에서만 씁니다.</strong> 서버에서나 부팅 전에는 <code>Device.getDevice()</code>가
                      오류를 던집니다. 이벤트 핸들러나 effect 안에서 부릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The web is a safe no-op.</strong> On the web, keyboard and haptics do nothing and the
                      insets are 0, so no platform check is needed.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>웹에서는 조용히 넘어갑니다.</strong> 웹에서는 키보드와 햅틱이 아무 일도 하지 않고 inset은
                      0이므로, platform을 따로 확인하지 않아도 됩니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.LinkGrid
              items={[
                {
                  href: "/references/akanjs/native/overview",
                  title: l.trans({ en: "Every Native Feature", ko: "네이티브 기능 전체" }),
                  desc: l.trans({
                    en: "What an app can call, and where each feature works.",
                    ko: "앱이 부를 수 있는 기능과 기능마다 되는 플랫폼입니다.",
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
