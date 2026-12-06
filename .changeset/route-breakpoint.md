---
"akanjs": minor
"@akanjs/devkit": patch
---

A route can be drawn by the screen's width: `page().breakpoint("md")` (and `layout().breakpoint("md")`) hands the render a boolean `md`, `true` where Tailwind's `md:` variant applies.

```tsx
export default page()
  .search("channel", ID)
  .breakpoint("md")
  .render(async ({ channel, md }) => {
    const picked = channel ?? (md ? (await fetch.firstChannel()).id : null);
    return <Inbox conversation={picked ? <Conversation id={picked} /> : null} />;
  });
```

A pane hidden with a variant (`max-md:hidden`) is still drawn: it sends its reads, opens its subscriptions and runs its effects on a screen that never shows it. In one production app the message tab drew the first conversation behind the list on a phone, so opening the tab sent 21 requests where the list needs 5, and marked that conversation read though the member had only seen the list. A route that declares the breakpoint draws that pane only where it shows.

- In a native app and in the browser the value is the screen's own media query. A server render reads the breakpoint the browser left in the `akan-breakpoint` cookie the last time a route that declares one was on screen; before that it takes a phone for a mobile user agent and a laptop for any other.
- The route is drawn again when the screen crosses a breakpoint it declared (a window resized, a device turned), when a server render guessed wrong, and when a page parked at another width comes back. A page asks for itself alone; a layout asks for the layouts too. A layout and its page that find out in the same turn send one refresh.
- The name is the render argument, so it cannot repeat a `.param()`, a `.search()` or an `.app()` of the same route. It is no argument of the page's MCP prompt or apps, and it leaves a kept layout's identity as it was.
- A route that only looks different by width keeps its variants. `.breakpoint()` is for a tree that reads, subscribes or writes at one width only.

`RouteArgInfo.kind` gains `"breakpoint"`: code that switches on the kind of a route's declared argument now meets a third one. `akanjs/client` gains `ScreenBreakpoint` (what answers the route) and `BreakpointWatch` (what asks for it again); an app's route needs neither, the stage draws the watch.

Also fixed for a workspace that installed akanjs from npm: the build lists the framework's own client components (`.loading(…, { atPress })`'s press fallback, the partial-commit outlet, this change's watch) under the id the server refers to them by. It listed them only under `node_modules/akanjs/…`, an id the server never asks for.
