# akanjs/store

- Source: /references/akanjs/store
- Mirror: /llms/pages/references/akanjs/store.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/store (#akanjs-store)
- store (#store)
- st (#st)
- Input Controls (#controls)
- Agent Surface (#agent)
- PageLeave (#PageLeave)
- StoreRegistry (#registry)
- Errors (#errors)

## Content

### akanjs/store

`akanjs/store` holds client state. A module declares its store with `store`; Akan merges them all into one `st`, which components read and call. It is client code: only a component marked `use client` may use it.

What It Exports

Export

- store: Declares a module's client state and the actions that change it.

- st: The merged store a component reads and calls. Import the app's own, from `@apps/<app>/client`.

- useFieldTool, useFileFieldTool, formUploadOf, actionTagOf: For writing an input control of your own.

- AgentConfirm, AgentNavigate, useAgentReference, ToolReturn, AgentProgress, AgentAbort: Settings and helpers for the tools a screen gives the in-page agent.

- PageLeave: Runs a last write when the page is left or the app goes to the background.

- StoreRegistry, RootStore: How the generated `lib/st.ts` merges every store into one.

- StoreDeclarationError, StoreStateError, AgentToolError, AgentSurfaceError: The errors this entry throws.

- The Store File — Every generated state key and action, by model and by slice.

- The Declared Surface — What a screen publishes to the agent, and when a call asks first.

- Forms — The `Field.*` controls, which publish their setters for you.

- akanjs/fetch — What an action calls to reach the server.

### store

`store` returns the class a module's store extends. Its arguments, in order:

- sig.<model> | "<name>" as const: A model's signal, which brings its generated state and actions, or a service's name.

- ({ persist, session }) => ({ … }): Writable state. A plain value stays in memory; the two builders keep it in browser storage.

- ({ search, computed }) => ({ … }): Optional. Read-only state, from the URL or from writable keys.

- ...libStores: Stores of a library this one extends, as in `...user.stores`.

State Builders

Builder

Options

What it declares

- `persist(Type, option?)` — `default`, `nullable`, `key` — Kept in `localStorage`, for the next visit.

- `session(Type, option?)` — `default`, `nullable`, `key` — Kept in `sessionStorage`, for this tab.

- `search(paramKey, Type, option?)` — `default`, `nullable` — Parsed from a query parameter of the URL.

- `computed(deps, selector, option?)` — `equals` — Worked out again when a writable key in `deps` changes.

Inside The Class

Member

- this.get(): The whole current state.

- this.pick(...keys): Only these keys, typed as present. Throws when one is still empty.

- this.set(patch | fn): Merges an object, or lets a function change a draft in place.

- _postSet<Field>(value): A method of this name runs after every write of that form field.

- static silent: Names actions whose failure shows no toast. — Example: `static silent = ["refreshToken"] satisfies (keyof UserStore)[];`

**apps/koyo/lib/ticket/ticket.store.ts**

```typescript
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class TicketStore extends store(
  sig.ticket,
  ({ persist }) => ({
    viewMode: persist(String, { default: "board" }),
  }),
  ({ computed }) => ({
    isBoard: computed(["viewMode"], (viewMode) => viewMode === "board"),
  }),
) {
  async closeTicket(id: string) {
    this.setTicket(await fetch.closeTicket(id));
    this.set({ ticketModal: null });
  }
}
```

### st

- st.use.<key>(option?): Hook. Reads one key and renders again when it changes. `{ agent: false }` hides the read from the agent.

- st.sel(selector, equals?): Hook. Reads anything worked out from the state; `equals` decides whether it changed.

- st.ref(selector): Hook. The same in a ref that stays current without rendering.

- st.do.<action>(…): Calls an action. Await it to wait for its end; the result is in the state.

- st.do.set<Key>(value): Writes one plain state key.

- st.get(), st.set(patch | fn): Reads and writes outside rendering, as in an event handler.

- st.sub(selector?, listener, option?): Calls `listener` on every change. The answer stops it.

- st.slice[sliceName]: One slice's `use`, `do` and `get`, for a component that takes any slice of a model.

- st.tool, st.expose, st.useState, st.focus: What this screen offers the agent.

Keys Every App Has

Next to the modules' state, `st.use` has the page's own:

- path, pathname: The current path without and with the locale.

- params, searchParams: The route's parameters and the query string's.

- innerWidth, innerHeight, responsive: The window's size, and the breakpoint it falls in.

- theme, keyboardHeight: The chosen theme, and the height the on-screen keyboard covers.

Types

Type

- CreateOption<Full>: What `create`, `update` and `submit` take: `onSuccess`, `onError`, `modal`, `sliceName`, `path`, `refuseOverwrite`.

- Submit: `{ disabled, loading, times }`

- FormUploading, DraftState: The uploads in flight per `File` field, and the unsaved draft of an open form.

- AgentFieldType: A type the agent can read: a primitive, an enum, a model, or a list of one.

### Input Controls

The `Field.*` controls do all of this. Call these in a control of your own that takes a generated setter by reference, as in `onChange={st.do.setTitleOnTicket}`:

- useFieldTool(onChange, option?): Hook. Publishes the control's setter as an agent tool. `option` is `{ transform, disabled, sortable }`.

- useFileFieldTool(onChange, source): Hook. Offers the files `source.read()` lists, and sets the field by file id.

- formUploadOf(onChange): The `upload` and `refresh` pair of a generated `File` setter, or `null` for any other function.

- actionTagOf(fn): Which action a function is, and the state path it writes: `{ action, state? }`.

**apps/koyo/ui/RatingInput.tsx**

```tsx
"use client";
import { useFieldTool } from "akanjs/store";
import { Button } from "akanjs/ui";

interface RatingInputProps {
  className?: string;
  value: number;
  onChange: (value: number) => void;
}
export const RatingInput = ({ className, value, onChange }: RatingInputProps) => {
  useFieldTool(onChange);
  return (
    <div className={className}>
      {[1, 2, 3, 4, 5].map((rating) => (
        <Button key={rating} aria-pressed={rating === value} onClick={() => onChange(rating)}>
          {rating}
        </Button>
      ))}
    </div>
  );
};
```

### Agent Surface

The first three are hooks that publish while the component is mounted. A `null` name keeps the hook and publishes nothing:

- st.tool(name, meta?): A tool: `.desc()`, `.arg()` or `.opt()`, then `.exec(fn)`, or `.card(render)` for a form.

- st.expose(name, Type): A value the agent may read: `.desc()`, then `.value(current)`.

- st.useState(name, Type, { set? }): Local state the agent may read, and write with `set: true`: `.desc()`, then `.init(value)`.

- st.focus(name): Focuses the field marked `data-akan-focus`, or a form setter's field, inside a tap.

Settings And Helpers

- AgentConfirm.set({ byName?, afterScreenRead? }): Which tools ask before they run, unless a tool says so itself.

- AgentNavigate.set({ description?, settle? }): What the model reads about `navigate`, and how a navigation is waited for.

- useAgentReference(): Hook. Answers a function that puts a value on screen into the chat's draft as a reference.

- ToolReturn.attach(result, files): Returned by a tool to show the model files beside its answer.

- AgentProgress.report(message, { done?, total? }): Draws a line of progress for the running tool. Does nothing outside a call.

- AgentAbort.current: The running call's `AbortSignal`, aborted by Stop; `null` outside a call.

### PageLeave

`PageLeave.on(write)` calls `write` when the page is hidden or left, and when a native app goes to the background. The answer takes it back out.

Nothing waits for `write`, so it may neither await nor set a timer.

`persist` and `session` state and form drafts are already written this way.

### StoreRegistry

The generated `lib/st.ts` calls these; an app does not. A store that needs another store's action types itself as that file's `RootStore`: `(this as unknown as RootStore).refreshInventory()`.

- StoreRegistry.register(XStore): Adds a store and answers it.

- StoreRegistry.merge(name, ...stores): One root class out of several stores.

- StoreRegistry.build(RootStore): The app's `st` object.

- StoreRegistry.get(refName), StoreRegistry.stores: A registered store class, and all of them.

### Errors

Error

Thrown when

- `StoreDeclarationError` — A store is declared wrong: a repeated key, a `computed` over a key that is not writable.

- `StoreStateError` — `pick` met an empty key, or something wrote a `search` or `computed` one.

- `AgentToolError` — The agent called a tool with a missing or wrong argument. The model reads it and tries again.

- `AgentSurfaceError` — The agent asked for something the screen does not show, such as an unread key or a missing picture.

An action that calls the server fails with the module's `Err` instead, which `st.do` shows as a toast.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

