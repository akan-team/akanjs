# Format & Lint

- Source: /conventions/workspace/lint
- Mirror: /llms/pages/conventions/workspace/lint.md
- Section: conventions
- Category: Workspace
- Priority: P1

## Headings

- Lint Is Not About Style (#silent-failures)
- Six You Will Meet First (#fix-errors)
- Every Rule That Breaks The Build (#every-rule)
- What akan verify Refuses (#verify-gates)
- Suppressing A Rule (#suppression)
- Commands And Configuration (#commands)

## Content

Format & Lint

Why:

Fix:

Rule

Scope:

Level:

module files, `page/**`, barrels

`apps/**` `libs/**`, except tests, `*.constant.ts`, `common/**`, `env/**`, a root `native/`, `script/migration/**`

A thrown `Error`. Throw `new Err("<module>.error.<key>")` and register the key.

the same files as `no-throw-raw-error` — a warning

An `Error` built to reject, return or store loses the key and status the same way.

`logger.log()`, a level `Logger` does not have. Write `.info()`.

`ui/` `webkit/` `common/` `page/`, `*.constant.ts` `*.store.ts`, module components

A `//!` or `/*!` comment survives minification and ships. Use `// FIXME:` instead.

`apps/**` `libs/**`, except tests

An `app://` page on iOS, macOS and Linux keeps no cookies, so `document.cookie` reads empty in the app. Use `getCookie` / `setCookie` / `removeCookie` from `akanjs/client`.

`localStorage` / `sessionStorage` bypass the store akanjs picks per platform and throw during SSR. Use `storage` from `akanjs/client`, or `secretStorage` for credentials.

`apps/**` `libs/**` outside `webkit/`, except tests — a warning

`navigator.share`, `navigator.serviceWorker`, `Notification.*`, `navigator.geolocation` and `navigator.vibrate` are missing in some app WebViews. Keep them in a `webkit/` hook that branches on `isNativeApp()`.

`st.do.<action>()` is typed `void`. Write the value into state with `this.set({ ... })`.

every `.tsx` in `apps/` `libs/`

An arrow that only forwards to a form setter. Pass `st.do.setXOnY` by reference.

An `st` hook that a render can skip. Read each into its own `const` at the top of the component, then combine.

`"use client"` files and `*.store.ts`

`fetch.init<Model><Suffix>` or `fetch.get<Model>Init<Suffix>` on the client. Load it in the route.

`apps/` `libs/`, tests aside

A list limit above 500, such as `fetch.xListInY(0, 10000)`; the server silently stops at 500. Page or aggregate.

A `cnst` model as a prop type of an always-client file. Take an id instead.

An endpoint that reuses a generated CRUD name, such as `create<Model>` or `view<Model>`.

`*.signal.ts` — a warning

An endpoint or slice `init()` with no `guards` or `guards: []`, which refuses every caller, and a slice with no `guards` or no `root`, which leaves its root list unmounted. Write `guards: [Public]` when anonymous access is the intent.

`{{name}}` in an `.error()` or `.translate()` entry is never filled in and shows as typed. Write `{name}`.

A `#private` method. Use a TypeScript `private method()`; `akan verify` renames it.

A `static` on `XObject` or `LightX`, which never reaches the full model. Declare it on `XInput`, `X` or `XInsight`.

A React hook or `st` imported into a server component. Move the interaction out.

`"use client"` on a file that is always a server component. Split the interaction out.

A function passed as a prop from a server component. Only `loader`, `render` and `of` take one.

An async `ui/` component breaks under a client parent. Await in the page instead.

An `@apps`/`@libs` path past `<name>/<entry>`, `../../` in a module file, or `../` in its `.tsx`.

A third-party package. Re-export it through a lib's `common/`, `webkit/` or `ui/` first.

A third-party package, as in a module file, but `node:*` and `bun:*` pass.

A value import of `Err` from `akanjs/common`, whose keys are unchecked. Import it from `dict` or a client entry.

`ui/` `webkit/` `page/` `common/`, `*.store.ts` `*.constant.ts`, every `.tsx`

A `*.document`/`*.dictionary`/`*.service`/`*.signal` file, `srvkit/` or a server entry, re-exports included.

Imports or re-exports a `*.store`, a module component, `ui/`, `webkit/`, a client entry or a client barrel.

Lint Is Not About Style

Most rules here catch code that compiles, runs and looks right, yet quietly does nothing. Only the linter notices.

Say you write `bg-blue-500` on a badge. The page renders and the class is in the DOM, but the badge has no colour, and neither the build nor the browser complains.

- A Class With No CSS — `className="bg-blue-500"` — The raw palette is stripped from the stylesheet, so the badge renders with no colour.

- A Field No Agent Can Reach — `onChange={(v) => st.do.setTitleOnTicket(v)}` — An arrow around the setter hides it, so the field publishes no agent tool.

- A Return Value Nobody Gets — `return ticket;` — Store actions are dispatched as `void`, so the caller never sees the value.

- A Note Every Visitor Downloads — `//! remove before launch` — A bang comment survives minification and ships in the browser bundle.

Words used on this page

Term

- bun fmt: The formatter built into Bun: layout, import order and Tailwind class order. `akan lint` runs it with the `[fmt]` table in `bunfig.toml`.

- bun lint: The linter built into Bun. `akan lint` runs it with the rules `oxlint.config.ts` names.

- `akan/*` rule: A lint rule written for Akan, shipped in `@akanjs/devkit/lint`. There are 35.

- diagnostic: One finding the linter prints: the file, the line, the rule name and a message.

- fix: What `akan lint` writes for you: formatting, import order and class order. Any other finding is yours to fix.

- colour vocabulary: The closed set of semantic colour tokens. The raw Tailwind palette is not in it.

- scope: The paths a rule looks at. A file outside a rule's scope never trips it.

**`akan lint` rewrites files.** `--fix` is on by default, so run it only on the app or lib you touched (`akan lint myapp`). A repo-wide run in a dirty tree edits work nobody asked it to; use `akan lint myapp --fix false` when you only want a report.

Six You Will Meet First

Each diagnostic prints the name of the rule that fired. Find that name below; the fix is mechanical once you know it.

- raw-palette — no-raw-palette-class — A Colour Outside The Vocabulary — The raw Tailwind palette is stripped from the compiled stylesheet, so `bg-blue-500` has no CSS behind it. The badge renders unstyled while the DOM still shows the class. — Use a semantic token such as `bg-primary`. The hex colour in `style` goes too (`no-inline-color`).

  - apps/myapp/ui/StatusBadge.tsx

- throw-raw-error — no-throw-raw-error — A Raw Error — A bare `Error` reaches the caller as `Internal Server Error`, with no message and no translation. — Throw an `Err` that names a key, and register that key in the module dictionary as an `[en, ko]` pair.

  - apps/myapp/lib/ticket/ticket.service.ts

  - Then register the key in the same module's dictionary: — apps/myapp/lib/ticket/ticket.dictionary.ts

- form-setter — no-unpublished-form-setter — A Setter Wrapped In An Arrow — Both lines run the same code, but the arrow is an anonymous closure. The control then emits no `data-akan-action` and publishes no agent tool for the field. — Pass the setter by reference. Normalize a value with the control's `transform` prop; do several writes in a `_postSet<Field>` store method.

  - apps/myapp/lib/ticket/Ticket.Template.tsx

- store-return — no-return-in-store-action — A Value Returned From A Store Action — Every store method is dispatched through `st.do.<action>()`, which is typed `void`. The returned value reaches no call site. — Write the value into state with `this.set({ ... })`. A bare `return;` guard stays legal.

  - apps/myapp/lib/ticket/ticket.store.ts

- init-fetch — no-init-fetch-in-client — A Hydration Call Made From The Client — `fetch.init<Model><Suffix>` builds the snapshot `Load.Units` seeds the store from. Called after hydration, it costs two extra round trips for a shell the browser already painted. — Start it in the route, where it resolves before the first byte, and hand the promise to the Zone as `init`. To reload from the client, call `st.do.init<Model><Suffix>()`.

  - Before, the Zone loads the list on mount: — apps/myapp/lib/ticket/Ticket.Zone.tsx

  - After, the route starts the load and hands the promise down: — apps/myapp/page/project/[projectId]/_index.tsx

  - The Zone only renders what it is handed: — apps/myapp/lib/ticket/Ticket.Zone.tsx

- private-methods — no-js-private-class-method — #private In One Of Four Suffixes — The framework merges `constant`, `document`, `service` and `store` classes by copying methods onto another class. A copied method that calls a `#` member throws. — Use a TypeScript `private` method without an underscore, since a service runs `_preCreate`-style names as hooks. `akan verify` renames each `#method` and its calls. Everywhere else, `srvkit/` included, `#private` stays the house style.

Every Rule That Breaks The Build

Thirty-five are `akan/*` rules written for Akan, each an error unless its row names a warning, which prints without failing the build. The rest come with `bun lint`. Each Akan rule looks only at its scope, so a plain package under `pkgs/` never trips the module rules.

Colour vocabulary

All seven look at every `.ts` and `.tsx` file in `apps/` and `libs/`, except tests.

- no-raw-palette-class: Raw palette classes such as `bg-blue-500` compile to no CSS. Use a token such as `bg-primary`.

- no-arbitrary-color: Colour values such as `bg-[#3b82f6]` ignore `data-theme`. A `var()` reference is fine.

- no-daisyui-color-slot: daisyUI colour slots such as `bg-base-100` render unstyled.

- no-daisyui-legacy-class: A daisyUI component class such as `card-body`. A warning, which `akan verify` drops once your CSS defines the class.

- no-inline-color: A colour literal in `style={{ ... }}` or a `<style>` body skips tokens and theme switching.

- no-attribute-color: The same literal in an SVG colour attribute (`fill`, `stroke`, `stopColor`, …) or an `el.style` write. A warning.

- no-interpolated-arbitrary-class: A runtime-built arbitrary value like `min-h-[${n}px]` has no CSS. Use `style` or literal classes.

daisyUI's dropped colour slots map onto tokens like this. `black` and `white` stay in the vocabulary.

daisyUI slot

Token to use

- base-100: `background`

- base-200: `muted`

- base-300: `border`

- base-content: `foreground`

- <colour>-content: `<colour>-foreground`

- error: `destructive`

Errors, logs and comments

**`//!` stays legal on the server.** Server files, `srvkit/` and CLI code never reach a browser.

Stores, forms and module files

**Two rules check hooks.** `react-hooks/rules-of-hooks` checks plain hooks like `useState` and `useEffect` on the same files, after an early `return` too. It cannot see the `st` hooks, whose names do not start with `use`, so `no-conditional-st-hook` checks those: `st.use.*`, `st.slice.<x>.use.*`, `st.sel`, `st.ref`, `st.tool(…).exec()` / `.card()`, `st.useState(…).init()` and `st.expose(…).value()`.

**Where an `st` hook is reported.** On the right of `||`, `&&`, `??`, `||=`, `&&=` or `??=`, in a ternary branch, an `if` body, a `switch` case, a loop, a `catch`, a default value, an optional call's arguments, or a callback passed to a call or JSX prop. An early `return` before an `st` hook, and a helper the component calls, are not checked.

**Generated CRUD names are taken.** `<model>`, `light<Model>`, `create<Model>`, `update<Model>`, `remove<Model>`, `view<Model>`, `edit<Model>` and `merge<Model>` already exist, so give a custom endpoint another name.

Server components

Pages, `Unit` and `View` are always server components. These rules keep client code out of them.

Imports

**`import type` is always allowed.** It is erased before bundling. A mixed value-and-type import is not exempt.

**`common/` and `*.constant.ts` obey both directions,** so shared code reaches neither side.

**Barrels count too.** A client file may not import `db`, `srv`, `sig`, `dict`, `option` or `useServer`; a server file may not import `st`, `store` or `useClient`.

**Akan's own packages pass.** Relative paths, `akanjs`, `@akanjs/*`, `@apps/*`, `@libs/*`, `@pkgs/*`, `react*`, `@playwright/*` and `bun:test` are not third-party imports; in a module test, neither are `bun:*` and `node:*`.

**Cross-module constants are the exception.** A `.ts` module file may import `../map/map.constant`.

Built-in rules

These apply to every file. The two that are off are off on purpose.

- sortTailwindcss — `bun fmt`, applied as a fix — Sorts Tailwind classes, `cn()` string arguments too. Never hand-order or undo its output.

- eslint/no-console — `error` — `console.log` and `console.debug`. Only `assert`, `error`, `info` and `warn` are allowed.

- eslint/no-unused-vars — `error` — An unused import or variable. Delete it yourself; a name starting with `_` is spared.

- typescript/no-misused-promises — `error`, in `akan verify` only — A promise used as a condition or spread. It reads types, so `akan lint` and the commit hook skip it.

- react/no-array-index-key — `off` — Off on purpose: `key={idx}` for an embedded scalar with no id of its own is intended.

- react-hooks/exhaustive-deps — `off` — Off on purpose: the short dependency arrays in this workspace are deliberate.

What akan verify Refuses

Beside the lint rules, a scan reads the code of each app and library for how long a file is and where its writes start. These fail `akan verify`, most of them `akan lint` too, and no comment turns them off. Each message names the `akan workflow plan` that makes the split, where there is one.

Code

What it refuses

Write instead

- `akan.write.placement` — `onClick={() => fetch.approveTask(id)}`, or a writing `st.do.*` in `ui/` or `webkit/`. — `st.do.approveTask(id)` in a module component. `ui/` takes the write as an `onX` prop.

- `akan.store.multi-write` — `await fetch.saveTask(…); await fetch.notifyTeam(…)` in one action, or a write for each item. — One endpoint. Its service method does both in `this.transaction(fn)`, or takes the list.

- `akan.store.root-write-chain` — An action whose second write is another store's, called through `RootStore`. — The same: one endpoint that does the whole of it.

- `akan.component.write-chain` — `await st.do.saveTask(); await st.do.notifyTeam();` in one handler. — One action, which calls one endpoint.

- `akan.component.store-access` — A component or hook that reaches `st` more than 16 times, form setters aside. — A component for each part of the screen, reading only its own keys.

- `akan.service.call-in-loop` — `for (const id of ids) await this.loadTask(id)` in a method an endpoint or slice reaches. — `await this.loadTaskMany(ids)`, one filter query, or `createTaskMany(…)`.

- `akan.size.file` — Over 400 lines: a component file, a store, a file of `ui/` or `webkit/`. Over 2,000: a service or document. — A file or a module of its own for each part.

- `akan.size.component` — A component or hook over 250 lines. — Smaller components; what only draws goes to the server side.

- `akan.size.function · akan.size.class` — In a package of `pkgs/`: a function over 150 lines, a class over 60 members, a file over 800 lines. — Parts named after what each does.

- `akan.baseline.growth` — A new or raised entry in `akan.baseline.json`, the list of what was over a limit when the limit came. — Fix what the entry would excuse. The file only shrinks.

- `akan.server.start` — A server that would not start: two indexes of one name, a cycle of services, a module no one mounts. — The change its message asks for, in the file it names.

Suppressing A Rule

Sometimes a fixed colour is right: an OS-chrome mockup, a data-visualization scale, a vendor's brand. Suppress that one spot, and always write the reason.

Form

- // eslint-disable-next-line akan/<rule> -- <reason>: Turns the named rule off for the next line. Name it as the diagnostic prints it.

- {/* eslint-disable-next-line akan/<rule> -- <reason> */}: The same inside JSX, placed above one element.

- /* eslint-disable akan/<rule> -- <reason> */: At the top of a file, turns the rule off for the whole file.

- // eslint-disable-next-line eslint/no-console -- <reason>: A built-in rule is named with the prefix it prints, not `akan/`.

- // prettier-ignore: The formatter leaves the statement or JSX element below as written. The comment holds these words only, so the reason goes on the line above.

The JSX form looks like this in a real component:

**Every suppression carries a reason.** There is no bare disable block anywhere in this workspace.

**Keep the scope small.** Use the file-level form only when every hit in the file has the same reason, like a data-viz palette file.

**The comment covers exactly one line.** Put it right above the line the diagnostic names, not above the statement that line belongs to. An id without its `akan/` prefix is accepted and does **nothing**: the rule still fires.

Commands And Configuration

`akan lint` formats and lints one app, lib or package. `bun lint` only reports:

akan lint myapp # format and lint one target akan lint myapp --fix false # report, write nothing akan lint myapp --max-diagnostics 0 # print every diagnostic akan lint-all # every app, lib, and package bun lint --no-script apps/myapp/lib/order # the linter alone, on one folder bun fmt apps/myapp/lib/order # the formatter alone, on one folder

**Up to 200 diagnostics are printed,** errors first, and the line after them counts the ones left out.

**`--fix false` still runs every `akan lint` check.** It only keeps the formatter from writing, and reports what it would have changed.

**`--no-script` is needed with `bun lint`.** Without it Bun runs the `lint` script in `package.json`, which is `akan lint`.

**In VS Code the Akan.js extension formats on save** and shows what `bun lint` finds in the file you open or save. The rules that read types still wait for `akan verify`.

**Three settings steer it.** `akan.format.enabled` and `akan.lint.enabled` are on by default. `akan.bunPath` names the Bun to run; left empty, the extension takes the first Bun 1.5 it finds in the workspace's `node_modules/.bin`, `~/.bun/bin` and the `PATH`.

What akan lint checks after the linter

File

- page/styles.css: Each theme's text and background token pair must meet WCAG contrast.

- ui/Recipe/*: A recipe with no variant to choose fails. Make it a component or a class constant.

- AGENTS.md: A stale `## Recipes In Scope` block fails. Run `akan sync <name>` to regenerate it.

Where the configuration lives

- oxlint.config.ts: Sits at the workspace root and composes the preset. Add a layer after `akan.typeAware` to change a rule.

- @akanjs/devkit/lint: The preset: every rule's level, and the paths each `akan/*` rule applies to.

- bunfig.toml: Its `[fmt]` table holds the formatter settings: 120 columns, and `ignorePatterns` for the files left as written.

**A workspace from before 4.0 ran Biome.** After `akan update`, run `akan repair lint` once, then `bun fmt --no-script`. Upgrade from 3.5 to 4.0 has each step and what to check by hand.

## Code Examples

### Code

```ts
export const StatusBadge = ({ label }: StatusBadgeProps) => {
  return (
    <span
      className="rounded bg-blue-500 px-2 text-white" // [!code --]
      style={{ borderColor: "#e5e7eb" }} // [!code --]
      className="rounded border border-border bg-primary px-2 text-primary-foreground" // [!code ++]
    >
      {label}
    </span>
  );
};
```

### Code

```ts
import { Err } from "../dict"; // [!code ++]

async openTicket(ticketId: string) {
  const ticket = await this.getTicket(ticketId);
  if (ticket.status !== "active") throw new Error("ticket is not active"); // [!code --]
  if (ticket.status !== "active") throw new Err("ticket.error.notActive"); // [!code ++]
  return await ticket.open().save();
}
```

### Code

```ts
.error({
    notActive: ["The ticket is not active", "티켓이 활성 상태가 아니다."], // [!code ++]
  })
```

### Code

```ts
<Field.Text
  label={l("ticket.title")}
  value={ticketForm.title}
  onChange={(v) => st.do.setTitleOnTicket(v)} // [!code --]
  onChange={st.do.setTitleOnTicket} // [!code ++]
/>
```

### Code

```ts
async openTicket(ticketId: string) {
  const ticket = await fetch.openTicket(ticketId);
  return ticket; // [!code --]
  this.set({ ticket }); // [!code ++]
}
```

### Code

```ts
"use client";

export const Card = ({ projectId }: CardProps) => {
  const [init, setInit] = useState<ClientInit<"ticket", cnst.LightTicket>>();
  useEffect(() => {
    void fetch.initTicketInProject(projectId).then(setInit); // [!code highlight]
  }, []);
  return init ? (
    <Load.Units
      init={init}
      renderItem={(ticket) => <Ticket.Unit.Card ticket={ticket} />}
    />
  ) : null;
};
```

### Code

```ts
export default page()
  .param("projectId", ID)
  .render(({ projectId }) => {
    const { ticketInitInProject } = fetch.initTicketInProject(projectId);
    return <Ticket.Zone.Card init={ticketInitInProject} />;
  });
```

### Code

```ts
"use client";

export const Card = ({ init }: CardProps) => {
  return (
    <Load.Units
      init={init}
      renderItem={(ticket) => <Ticket.Unit.Card ticket={ticket} />}
    />
  );
};
```

### Code

```ts
async #syncStock() { // [!code --]
private async syncStock() { // [!code ++]
  return await this.ticketModel.syncStock();
}
async refreshStock() {
  return await this.#syncStock(); // [!code --]
  return await this.syncStock(); // [!code ++]
}
```

### apps/myapp/ui/BrowserChrome.tsx

```ts
export const TrafficLights = () => {
  return (
    <div className="flex gap-2">
      {/* eslint-disable-next-line akan/no-arbitrary-color -- macOS traffic-light colour, not a theme token */}
      <div className="size-3 rounded-full bg-[#ff5f57]" />
    </div>
  );
};
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Treat convention and generated-file rules as stronger than local style guesses.

