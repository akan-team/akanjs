# akanjs/client

- Source: /references/akanjs/client
- Mirror: /llms/pages/references/akanjs/client.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/client (#akanjs-client)
- router (#router)
- cn (#cn)
- ModelProps / ModelsProps (#ModelProps-ModelsProps)
- page / layout / rootLayout (#page-layout-rootLayout)
- layout / rootLayout Stages (#layout-rootLayout-stages)
- PageConfig (#PageConfig)
- guard (#guard)
- prompt (#prompt)
- app (#app)
- resolveRouteModule / isRouteDefinition (#resolveRouteModule-isRouteDefinition)
- Font / createFont (#Font-createFont)
- usePage / msg / Err (#usePage-msg-Err)
- fetch / sig (#fetch-sig)
- getCookie / setCookie / getAccount / getAuthToken (#getCookie-setCookie-getAccount-getAuthToken)
- setAuth / initAuth / resetAuth (#setAuth-initAuth-resetAuth)
- Device (#device)

## Content

### akanjs/client

`akanjs/client` is what route files and client code import from the framework: the route chain, navigation, class merging, auth helpers, device access and font declarations.

Export

- page, layout, rootLayout: The route chain: the one default export of every route file.

- PageConfig: What `.config()` takes: transition, safe area, cache and SSR mode.

- router: Moves between routes and adds the locale and basePath for you.

- cn: Joins class names and resolves Tailwind conflicts.

- ModelProps, ModelsProps: Prop types for components that draw one record or a list.

- usePage, msg, Err, fetch, sig: Runtime proxies without your app's types. Import the typed ones from `@apps/<app>/client`.

- getCookie, getAccount, getAuthToken: Read cookies, the auth token and the signed-in account.

- setAuth, initAuth, resetAuth: Save or clear the auth token in fetch, the cookie and storage at once.

- resolveServerUrl: Puts a stored `/api/…` URL on the server's origin when a CSR page is served elsewhere, such as in a desktop app.

- usePendingNavigation, PendingLocation: The `{ href, pathname, path, searchParams }` a navigation is loading, from the press until its page or `.loading()` shows, for a skeleton or dimmed pane. `null` otherwise, and for a page the browser already holds.

- Device: Platform, safe area, keyboard, haptics and scroll of the device.

- Font: The type of one font entry in `rootLayout().fonts([...])`.

- isMcpView: True when the page runs as an MCP App view inside an agent host's chat, where it posts nothing to its parent frame.

- breakpointQuery, TailwindBreakpoint: The media query Tailwind's `md:` (or, with `{ below: true }`, `max-md:`) matches, for `matchMedia` in a component.

- transitionTypes, TransitionType: The page transitions `.config({ transition })` takes.

- resolveRouteModule, isRouteDefinition: Used by route loaders. App code never calls them.

**Most of it runs on the server too.** `page()`, `cn`, `getCookie` and `getAccount` work in server components; `router.back()`, `setCookie` and `Device` need the browser.

**Typed helpers come from your app.** `usePage`, `fetch`, `msg`, `Err` and `sig` here do not know your app's types. Import them from `@apps/<app>/client` to get your own dictionary keys and endpoints.

### router

`router` moves between routes from stores, event handlers and utilities. Give it the app path: it adds the locale and basePath itself.

Method

- push(href, { scrollToTop, shallow, external }): Goes to a route and adds a history entry. A URL on another origin is refused unless `external: true`. Browser only; on the server, use `redirect()`.

- replace(href, { shallow, external }): Goes to a route in place of the current history entry. Takes `external` as `push` does. Browser only; on the server, use `redirect()`.

- back(): Goes back one entry. Browser only.

- postPathChange(change): Tells the frame that embeds this page where it went: a new path, or `{ page }` of a paginated list. Posts nothing in an MCP App view.

- backOrFallback(href?): Goes back, or replaces with `href` when there is no history. Defaults to the index path. A browser tab this app opened, with nothing to go back to, is closed instead.

- backOrReplace(href): Leaves a page state a `push` opened in the query (a record in `?id=`): goes back when the entry under this one is `href`, else replaces this entry with `href`, keeping the scroll. Browser only.

- refresh({ scope }): Renders the current route again: its guards, layouts and page. `{ scope: "page" }` renders the page alone and keeps the layouts and the guards' verdict, for a change only the page shows; in a native app that skips every read the layouts make. On the web one request answers the whole route, so scope is only a hint. Browser only.

- redirect(href, { method, status, external }): On the server, answers with a redirect (307 by default). In the browser, navigates: a guard's or a render's first one counts, and 20 in a row that end nowhere show an error page. A URL on another origin goes to the index path instead unless `external: true`.

- notFound(): Shows the nearest layout's .notFound() view with a 404. Raised in a body under a .loading() after the page has begun streaming, the view still shows but a browser keeps status 200; crawlers and ssr: "block" routes get the 404.

- isNotFoundView(): Whether the page on screen is the not-found view, drawn for an unmatched path or a `notFound()`.

- setLang(lang): Switches the locale and stays on the same route. The app starts in it next time, unless the address names another. Browser only.

- keepLang(lang): Keeps a locale for the next start as `setLang` does, and leaves the page as it is. For a language read from the account. Browser only.

- getPath(): The current route without the locale and basePath. Browser only.

- getDestination(): Where the app is going, or is: a `PendingLocation`. Add a query value to its `href`, never to `getPath()`.

- getPrefixedPath(path): Adds the locale and basePath to a path when the app has a basePath.

- navigation(): The last push, replace or back as a promise. It rejects when a navigation guard or the route refused to move.

- addNavigationGuard(guard): Asks `guard({ kind, isBack, from, to })` before each in-app move; `false` keeps the page. `isBack` marks a step back, also when no page is under this one and the move is a `replace`. Returns the remover. A page uses `useNavigationGuard`.

- prefetch(href, { priority }): Loads a route's page before the click, in a built app only. On an SSR page it asks the server for the page, and `priority: "low"` waits behind hovered links; a write this tab sends through `fetch` drops what was prefetched, unless it passes `{ keepsReads: true }`.On a CSR page it reads the script chunks of the page and its layouts and renders nothing, and `priority: "low"` reads one per idle moment. Returns a call that withdraws it while it still waits.

A store action that opens the record it just created:

**apps/myapp/lib/project/project.store.ts**

```ts
import { router } from "akanjs/client";
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ProjectStore extends store(sig.project, () => ({
  // state
})) {
  async duplicateProject(projectId: string) {
    const project = await fetch.duplicateProject(projectId);
    router.push(`/project/${project.id}`); // → /en/project/<id>
  }
}
```

**Paths are app-internal.** Write `/profile`, not `/en/profile`. A path that already starts with the locale is accepted too.

**Redirect from a guard.** In a route's `.guard()`, `router.redirect("/signin")` answers the request with a 307 before anything renders, even after an awaited query.

**A page visited before shows at once.** A link or Back on an SSR page draws it from memory, which holds the last 16 until the account changes or one refuses the visitor. After 15 seconds, or a write through `fetch`, it is asked for again behind and swapped in, keeping scroll, open forms and component state.

**Two quick moves build on each other.** `router.getPath()` and `window.location` keep the old address until the new page is drawn. `router.getDestination()` is the address the last `push` or `replace` is loading, so a query value added to it keeps the one before. A move a navigation guard still holds is not in it.

**`shallow` keeps the page.** An SSR push or replace that keeps the path writes the URL and the store's search params without asking the server, as do back and forward between them. Client components see it at once, a server component's `.search()` at the next full navigation. A new path, one still loading and a CSR app navigate normally.

**A navigation guard keeps an unsaved page.** It is asked for `push`, `replace`, `back`, a `Link`, the browser's back and forward, a native back or swipe, and the agent's `navigate`; a refused browser back is undone before the page changes.

A guard that throws or rejects keeps the page too, and a move made while one is still deciding is refused. Redirects, `notFound()`, `setLang` and moves off the origin are not asked — closing the tab is `beforeunload`'s.

### cn

`cn` is the only class-combining function. It joins class strings and resolves Tailwind conflicts, Akan's semantic tokens included.

A component that adds one conditional class and takes the caller's className last:

**apps/myapp/ui/Chip.tsx**

```tsx
import { cn } from "akanjs/client";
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
};
```

**Only for a condition or a merge.** A fixed class string stays a plain string. Reach for `cn` when a part is conditional or the caller passes `className`.

**The caller goes last.** The last class wins a conflict, so the incoming `className` can override the defaults.

**Tokens resolve too.** `cn("bg-primary", "bg-open")` keeps only `bg-open`, because the semantic color and radius tokens are registered.

**No object syntax.** Write `cond && "x"`, not `{ x: cond }`. `clsx` and a raw `twMerge` are not used.

### ModelProps / ModelsProps

`ModelProps` types a Unit that draws one record: `ModelProps<"user", cnst.LightUser>` puts the record under `user`. `ModelsProps` types a component that draws a list.

- user (cnst.LightUser): The record, under the key named by the first type argument.

  - required

- className (string): Classes from the caller.

- href (string): Where the card links to.

- onClick ((model) => unknown): Called with the record when it is clicked.

- slice (SliceMeta): The slice the record came from.

- actions (DataAction[]): `"edit"`, `"view"`, `"remove"` or an element, shown as row actions.

- columns (DataColumn[]): Columns to show when the record is drawn as a table row.

- init (FetchInitForm): How to load the list: `page`, `limit`, `sort`, `insight` and so on.

- query (QuerySetting): Which filter to list with, as `{ queryKey, args }`.

- slice (SliceMeta): The slice the list came from.

- onClickItem ((model) => unknown): Called with the clicked record.

A Unit card that links to the record:

**apps/myapp/lib/user/User.Unit.tsx**

```tsx
import type { cnst } from "@apps/myapp/client";
import type { ModelProps } from "akanjs/client";
import { Link } from "akanjs/ui";

export const Card = ({ user, href }: ModelProps<"user", cnst.LightUser>) => {
  return (
    <Link href={href ?? `/user/${user.id}`}>
      {user.nickname}
    </Link>
  );
};
```

**Units and Views take the model.** They are server components, so a `cnst` model prop never has to cross to the browser.

**Utils and Zones take an id.** They are client components: take `userId: string` and read the model from the store. A current Zone types its `init` prop with `ClientInit` from `akanjs/fetch`.

### page / layout / rootLayout

Every route file has exactly one export: a chain that starts with `page()`, `layout()` or `rootLayout()` and ends with `.render()`. Each route setting is one stage of that chain.

`page()` goes in a page file: `<name>.tsx` or `_index.tsx`.

`layout()` goes in a `_layout.tsx`.

`rootLayout()` goes in the root `_layout.tsx` of the app or of a basePath.

Stages by chain

Stage

page

layout

rootLayout

- Every chain

  - .param(name, Type): One `[name]` segment of the path. A page declares every segment in its path.

  - .search(name, Type): One query key. Written as `[Type]`, it is a list.

  - .config(options): A `PageConfig`: transition, safe area, cache and SSR mode.

  - .head(node | fn): The `<title>`, `<meta>` and `<link>` tags, written as JSX. A CSR app reads the `<title>` alone.

  - .guard(fn): Runs before anything on the route renders, and refuses with a redirect or a not-found.

  - .loading(fn, option?): Shown while render awaits, with path values but no search values. On a page(), { atPress: true } also shows it once a press to another path of the same page (/chat/a to /chat/b) has waited 150 ms; { atPress: { delayMs } } sets the wait. It is the fallback drawn for the path being left, so draw nothing from its arguments.

  - .render(fn): The last stage. Draws the route from the typed arguments.

- Page only

  - .prompt(name, desc): Publishes the screen as an MCP prompt: a briefing of what the page fetched.

  - .app(name, desc, load): Publishes one component of the page as an MCP App: a read-only tool with its own view.

- Layouts only

  - .notFound(fn): What the subtree shows when a page is not found.

  - .error(fn): What the subtree shows when rendering throws.

- Root layout only

  - .fonts(Font[]): Fonts the build subsets and preloads.

  - .theme(name): The theme the page opens with.

  - .manifest(obj): The web app manifest.

  - .layoutStyle(…): Full-width web layout, or a centered phone column.

  - .viewport(obj): The viewport and theme-color meta.

  - .reconnect(on?): The connection-lost overlay.

  - .wsConnect(on?): When the websocket opens: on load, on first use, or only on `fetch.instance.connect()`.

Available

Not available

What render receives

Each declared argument arrives already typed:

Declared as

Arrives as

Note

- ID · String — string

- Int · Float — number

- Boolean — boolean

- Date — Dayjs — A day.js date.

- cnst.TicketStatus — "open" | … — An `enumOf` class arrives as its value union.

- [String] — string[] — Search only. Repeat the key: `?tags=a&tags=b`.

A page that reads one path segment and two query keys:

**apps/myapp/page/project/[projectId]/_index.tsx**

```tsx
import { fetch, Project } from "@apps/myapp/client";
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
  });
```

**Every search value is optional.** A missing or unreadable one arrives as `undefined`. A path value that fails its type answers not-found.

**lang is always there.** Every route sits under the locale segment, so every stage receives `lang` as a string. Never declare it with `.param()`.

**Render is not a React component.** Call `usePage()`, `getSelf()` and `fetch.*` inside it, and make it `async` only when it awaits.

**A route only reads while it renders.** A mutation sent from `.render()`, `.guard()` or `.head()` throws `base.error.mutationInRender`, since opening a link would perform it. Send it from a user action; pass `{ duringRender: true }` only for a write that is harmless to repeat and safe for anyone to trigger.

**Names are string literals.** A `[projectId]` folder needs `.param("projectId", ID)` with that literal name; the same goes for `.prompt("name", …)` and `.app("name", …)`.

**A route file exports only its chain.** A named export beside the chain, or `page()` in a `_layout.tsx`, breaks the build.

### layout / rootLayout Stages

`layout()` takes every `page()` stage except `.prompt()` and `.app()`, and its render also receives `children`. It may declare only the `[x]` segments it reads.

layout() adds

- .notFound(fn) (({ pathname, params, searchParams }) => node): What the subtree shows when a page is not found. Replaces the legacy `NotFound` export.

- .error(fn) (({ error, digest, pathname }) => node): What the subtree shows when rendering throws. Replaces the legacy `Error` export.

rootLayout() adds

These are app-wide settings, so only the root `_layout.tsx` of an app or a basePath sets them.

- .fonts(fonts) (Font[]): Fonts to subset and preload. Write the list out in this file; see `Font / createFont` below.

- .theme(theme) ("system" | "css" | string): `system` follows the OS, `css` sets no `data-theme`, and any other name is set as is.

- .manifest(manifest) (WebAppManifest): The PWA manifest, served at `/manifest.webmanifest`; a CSR or native bundle carries it inline.

- .layoutStyle(style) ("web" | "mobile", default "web"): `mobile` centers the app in a column at most 600px wide, and fills a narrower screen.

- .viewport(viewport) (RouteViewport): `fitCover` draws under the notch (native default), `interactiveWidget` the keyboard mode, `themeColor` one or per theme.

- .reconnect(on = true) (boolean, default operationMode === "local"): Shows an overlay while the websocket is disconnected.

- .wsConnect(on = true) (boolean, default first use): Unset, the websocket opens at the first subscribe or message, or on load while `.reconnect()` is on. `true` connects on load. With `false`, call `fetch.instance.connect()` before subscribing.

An app's root layout. `import "./styles.css";` stays its first line:

**apps/myapp/page/_layout.tsx**

```tsx
import "./styles.css";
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
  .render(({ children }) => children);
```

A nested layout that reads one segment and draws a not-found screen for its subtree:

**apps/myapp/page/org/[orgId]/_layout.tsx**

```tsx
import { Org } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { layout } from "akanjs/client";

export default layout()
  .param("orgId", ID)
  .notFound(({ pathname }) => <p>{pathname}</p>)
  .render(({ orgId, children }) => (
    <Org.Zone.Shell orgId={orgId}>{children}</Org.Zone.Shell>
  ));
```

**A theme cookie wins.** Once the user picks a theme, the `theme` cookie overrides `.theme()` on the next load.

**No argument means on.** `.reconnect()` and `.wsConnect()` with no argument are `true`.

### PageConfig

`PageConfig` is the object `.config()` takes. It sets how a route enters, how much room it keeps for the device edges, and how the server sends it.

- transition ("none" | "fade" | "bottomUp" | "stack" | "scaleOut", default by platform): Enter animation. Nested routes use `stack` on iOS, `scaleOut` on Android, `none` elsewhere.

- safeArea (boolean | "top" | "bottom" | { top, bottom, android }, default on in the app, off on the web): Pads the page for the notch and the home bar. The web needs `.viewport({ fitCover: true })`.

- topInset (number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }, default 0; in the app, the chrome's height): Space kept for a fixed top bar: px, or px per breakpoint from its width up. `true` means 48.

- bottomInset (number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }, default 0; in the app, the chrome's height): Space kept for a fixed bottom bar, in the same forms. `{ base: 48, md: 0 }` reserves a phone-only bar.

- overlay (boolean | "top" | "bottom", default false): Runs the page under that side's safe area and inset, for a translucent bar; scrollers pad by `--akan-overlay-*`.

- navbarMotion ("crossfade" | "page", default "crossfade"): In the app, `page` moves the navbar with its page on every transition, for a bar with no fill of its own; `crossfade` keeps one bar and crossfades.

- gesture (boolean, default on for nested routes on iOS): Allows swipe-back. With no page under, it opens the app's `indexPath`.

- cache (boolean, default true for top-level routes): In the app shell, keeps the page's last render to show again on return.

- ssr ("stream" | "block" | "static", default "stream"): `stream` sends the shell first; `block` waits for every section; `static` sends HTML with no client code.

- topSafeAreaColor (string, default background color): Color painted behind the top safe area.

- bottomSafeAreaColor (string, default background color): Color painted behind the bottom safe area.

- prefetch (boolean, default true): `false` answers a Link's prefetch of the page without rendering it; the click renders it. On a layout, it covers every page below.

- pageCache ({ ttl?, tags? }): How long (ms) the server keeps the page, and the `tags` by which `PageCacheControl` drops it. A layout's tags add up.

- canonicalQuery (boolean, default true): `false` keys the page in the RSC and HTML result caches on its query exactly as requested, instead of sorted and without the `AKAN_ROUTE_CACHE_TRACKING_PARAMS`. On a layout, it covers every page below.

- rscPatchHeadSafe (boolean, default false): `true` renders the page alone, keeping the layouts above it as drawn, on a move from a sibling page or another param or query of itself. Its `.head()` must be plain `title`, `meta` and `link` tags, and the layouts above must draw on the server only from args they declare with `.param()` or `.search()`. Otherwise it is fetched whole.

- stackOn (string, default the link's leading routes): The screen a native app's deep link lays under the page with nothing behind it: a route pattern taking the link's params (`/org/:orgId`), whose `stackOn` chains on. On a layout, it covers every page below.

- keep (boolean, default false): On a layout, in a native app: the pages under it that turn without a transition (`transition: "none"`, a tab bar's pages) are drawn under one instance of it and of the layouts above it. Its render runs once for them, so path-dependent output belongs in a component reading `usePage()`. A sliding page keeps its own chain. Not inherited.

- devOnly (boolean, default false): Keeps the route out of `akan build`. It still serves under `akan start`.

A playground page that slides up, pads for the notch, and never ships to production:

**apps/myapp/page/playground.tsx**

```tsx
import { Playground } from "@apps/myapp/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "bottomUp", safeArea: true, devOnly: true })
  .render(() => <Playground />);
```

**Configs merge down the tree.** A layout's config applies to every route under it, and the page's own value wins.

**devOnly is a literal.** Write `true` or `false` in place or in a `const` of the same file; after settings from another file, end with it. On a `_layout.tsx` it drops every route under that folder.

**block trades speed for a clean error page.** With `ssr: "block"` the Loading fallback never reaches the browser. Use it only where SEO and first paint do not matter.

**static is for a page that is only read.** With `ssr: "static"` no React or store reaches the browser: a `Link` loads the next page whole, and a menu, form or `Link.Back`, its layouts' included, does nothing.

**Crawlers always get the whole page.** A search engine, an AI crawler or a link preview receives every section already in place, whatever `ssr` says: it runs no script to reveal a streamed one.

### guard

`.guard(fn)` decides who may open a route before any of it renders. `rootLayout()`, `layout()` and `page()` each take it at most once: a second `.guard()` throws when the module loads.

`fn` receives the route's typed arguments and `lang` (a layout's guard gets no `children`), and a second `{ path }`: the requested in-app path with its search, as `router.push` takes it, `undefined` while MCP lists the screen. It may be `async`, and it refuses with one of these calls:

Call

- router.redirect(href): Sends the visitor to `href`. On the server, a real 307, even after an awaited query.

- router.notFound(): Shows the nearest layout's `.notFound()` view. On the server, a 404.

- getSelf({ unauthorize: "/signin" }): Redirects to `unauthorize` when no one is signed in.

- signedIn({ path, unauthorize = "/signin" }): The same check, from `@libs/shared/webkit`, with `?redirect=<path>` on `unauthorize`; a bare string is `unauthorize`. Call it inside an arrow, `.guard((_, { path }) => signedIn({ path }))`: `.guard(signedIn)` would hand it the route's arguments.

Prefer a guard to `getSelf({ unauthorize })` in a layout body: it runs before anything renders, so the redirect is a real 307 on the server. A layout that lets only a signed-in visitor through:

**apps/myapp/page/project/_layout.tsx**

```tsx
import { signedIn } from "@libs/shared/webkit";
import { layout } from "akanjs/client";

export default layout()
  .guard((_, { path }) => signedIn({ path }))
  .render(({ children }) => <div className="flex flex-col">{children}</div>);
```

A page that sends an archived ticket back to the list. A guard may await a query:

**apps/myapp/page/ticket/[ticketId].tsx**

```tsx
import { fetch, Ticket } from "@apps/myapp/client";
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
  });
```

Where it runs

Where

What happens

- Server render — Guards run in order, root layout first and page last, before any layout body and before the route's arguments are checked. A redirect is a real 307 and a not-found a 404, even after an awaited query. A query in a guard that the server refuses with 403 or 404 answers not-found, so the page never confirms the record exists.

- Client navigation — A page's layers wait for its guards. The verdict is kept by what the guards read and lasts while a layer of that location is on screen; a page back in front asks again in the background while what it drew stays, and a refusal blanks it.A guard that moves the router ends the chain, and the page draws nothing. Root layouts are drawn once for every page and are not gated themselves, but their guards still run in each page's chain.

- MCP — A page prompt or app tool runs the route's guards before anything else, and a refusal ends it as a redirect or a not-found. `prompts/list` and the page tools in `tools/list` show only the screens whose guards admit the caller.A listing knows no arguments: a guard that reads one admits the caller there and is checked again on the call. If the guards do not answer within 1 s, the list is served unfiltered; the calls are still checked.

**A route guard is not authorization for data.** It decides who may open a screen and redirects early. Every query is still judged by its endpoint's signal guards (`guards: [...]`), so keep both. `path` builds a redirect target, never a reason to let someone in: CSR asks a guard again only when the route or an argument it declared moves.

### prompt

`.prompt(name, description)` publishes a page as an MCP prompt: a briefing of what the page fetched, for an agent to read. The description is the whole instruction the model gets, in English. A prompt opens no view; a component a host should draw is declared with `.app()`, below.

Declaration

- .prompt(name, …): The prompt name: letters, digits, `_` and `-`, up to 64 characters. Unique across every page's prompts and apps.

- .prompt(…, description): The whole instruction the model receives. English, and never empty.

- .param(name, Type, { desc }): A required prompt argument. Give it a `desc`.

- .search(name, Type, { desc }): An optional prompt argument. A list is typed comma-separated.

A ticket board published as a prompt:

**apps/myapp/page/project/[projectId]/board.tsx**

```tsx
import { cnst, fetch, Ticket } from "@apps/myapp/client";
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
  });
```

What an agent gets back

`prompts/get` runs the route's guards and then the page body, under the caller's token, and attaches what the body fetched. It draws nothing. What it answers depends on how the run went:

When

prompts/get answers

- The page runs — The description, one resource per `fetch.*` query, and a `Tools for this screen: …` line.

- A required argument is missing — One message per argument, pointing at the `<model>List…` tool that finds the id.

- A redirect, 401 or 403, no token — A 401 challenge, so the client signs in first.

- A redirect, 401 or 403, with a token — `This screen is not available to the signed-in account.`

- The page answers not-found — `No screen exists for these arguments.`

- Any other error — `The page failed to load.`

**Data is masked.** Each resource is masked by its endpoint's return model and addressed by an `akan://` uri. One document travels once, however many queries read it.

**Only lists are cut.** They are trimmed to `promptBudget` characters, 60,000 by default. Change it with `option.setMcp({ promptBudget })` or `AKAN_MCP_PROMPT_BUDGET`.

**Tools are the screen's own.** The last line names the published tools of the modules the page fetched from, limited to what this caller may see.

**A prompt is always a page.** `endpoint()` has no `prompt()` kind, and `Msg` is not public.

### app

`.app(name, description, load)` publishes one component of a page as an MCP App: a read-only tool, with its own view that an MCP Apps host draws in the chat. On the web, the element `load` returns reaches `.render()` as the argument named `name`, so the page draws it with the rest. A page may declare several apps.

Declaration

- .app(name, …): The tool name: letters, digits, `_` and `-`, up to 64 characters, as a string literal. Unique across every page's prompts and apps, and never `lang`, a `.param()` or `.search()` name, or the page's `.prompt()`. An endpoint of the same name keeps it, with a boot warning.

- .app(…, description, …): The tool description the model reads. English, and never empty.

- .app(…, load): Gets the page's typed arguments and `lang` and returns the element, usually a `Zone` fed by unawaited `fetch.*` fields. It may only query. Gate with `.guard()`, never inside `load`.

- .param(name, Type, { desc }): A required tool argument. Give it a `desc`.

- .search(name, Type, { desc }): An optional tool argument. A list is comma-separated.

A ticket page that publishes the ticket's view as an app and keeps the close button in `.render()`:

**apps/myapp/page/ticket/[ticketId].tsx**

```tsx
import { fetch, Ticket } from "@apps/myapp/client";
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
  ));
```

**`load` may only query.** A mutation, a file upload, a room subscription or a message sent while `load` runs throws `base.error.mutationInApp` before anything is built or sent: on the server through every `await`, in a browser for `load`'s synchronous part. Put the buttons and forms that write in `.render()` around the element.

What a tool call answers

A call checks the arguments against the page's declarations, runs the route's guards, then runs the app's `load` alone: no layout body and no `.render()`. A refusal is a tool error (`isError`):

When

tools/call answers

- The load runs — The same briefing a prompt gives, of what the load fetched, then `Open the full screen: <page URL>`.

- A redirect, 401 or 403, no token — A 401 challenge, so the client signs in first.

- A redirect, 401 or 403, with a token — `This screen is not available to the signed-in account.`

- The page answers not-found — `No screen exists for these arguments.`

- Any other error — `The page failed to load.`

**Read-only by declaration.** The tool carries `readOnlyHint: true` and `openWorldHint: false`, since `load` may only query.

**The view gets more than the model.** A host with the `io.modelcontextprotocol/ui` extension also receives `structuredContent: { href, params, searchParams }`, where the view starts, and in `_meta` the raw values of the load's queries (`akanjs/snapshot`) and the caller's claims (`akanjs/account`). `_meta` is never shown to the model.

The view

**One file per app.** `akan build` writes a single-file `dist/apps/<app>/mcp-apps/<name>.html` beside `csr/`. `akan start` writes `.akan/artifact/mcp-apps/` when a host first reads a view, and again after a save. The tool points at it as `ui://<app>/apps/<name>`. With `web: { csr: false }`, the tool has no view.

**It draws the element alone.** The view runs `load` again, in the host's language when the app speaks it, and draws the element inside the `_overrides.tsx` over the page and the root layout's `McpAppRoot`, which renders `System.App` from `akanjs/ui`: the root layout's theme, fonts and providers, with no frame, router or websocket. An `_overrides.tsx` the web draws outside the root layout (on its folder, or on one above it with no layout of its own) wraps `McpAppRoot`, so the toasts and approvals it draws take it too. No layout body and no `.render()` runs in a view, so a layout's `<Agent.Guide>` does not reach the host; one inside the element does.

**First reads come from the snapshot.** They take no round trip. A later read, such as a refetch or another page of a list, is relayed by the host as `tools/call` under the host's credential, so its endpoint must be a published tool or an app-only one (`mcp: false`).

**Links open the web page.** A link or `router.push` to a screen of your app opens that screen's web page through the host, in the view's language and under the page's basePath. A view never navigates inside itself: a fragment of its own screen scrolls it, and `router.back()` and `router.refresh()` do nothing.

**Read-only deployments keep apps.** Under `option.setMcp({ readOnly: true })` or `AKAN_MCP_READONLY`, app tools and their views stay. The view refuses a write before it reaches the host with `base.error.readOnlyDeployment`, toasted in the person's language.

### resolveRouteModule / isRouteDefinition

Every route loader reads route files through these two functions. App code never calls them; you need them only when you write a tool that loads route files itself.

Function

- resolveRouteModule(mod, key, { kind, pattern }): Unfolds a chain's default export into the named-export shape, and refuses a module whose default is not a chain.

- isRouteDefinition(value): True when the value is a `page()`, `layout()` or `rootLayout()` chain.

A script that loads one route file the way the server does:

**apps/myapp/script/inspectRoute.ts**

```ts
import { isRouteDefinition, resolveRouteModule } from "akanjs/client";

const key = "project/[projectId]/_index.tsx";
const mod = await import(`../page/${key}`);
const { module, definition } = resolveRouteModule(mod, key, {
  kind: "page",
  pattern: "/:lang/project/:projectId",
});
isRouteDefinition(mod.default); // true: this file exports a chain
module.default; // the render every loader reads
```

**It returns both shapes.** `module` is what loaders read; `definition` is set only for a chain module.

**It checks the file.** A named export beside the chain is always rejected. `kind` also rejects a chain in the wrong kind of file, and `pattern` rejects a `.param()` that does not match the path.

### Font / createFont

`Font` is the type of one entry in `rootLayout().fonts([...])`. The build subsets each font, serves it from `/_akan/fonts`, and preloads its regular weight.

- name (string): Family name. It also names the `--font-<name>` variable and the `font-<name>` class.

  - required

- paths ({ src, weight, style?, preload? }[]): One file per weight and style. `src` starts with `/` and is read from `public/`. Only the regular face is preloaded: 400, or the weight a browser draws regular text with when there is no 400. The rest load when text first uses them. `preload: true` also preloads a weight the first screen shows; `preload: false` never preloads one.

- default (boolean): Applies this font to the whole app. One font per root layout at most.

- subsets (string[], default ["latin"]): Character sets to keep, such as `latin` or `ks-x-1001` for Korean.

- split ("auto"): Cuts each file by letters: Latin and common Hangul, preloaded, and rarer ones, fetched when a page shows one.

- subset (false): Skips subsetting. The file is only converted to woff2.

- optimize (boolean, default true): `false` serves the file from `src` as is, with no build step and no preload.

- preload (boolean, default true): Adds a preload link for the regular face and for each path set to `preload: true`. `false` preloads none of this font's files.

- display ("auto" | "block" | "swap" | "fallback" | "optional", default "swap"): The CSS `font-display` value.

- variable (string, default --font-<name>): The CSS variable that holds the font family.

- className (string, default font-<name>): The class a `default` font puts on the app.

A Korean font in two weights, applied to the whole app:

**apps/myapp/page/_layout.tsx**

```tsx
import "./styles.css";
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
  .render(({ children }) => children);
```

**Paths are public URLs.** `/fonts/NotoSansKR-Regular.woff2` is read from `apps/myapp/public/fonts/`. A relative path such as `./font.woff2` is not found.

**A variable font is one path.** Write its range, as in `weight: "400 700"`, and the build cuts the font's weight axis to it, so weights you do not use are not downloaded.

**Split a font with many letters.** With `split: "auto"` and `subsets: ["latin", "ks-x-1001"]`, a page first fetches Latin and the 1,200 most common Hangul letters, then a file of rarer ones only when it shows one. The files keep their names when your text changes. Letters in `subsetText`, or in the files of `subsetFiles`, join the first file.

**createFont is a shim.** `createFont` and the named factories `Noto_Sans_KR`, `Inter`, `Roboto` and `Nanum_Gothic_Coding` return `null`. They keep old font-factory imports loading; they declare nothing.

**Write the font list out.** The build reads `.fonts([...])` from the source without running it, through a `const` or a spread of one in the same file. A list from `.map()` or another file stops `akan verify` and `akan build`.

### usePage / msg / Err

Translation, toast messages and the error class. Import them from your app's `@apps/<app>/client`, where the keys are typed by your dictionary.

Call

- usePage(): Returns `{ l, lang, path }`. Works in server components too.

- l(key, params?): Translates a dictionary key such as `project.name`.

- l.trans({ en, ko }): Picks the text for the current locale, falling back to the default locale.

- l.rich(key): Renders a translation that contains HTML tags.

- l._(key): Same as `l`, without type-checking the key.

- msg.success(key, { key, duration, data }): A toast from a dictionary key. Without `duration` it stays long enough to read, 3 seconds at least; 0 keeps it until a toast with its `key` replaces it. `info`, `warning`, `error`, `loading` too.

- new Err(key, data?): The translated error class. Keys look like `<module>.error.<key>`; the status is 400.

- Err.BadRequest, Err.Unauthorized, Err.Forbidden, Err.NotFound, Err.Conflict: Subclasses with their own status: 400, 401, 403, 404 and 409.

- Err.is(error, ...keys): Narrows an unknown error to an `Err`, one carrying one of `keys` when any are named.

`usePage()` works in a server View, so translated text never needs a client component:

**apps/myapp/lib/project/Project.View.tsx**

```tsx
import { type cnst, usePage } from "@apps/myapp/client";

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
};
```

In a store, `msg` reports a failed check and confirms success:

**apps/myapp/lib/project/project.store.ts**

```ts
import { store } from "akanjs/store";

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
}
```

**Validation reports, never throws.** On the client, call `msg.error(key)` and return early.

**A store action does not catch.** A failed `fetch.*` rejects with the server's `Err`, and the framework shows it as a toast.

**One toast per key.** `option.key` replaces an earlier toast with the same key, and `data` fills the translation's parameters.

### fetch / sig

`fetch` calls the server's endpoints and slices; `sig` describes each model's signal so a store can be built from it. Import both from your app: `@apps/<app>/client` in UI, `../useClient` inside `lib/`.

Member

- fetch.<endpoint>(...args): Calls one generated or custom endpoint, such as `fetch.user(id)`.

- fetch.init<Model><Suffix>(...args): Loads a slice's list and insight in a route, for a Zone's `init` prop.

- fetch.view<Model>(id), fetch.edit<Model>(id): Loads one record as `{ project, projectView }` or `{ project, projectEdit }`.

- fetch.instance: The client itself, with `setTimeout(ms)` and `connect()`.

- sig.<model>: The model's slices and endpoints. `store(sig.project, …)` is built from it.

A store built from `sig.project` that archives a project and updates its list:

**apps/myapp/lib/project/project.store.ts**

```ts
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ProjectStore extends store(sig.project, () => ({
  // state
})) {
  async archiveProject(projectId: string) {
    const project = await fetch.archiveProject(projectId);
    const { projectList } = this.get();
    this.set({ projectList: projectList.set(project).save() });
  }
}
```

**Typed only in your app.** The `akanjs/client` exports forward to the runtime your app client registered, without its types.

**Load in the route.** A client component reads `st.use.*` and writes `st.do.*`; the route loads data and passes it down as `init` or `view`.

**Every call carries the token.** After `setAuth`, each call sends the JWT.

### getCookie / setCookie / getAccount / getAuthToken

Read cookies and the signed-in account from any component, server or browser. The auth token sits in a cookie named per app.

Function

- getCookie(key): Reads a cookie, on the server and in the browser. A name sent more than once reads as unset.

- setCookie(key, value, options?): Writes a cookie in the browser (`path=/`, `SameSite=Lax`, `Secure`; `options` overrides only the keys it names), escaping what a cookie cannot hold so `getCookie` reads the value back; a `%XX` you encoded stays as is. `maxAge` keeps it that many seconds; without it the browser drops it when it closes. Does nothing on the server.

- removeCookie(key): Deletes a cookie in the browser.

- getHeader(key): Reads a request header on the server. Empty in the browser.

- getAuthToken(): The app's JWT from the cookie jar.

- getStoredAuthToken(origin?): The JWT from client storage: localStorage on the web, the native runtime's secure storage (iOS Keychain, Android Keystore) in the app. One per server: the one called now, or `origin` (`null`, the home server).

- clearStoredAuthToken(origin?): Forgets the JWT kept for a server, to sign out of one the app switched away from.

- authTokenKey(): The session cookie name: `__Host-jwt:<appName>`, or `jwt:<appName>` on a local server.

- getAccount<T>(): Decodes the JWT into the account. Another app's or environment's token, or one it cannot read, reads as signed out.

`libs/shared` builds `getSelf()` on top of `getAccount()`. Trimmed, it reads:

**libs/shared/webkit/cookie.ts**

```ts
import type { Self } from "@libs/shared/common";
import { getAccount, router } from "akanjs/client";

export const getSelf = (option?: { unauthorize: string }) => {
  // undefined when signed out, or when the token belongs to another app
  const self = getAccount<{ self?: Self }>().self;
  if (!self && option) router.redirect(option.unauthorize);
  return self;
};
```

**Why the key is per app.** Cookies carry no port, so two apps on one host would share a single `jwt` cookie. Read it with `getAuthToken()`, never by name.

**getAccount reads what the server honors.** It decodes the app's cookie or an `Authorization: Bearer` header, the same two credentials the server accepts.

### setAuth / initAuth / resetAuth

These three keep `fetch`, the cookie and client storage holding the same token. Call `setAuth` after sign-in; the framework already calls `initAuth` at startup.

Function

- setAuth({ jwt }): Gives `fetch` the token and saves it to the cookie and client storage. With no token beside a session the server holds in HttpOnly cookies, `fetch` sends none and the socket reconnects on the cookie.

- initAuth({ jwt? }): Restores the token from the cookie at startup. Ignores another app's token, and reads a cookie sent twice as signed out.

- resetAuth({ sessionEnded? }): Clears the token from `fetch`, the cookie and client storage, for a session you drop entirely. The person's form drafts go with it, unless `sessionEnded` says nobody signed out.

- setServerOrigin(origin, { jwt?, sessionEnded?, href?, persist? }): Points a native CSR app at a server in `allowedServerOrigins` (`null`: its home), else rejects with `serverOriginRefused`. Open requests end; each server keeps its token. To sign in there, call it with that `origin`, then switch with the `jwt` and `href`, the page to open. `jwt: null` signs out; `sessionEnded` keeps form drafts. `persist` includes the next launch.

- serverKeyOf(key, origin?): A storage key of the server called now, or of `origin`: the home server's is `key` itself, any other `<key>@<origin>`. Keep your own per-server secrets, a refresh token say, under it.

Signing in from an account module of your own is one call to the server and one `setAuth`:

**apps/koyo/lib/member/member.store.ts**

```ts
import { setAuth } from "akanjs/client";
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class MemberStore extends store(sig.member, () => ({})) {
  async signinMember(email: string, password: string) {
    const { jwt } = await fetch.signinMember(email, password);
    setAuth({ jwt });
  }
}
```

**Sign-out swaps the token too.** The `libs/shared` stores call `setAuth` after sign-in, and after sign-out with the token `fetch.signoutUser()` returns.

**Every tab follows the account.** When `setAuth` or `resetAuth` changes who is signed in, the origin's other tabs take over the new credential, reconnect their socket and run `router.refresh()`, guards included; a token refresh moves none, even with a new role. Call `resetAuth` after the server ended its session. Clear your stores on the window's `akan:auth` event with `event.detail.fromTab`.

**A foreign token is dropped.** `initAuth` ignores a token minted for another app or environment, and clears it when it came from the cookie.

### Device

`Device` wraps what the native runtime exposes on a phone: platform, safe area, keyboard, haptics and scroll. The framework loads it once in the browser; read it with `Device.getDevice()`.

Member

- Device.getDevice(): Returns the loaded device. Throws before the framework has loaded it.

- info.platform: `"ios"`, `"android"` or `"web"`.

- lang: The locale the app opened with.

- topSafeArea, bottomSafeArea: Notch and home-bar insets in px. 0 on the web.

- isMobile: True on a touch device or a mobile browser. `isMobileDevice()` is the same check.

- vibrate(type?): Haptic feedback: `"light"`, `"medium"` (default), `"heavy"`, or a duration in ms.

- hideKeyboard(): Closes the native keyboard.

- listenKeyboardChanged(fn), unlistenKeyboardChanged(): Reports the keyboard height as it opens and closes.

- getScrollTop(), setScrollTop(y): Reads or sets the page's scroll position.

A button that vibrates lightly before it acts:

**apps/myapp/ui/HapticButton.tsx**

```tsx
"use client";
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
};
```

**Browser only.** On the server and before boot, `Device.getDevice()` throws. Call it from an event handler or an effect.

**The web is a safe no-op.** On the web, keyboard and haptics do nothing and the insets are 0, so no platform check is needed.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

