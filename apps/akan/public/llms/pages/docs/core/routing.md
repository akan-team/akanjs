# File Based Routing

- Source: /docs/core/routing
- Mirror: /llms/pages/docs/core/routing.md
- Section: docs
- Category: Core Concepts
- Priority: P0

## Headings

- File Based Routing (#file-based-routing)
- File Convention (#file-convention)
- Page File Shape (#page-module)
- Chain Stages (#chain-stages)
- Layout File Shape (#layout-module)
- Root Layout Stages (#root-layout-exports)
- Route Guards (#route-guard)
- Google Analytics (#google-analytics)
- Search Engines (#search-engines)
- Base Paths (#base-paths)
- Library Pages (#library-pages)
- Dev Only Routes (#dev-only-routes)

## Content

### File Based Routing

Akan uses file-based routing. You create files under page/, and the folder structure becomes the page URL. Every route also sits under a locale segment that Akan injects for you, so the same file serves every language you ship.

From folder to URL

(user) adds no segment

Akan injects the locale

File-based

Folders and files decide the URL shape.

Locale-aware

Akan injects the locale segment automatically and hands it to every route as lang.

Explicit files

Use page and layout files instead of hidden magic.

### File Convention

A route file is a page, a layout, or an overrides manifest. Everything under page/ must be a .tsx route module — no helper file, no logic file, no filename starting with an uppercase letter.

**page/**

```bash
page/
├── _layout.tsx
├── _index.tsx
├── (public)/
│   ├── signin.tsx
│   └── signup.tsx
└── (user)/
    └── project/
        └── [projectId]/
            ├── _layout.tsx
            ├── _overrides.tsx
            └── _index.tsx
```

File

- folder/_index.tsx: The page for the folder it sits in: project/_index.tsx serves /:lang/project.

- folder/_layout.tsx: Wraps every page below its folder. The root one is a rootLayout() chain.

- folder/_overrides.tsx: A logic-free manifest of UI overrides for the subtree: one export default override({ … }).

- path.tsx: A segment as one file: project.tsx serves /:lang/project, 소개.tsx serves /:lang/소개. Never an uppercase first letter.

- [param].tsx: A dynamic segment as one file: [projectId].tsx serves /:lang/:projectId.

- (group)/: Organizes files without adding a URL segment, such as (user) or (public).

- [lang]/: Never written: Akan injects the locale.

_index.tsx, _layout.tsx and _overrides.tsx are the only reserved names an underscore may introduce.

### Page File Shape

A page file exports a single page() chain and nothing else. Each route setting is one stage of the chain: .param() and .search() declare the values the page reads, .config() tunes the route, .head() and .loading() set the head tags and the loading fallback, and .render() returns the component. The render callback receives the declared values flat, already typed.

**page/(user)/project/[projectId]/_index.tsx**

```ts
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("projectId", ID, { desc: "The project to open." })
  .search("tab", String, { desc: "Which tab opens first." })
  .config({ transition: "stack" })
  .head(({ projectId }) => (
    <>
      <title>{`Project ${projectId}`}</title>
      <meta name="description" content="Project workspace" />
    </>
  ))
  .loading(() => <div>Loading...</div>)
  .render(({ projectId, tab }) => {
    return (
      <div>
        Project {projectId} ({tab ?? "overview"})
      </div>
    );
  });
```

**Static head example**

```ts
import { page } from "akanjs/client";

export default page()
  .head(
    <>
      <title>Projects</title>
      <meta name="description" content="Browse your projects" />
      <meta property="og:title" content="Projects" />
      <meta property="og:image" content="/og/projects.png" />
      <meta name="twitter:card" content="summary_large_image" />
      <link rel="canonical" href="https://example.com/projects" />
    </>,
  )
  .render(() => <div>Projects</div>);
```

Heads merge from the root down: a deeper .head() replaces the <title>, a meta with the same name or property, and a canonical, manifest or icon link, and keeps everything else. A canonical link and og:url each name one URL, so a page carries them only from its own .head(), never from a layout's. A level that writes og:image or twitter:image drops the og:image:* or twitter:image:* tags it inherits, and a viewport themeColor gives way to a theme-color meta a .head() writes. Only .head() merges: a <title> or <meta> written inside a component renders as it is, beside the merged ones, so a second <title> can reach the document. Give <title> one string child, a template literal when it includes a value, and skip the hreflang alternates since Akan adds one per locale. A page() chain must be the module's only export, and the names in .param(), .prompt() and .app() are string literals.

With no .head(), a page's title is AKAN_PUBLIC_APP_NAME and a link preview shows no description or picture; the root layout's .head() gives them to every page. A path in og:image, og:url or twitter:image goes out as a full address. A page that exists in some locales only names them itself, with hreflang links in its own .head().

A CSR app takes only the <title> of a .head(). It writes it once the page is drawn, and keeps the last page's until a .head() that waits for data answers. A title the app writes to document.title itself stands over it.

Give every page a <title> and one <h1>. After a move inside the app a screen reader says the title, and where the pressed link is gone the keyboard goes on from the <h1>, or from <main>. Going back returns the focus to that link. A field the page focuses itself, and an open dialog, keep it.

### Chain Stages

There are eighteen stages, and the three chains share most of them. page() adds .prompt() and .app(); layout() adds .notFound() and .error(); rootLayout() is a layout that also carries the app-wide stages. The three columns mark which builder each stage is legal on.

Stage

- Every chain

  - .param: Declares one [x] path segment, typed; a value the type refuses answers not-found. — (name, Type)

  - .search: An optional query key; [String] reads a list, and a value the type refuses is dropped. — (key, Type)

  - .guard: A check that runs before anything renders and refuses with router.redirect() or router.notFound(). — (fn)

  - .config: Client frame behaviour such as transition and devOnly; child pages inherit a layout's. — ({ … })

  - .head: The route's <head> as JSX (title, meta, link), or a function of the args that returns it. — (jsx | fn)

  - .loading: Fallback UI while the route loads; .search() values read undefined in it. On a page, { atPress: true } also shows it while a press to another path of the same page awaits the server. — (fn, option?)

- page() only

  - .prompt: Publishes the screen as an MCP prompt: .param() args are required, .search() optional. — (name, desc)

  - .app: Publishes one component as an MCP App, a read-only tool; .render() gets its element under that name. — (name, desc, load)

- layout() and rootLayout()

  - .notFound: 404 UI rendered inside the layout when a child route is missing; takes raw route props. A <title> or <meta> at its top replaces the head. — (fn)

  - .error: SSR error UI under the nearest layout when a child throws; raw props, error and digest. — (fn)

- rootLayout() only

  - .fonts: Registers app-wide fonts; optimize subsets a font and serves it from /_akan/fonts. — ([…])

  - .manifest: The web app manifest (name, startUrl, icons…), served at /manifest.webmanifest so the app installs. — ({ … })

  - .theme: The document's default theme (dark, light, system); an empty string is honoured. — (name)

  - .reconnect: The connection-lost overlay only, not reconnection; off unless you set it. — (on)

  - .wsConnect: true connects the WebSocket on load, false waits for fetch.instance.connect(); unset, it opens at the first subscribe or message. — (on)

  - .layoutStyle: The outer page container style, web or mobile. Use mobile for app-like shells. — (style)

  - .viewport: The viewport meta: fitCover for edge-to-edge, the keyboard's interactiveWidget, and themeColor, which --akan-theme-color on the root outranks. — ({ … })

- Ends the chain

  - .render: The component, ending the chain; gets lang, the declared args, and children on a layout. — (fn)

required

{num} stages

Available on this chain

Not on this chain

On rootLayout(), the app-wide stages must come before .param() and .search(). Those two stages return a layout type rather than the chain's own type, so .theme() and its siblings are gone from what follows them — rootLayout().theme("dark").param("orgId", ID) compiles and the reverse order does not.

lang is never declared. Every route sits under the locale, and the value reaches every stage as lang. A page must declare every [x] segment of its path; a layout may leave some undeclared.

Only `page()` publishes to MCP clients. `.prompt()` briefs a model on what the screen loads, and `.app()` publishes one component as an MCP App: a read-only tool whose own view a host draws in the chat. Both are covered in the client reference, under prompt and app.

### Layout File Shape

A layout file wraps child pages. Use it for shared headers, tabs, sidebars, guards, or page-level shells. Its .head() tags reach every page below it unless a deeper head repeats them, and its .notFound() and .error() are the fallback for everything below it.

Layouts wrap the page

The root layout wraps every layout below it, each layout wraps the pages under its folder, and the page renders innermost.

**page/(user)/project/[projectId]/_layout.tsx**

```ts
import { ID } from "akanjs/base";
import { layout } from "akanjs/client";

export default layout()
  .param("projectId", ID)
  .loading(() => <div>Loading project...</div>)
  .notFound(({ pathname }) => <div>Project route not found: {pathname}</div>)
  .error(() => <div>Project failed to render.</div>)
  .render(({ children, projectId }) => {
    return (
      <section>
        <nav>Project {projectId}</nav>
        {children}
      </section>
    );
  });
```

The .notFound() and .error() stages exist on layout(), not on page(). If a layout declares neither, Akan walks up to the nearest parent layout fallback, then falls back to the framework system page.

### Root Layout Stages

The root _layout.tsx of an app, or of a basePath, is a rootLayout() chain. It is still a layout, but it also carries the app-wide stages for fonts, manifest, theme, viewport, realtime connection, and mobile-style rendering. The stylesheet import stays the first line of the file.

**page/_layout.tsx**

```ts
import "./styles.css";
import { rootLayout } from "akanjs/client";

export default rootLayout()
  .fonts([
    {
      name: "pretendard",
      default: true,
      paths: [{ src: "/fonts/pretendard.woff2", weight: 400 }],
    },
  ])
  .manifest({
    name: "Akan App",
    shortName: "Akan",
    startUrl: "/",
    display: "standalone",
    themeColor: "#111827",
  })
  .theme("dark")
  .reconnect(true)
  .wsConnect(true)
  .layoutStyle("web")
  .head(
    <>
      <title>Akan App</title>
      <link rel="icon" href="/favicon.ico" />
    </>,
  )
  .render(({ children }) => children);
```

Each of these is one row of the Chain Stages table above, and only .fonts(), .manifest(), .theme(), .reconnect(), .wsConnect(), .layoutStyle() and .viewport() are exclusive to this file. Everything else here — .config(), .head(), .guard(), .loading(), .notFound(), .error(), .render() — is the ordinary layout surface.

### Route Guards

.guard(fn) decides whether a route may open, before anything renders. Every chain takes it, at most once per route: a second .guard() throws when the module loads. fn receives the route's typed .param() and .search() values and lang, never a layout's children.

fn also gets a second { path }: the in-app path the visitor asked for with its search, undefined while MCP lists the screen. It may be async and refuses by calling router.redirect(href), router.notFound() or getSelf({ unauthorize: "/signin" }); signedIn({ path }) makes that last call with ?redirect=<path> on the sign-in URL. Both come from @libs/shared/webkit.

**page/(user)/_layout.tsx**

```ts
import { signedIn } from "@libs/shared/webkit";
import { layout } from "akanjs/client";

export default layout()
  .guard((_, { path }) => signedIn({ path }))
  .render(({ children }) => <div className="flex flex-col">{children}</div>);
```

**page/(user)/ticket/[ticketId].tsx**

```ts
import { fetch } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page, router } from "akanjs/client";

export default page()
  .param("ticketId", ID)
  .guard(async ({ ticketId }) => {
    const ticket = await fetch.ticket(ticketId);
    if (ticket.status === "archived") router.redirect("/tickets");
  })
  .render(({ ticketId }) => <div>Ticket {ticketId}</div>);
```

Where

- SSR: Guards run in order, root layout first and page last, before any layout body and before the route's arguments are checked. A redirect is a real 307 and a not-found a 404, even after an awaited query. A refusal's not-found keeps only the layouts above the refusing guard, and an unmatched path asks the guards of its not-found's layouts first.

- CSR: A page's layers wait for its guards. Their verdict is kept by what the guards read, so a query only the page reads keeps it, and lasts while a layer of that location is on screen. Only the page in front asks, never a parked one nor the one under it during a swipe back, which draws if its guards last let the same account in, a reload between included; back in front, a cached page included, it asks again in the background while what it drew stays, and a refusal moves the router and blanks it. A guard that moves the router ends the chain and the page draws nothing; a refused or failed check runs again when its layer is retried. A root layout is drawn once for every page and is not gated itself, but its guard still runs in each page's chain. A path no page matches draws the deepest .notFound() of the layouts it sits under, or a default page, once those layouts' guards let it in, and router.notFound() moves to /404, drawn the same way.

- MCP: A page prompt or app tool runs the route's guards before anything else, and prompts/list and the page tools in tools/list show only the screens whose guards admit the caller.

A route guard is not authorization for data. It decides who may open a screen and redirects early; every query the screen makes is still judged by that endpoint's signal guards, so keep both. path only builds a redirect target, never a reason to let someone in: CSR asks a guard again only when the route or an argument it declared moves. Hand it only to router.push or router.redirect, since it can be a raw //host that window.location would follow off the site. A query in a guard that the server refuses with 403 or 404 answers not-found, so the screen never confirms that the record exists.

Call `signedIn()`, never pass it: `.guard(signedIn)` would take the route's arguments as its option. In a `_layout.tsx`, prefer `.guard((_, { path }) => signedIn({ path }))` to `getSelf({ unauthorize })` in the layout body: the guard runs before anything renders, so the redirect is a real 307 on the server. The client reference covers the rest.

### Google Analytics

Akan has no analytics stage. Which tags load, in which environment and behind which consent banner are the app's decisions, so a tag is an ordinary client component that the root layout renders. The one below loads gtag.js once for the whole app.

**ui/Analytics.tsx**

```ts
"use client";
import { useEffect } from "react";

declare global {
  interface Window {
    dataLayer: unknown[];
    gtag: (...args: unknown[]) => void;
  }
}

interface AnalyticsProps {
  measurementId: string;
}
export const Analytics = ({ measurementId }: AnalyticsProps) => {
  useEffect(() => {
    window.dataLayer = window.dataLayer ?? [];
    window.gtag = function gtag() {
      // eslint-disable-next-line eslint/prefer-rest-params -- gtag.js reads only an Arguments object off dataLayer, never an array
      window.dataLayer.push(arguments);
    };
    window.gtag("js", new Date());
    window.gtag("config", measurementId);
  }, [measurementId]);
  return <script async src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} />;
};
```

**page/_layout.tsx**

```ts
import "./styles.css";
import { Analytics } from "@apps/myapp/ui";
import { rootLayout } from "akanjs/client";

export default rootLayout()
  .theme("dark")
  .head(<title>My App</title>)
  .render(({ children }) => (
    <>
      <Analytics measurementId="G-XXXXXXXXXX" />
      {children}
    </>
  ));
```

### Search Engines

Every page renders on the server, and a crawler — a search engine, an AI crawler or a link preview — gets it whole, with every section already in place. The two files crawlers look for are served as well.

Path

- /robots.txt: Opens public pages to every crawler, AI ones included, closes the API and admin pages, and names the sitemap.

- /sitemap.xml: Lists every static page a signed-out visitor can open, once per locale, except noindex and closed ones.

**/robots.txt**

```yaml
User-agent: *
Allow: /
Allow: /_akan/client/
# … styles, fonts and images the same way
Disallow: /api/
Disallow: /_akan/
Disallow: /en/admin$
Disallow: /en/admin/
# … /manager and /private, and every locale, the same way

Sitemap: https://example.com/sitemap.xml
```

To change either file, put your own `robots.txt` or `sitemap.xml` in `public/`, and it is served instead. A sitemap that has to list `[param]` pages can come from an endpoint, as in Serving a fixed path.

### Base Paths

When an app defines base paths in akan.config.ts, page files must live under one of those base path folders. This keeps multi-service or multi-domain apps explicit.

**apps/myapp/akan.config.ts**

```ts
const config = {
  routes: [
    { domains: { main: ["manager.myapp.com"] }, basePath: "manager" },
    { domains: { main: ["admin.myapp.com"] }, basePath: "admin" },
  ],
};
```

**page/**

```bash
page/
├── manager/
│   └── _index.tsx
└── admin/
    └── _index.tsx
```

If base paths are configured, putting a page directly under page/ is invalid. Move it under page/<basePath>/ so Akan can tell which route group owns it.

### Library Pages

A library can ship routes from its own page folder. An app opts in with syncPageLibs, and a library route keeps its own path.

**apps/myapp/akan.config.ts**

```ts
const config = {
  // true: every lib dependency that has a page folder
  // ["shared"]: only the libs listed
  // false (default): nothing is synced
  syncPageLibs: ["shared"],
};
```

**library route mapping**

```bash
# Source in a library
libs/shared/page/oauth/consent/_index.tsx

# Browser request
/oauth/consent
```

Apps with base paths get the library routes under every base path.

### Dev Only Routes

.config({ devOnly: true }) keeps a route out of akan build. It still serves under akan start and is still typechecked, but nothing about it reaches production: no bundle, no route manifest entry, no URL.

**page/(dev)/playground/_index.tsx**

```ts
import { page } from "akanjs/client";

export default page()
  .config({ devOnly: true })
  .render(() => <div>Component playground</div>);
```

On a _layout file, devOnly removes every route under that directory too, so a whole dev-only section can be marked once. Write it as a literal true or false, in place or in a const of the same file. After settings from another file, end with it: { ...shared, devOnly: false }. The build stops on one it cannot read.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Treat convention and generated-file rules as stronger than local style guesses.

