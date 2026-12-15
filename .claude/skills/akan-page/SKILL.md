---
name: akan-page
description: "Add or change a route under page/: the one page()/layout() chain, typed params and search, guards, heads, loading and errors, overrides, and lib pages."
---

<!-- akan:generated -->

# Akan pages

A route file exports one chain and nothing else. Every setting is a stage of it.

```tsx
import { fetch, Task, usePage } from "@apps/<app>/client";
import { signedIn } from "@libs/shared/webkit";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("orgId", ID)
  .guard(() => signedIn())
  .render(({ orgId }) => {
    const { l } = usePage();
    const { taskInitInOrg } = fetch.initTaskInOrg(orgId);
    return <Task.Zone.Card init={taskInitInOrg} prefix={`/org/${orgId}`} />;
  });
```

## Steps

File names, stages, the `.render()` order and what a route file must never do are the `page` rule, loaded with any
`page/` file.

1. `.param()` / `.search()` values arrive typed: `ID` / `String` → string, `Int` / `Float` → number, `Boolean`,
   `Date` → Dayjs, an `enumOf` class → its union, `[T]` → array. A path value the type refuses answers not-found,
   and a search value that fails is dropped.
2. Gate in the `_layout.tsx`'s `.guard()` (below).
3. Re-skin an `akanjs/ui` component for a subtree with `_overrides.tsx`:
   `export default override({ Slot: AppComponent })`, no logic. Nested ones merge slot by slot, the closest winning;
   `componentRule` lists the slots.

## Guards

- `.guard(fn)` runs before any of the route renders, once per chain (a second throws when the module loads). `fn`
  may be `async` and gets the typed arguments and `lang` (a layout's without `children`), then `{ path }`. It refuses
  with `router.redirect(href)`, `router.notFound()` or `getSelf({ unauthorize })`. Call `signedIn()` inside an arrow:
  `.guard(signedIn)` would take the route's arguments as its option.
- `path` is where the visitor was going, in-app with its search (`undefined` while MCP lists the screen):
  `.guard((_, { path }) => signedIn({ path }))` sends a refused visitor to `/signin?redirect=<path>`. It is a
  redirect target, never an admission rule (CSR asks a guard again only when the route or an argument it declared
  moves), handed only to `router.push` / `router.redirect`: a raw `//host` in it would take `window.location` off
  the site.
- On the server every guard of the chain runs, root layout first, before any layout body and before the arguments
  are checked, so a not-found is a 404 even after an awaited query. A guard's query the server refuses with 403 or
  404 (an owner check) answers not-found, so the page never confirms the record exists.
- Keeping a person on a page (an unsaved form) is `useNavigationGuard(() => !isDirty)` from `akanjs/webkit`, not
  `.guard()`.

## API at a glance

- Data-driven title: `.head(async ({ id }) => <title>{((await fetch.book(id)) as Book | null)?.title}</title>)`,
  where `Book` is the `common/` interface for the query's `Any` return (`akan-service`).
- Async page: `.render(async ({ id }) => { const book = (await fetch.book(id)) as Book | null; if (!book) return router.notFound(); … })`;
  the same query in `.head()` and `.render()` is one request.
- A page whose render calls `fetch.*` is rendered for every request (`X-Akan-Cache-Reason: dynamic-request-api`):
  the call carries the visitor's session and address. `fetch.book(id, { forwardVisitor: false })`, for an endpoint
  that answers everyone alike, lets the server keep the page.
- Loading: `.loading(() => <Skeleton />)` on a page or layout is what that level shows until its `.render()` and the
  levels below it resolve; the levels above it stream first.
- A page left on screen while its next path loads (`/chat/a` to `/chat/b` under an awaiting layout):
  `.loading(fn, { atPress: true })` shows the fallback after 150 ms of waiting on the server (`{ atPress: { delayMs } }`).
  `page()` only; never on Back, Forward or a held page. It is the path being left's fallback: draw it from no argument.
- `router.notFound()` from `.guard()`, `.head()` or `.render()` answers 404 with the nearest layout's `.notFound()`
  above it (an unmatched URL: the deepest layout covering it), else the built-in 404.
- A layout's own 404 and error views: `.notFound(({ pathname }) => …)` and `.error(({ error }) => …)` on `layout()`
  or `rootLayout()`. What they return is drawn as that layout's own `.render()` children, inside its frame, so it
  holds only the content (no second `<main>` or header). A `<title>` and `<meta>` at the top of it replace the
  page's head: `.notFound(() => <><title>Not found</title>…</>)`, except below a `.loading()`, where the head is
  already out.
- `<Link href="/books/OL45804W">`: write the path without the locale; Link adds it, or leaves it off for the default
  locale under `i18n.localePrefix: "as-needed"`. It renders an `<a>` and takes its attributes; `activeClassName`
  marks the current one from the press, before its page arrives; an `active` prop from a layout's render is late.
  `replace` and `scrollToTop={false}` change its push; it has no `shallow`, so a shallow one is an `onClick` that
  calls `event.preventDefault()` and `router.push(href, { shallow: true })`.
- A page still loading, SSR or CSR: `pendingClassName` / `data-pending` on its `Link`, and `usePendingNavigation()`
  (`akanjs/client`) for its `{ path, searchParams }`, `null` once it is drawn or shows its `.loading()`, and for a page
  already held.
- From a handler: `router.push(href)` / `router.replace(href)`; in a server stage, `router.redirect(href)`.
- A page state a push opens in the query (a record in `?id=`): close it with `router.backOrReplace(href)`, never
  `router.back()` or a `renderMode` branch. A CSR or native stack rewrites a push that keeps the pathname rather than
  stacking it, and the address may be opened directly.
- A client filter kept in the URL without reloading the page: the URL is the state, in a `"use client"` component.

  ```tsx
  const { searchParams } = usePageLocation(); // akanjs/webkit
  const genre = typeof searchParams.genre === "string" ? searchParams.genre : "all";
  const setGenre = (next: string) => router.replace(`/books?genre=${next}`, { shallow: true, scrollToTop: false });
  ```

  `searchParams` follows the replace and the back and forward buttons, and the server render reads the request's
  query from it, so the first HTML already shows the filter the URL names. A text box is the same: `value` from
  `searchParams` and a replace on every `onChange`, which writes `searchParams` before it returns, so no keystroke
  lags. Never keep the filter in `useState`, with or without a `popstate` listener: a shallow back draws no page, so
  the copy stays on the old value while the URL moves. Shallow holds only while the path stays the same; a server
  `.search()` sees the value at the next full navigation.
- On a web page's first render `st.use.searchParams()` is still the server's empty snapshot, synced right after
  hydration, so an effect that needs the query on its first run takes the page's `.search()` value as a prop. From a
  press until the next page draws it holds that page's query; beside its page's props, read `usePageLocation()`.
- A `Link` renders its page ahead of the click, guards included: on hover, on keyboard focus, or as it shows with
  `prefetch="viewport"` (production only). A page whose render should happen once per visit (a view counted through
  `duringRender`, an expensive report) sets `.config({ prefetch: false })`; on a `_layout.tsx` it covers every page
  below, and a page there opts back in with `prefetch: true`.

`pageRule` holds what neither this skill nor the `page` rule says: client-navigation and navigation guards, head
merging, the script policy, CSR root layouts, lib pages, `devOnly`, the legacy shape. `ssrRule`: what may render on
the server; `akan-mcp`: `.prompt()` and `.app()`.

## References

The full guidelines, split where each part fits one read; `akan guideline show <name>` prints the same text.

- `.agents/skills/akan-page/references/pageRule.md` — Guards On A Client Navigation · Navigation Guards · Width · MCP Apps · Heads · …
- `.agents/skills/akan-page/references/akanApi-imports.md` — Imports (`akanjs/*`, `@apps/<app>/client`, `../cnst`, `../dict`, `../srv`, layer barrels)
- `.agents/skills/akan-page/references/akanApi-routes.md` — Routes (`page/`): `page`, `layout`, `rootLayout`, `RouteBaseArgs`, `router`, `RouteOptions`, `Link`, `CommonLinkProps`, `usePageLocation`, Route stages
- `.agents/skills/akan-page/references/akanApi-app-config.md` — App config (`akan.config.ts`): `AppConfig`, `AppConfigInput`, `AkanWebOption`, `AkanI18nConfig`
