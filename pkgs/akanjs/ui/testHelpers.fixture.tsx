import { mock } from "bun:test";
import { FIELD_META } from "akanjs/base";
import type { ConstantCls, ConstantField, FieldInfoObject } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import { act, type ReactNode, Suspense } from "react";
import { createRoot } from "react-dom/client";

export { setTestEnv } from "../store/store.fixture";

export const l = Object.assign((key: string) => key, {
  _: (key: string) => key,
  rich: (key: string) => key,
  trans: (translation: Record<string, string>) => translation.en,
});

const attach = () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  return { container, root, unmount };
};

export const mount = (node: ReactNode) => {
  const { container, root, unmount } = attach();
  act(() => root.render(node));
  return { container, unmount };
};

export const mountAsync = async (node: ReactNode) => {
  const { container, root, unmount } = attach();
  await act(async () => {
    root.render(node);
  });
  return { container, unmount };
};

export const mountSuspense = (node: ReactNode) => mountAsync(<Suspense>{node}</Suspense>);

// 1 ms, not 0: under `bun test` since 1.5 a zero timer no longer waits, and 200 of them end before a debounce fires.
export const waitFor = async (done: () => boolean) => {
  for (let turn = 0; !done(); turn += 1) {
    if (turn === 2_000) throw new Error(`still not so after ${turn} turns: ${done}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
    });
  }
};

export const makeRef = (fields: FieldInfoObject | Record<string, ConstantField>): ConstantCls => {
  class TestConstant {}
  Object.assign(TestConstant, {
    [FIELD_META]: Object.fromEntries(
      Object.entries(fields).map(([key, info]) => [key, "toField" in info ? info.toField() : info]),
    ),
    children: new Set(),
    relations: new Set(),
    enums: new Set(),
    text: { search: new Set(), filter: new Set(), children: { search: new Set(), filter: new Set() } },
  });
  return TestConstant as ConstantCls;
};

export const rootSliceArgs = [
  { type: "search", name: "queryKey", refName: "String", nullable: true },
  { type: "search", name: "args", refName: "Any", nullable: true },
];

interface StoreMakerOptions {
  root: string;
  calls?: Record<string, ReturnType<typeof mock>>;
  sliceArgs?: unknown[];
  live?: { sort: string[] };
}

/** A `title` model for `refName`, and stores over a minimal signal whose fetch answers `calls` or `null`. */
export const itemFixtureOf = async <RefName extends string>(refName: RefName) => {
  const { Int, SLICE_META } = await import("akanjs/base");
  const { ConstantRegistry, via } = await import("akanjs/constant");
  await import("akanjs/client");
  const { st, store, StoreRegistry } = await import("akanjs/store");
  const { get, set } = st as unknown as {
    get: () => Record<string, unknown>;
    set: (state: Record<string, unknown>) => void;
  };
  const untouched: Record<string, unknown> = {};
  const Input = via((f) => ({ title: f(String) }));
  const Obj = via(Input, () => ({}));
  const Light = via(Obj, ["title"] as const, () => ({}));
  const Full = via(Obj, Light, () => ({}));
  const Insight = via(Full, (f) => ({ count: f(Int, { default: 0 }) }));
  const cnst = ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {});
  const storeMaker = ({ root, calls = {}, sliceArgs = [], live }: StoreMakerOptions) => {
    const signal = {
      refName,
      _slice: { [SLICE_META]: {} },
      cnst,
      fetch: new Proxy(calls, {
        get(target, key: string) {
          target[key] ??= mock(async () => null);
          return target[key];
        },
      }),
      serializedSignal: { prefix: refName, endpoint: {}, slice: { "": { args: sliceArgs, live } } },
      slices: [],
    } as unknown as ClientSignal<RefName>;
    return (state: Record<string, unknown> = {}) => {
      for (const call of Object.values(calls)) call.mockClear();
      const before = new Set(Object.keys(get()));
      class ItemStore extends store(signal, () => state) {}
      StoreRegistry.register(ItemStore);
      StoreRegistry.build(StoreRegistry.merge(root, ItemStore));
      //? A root built again keeps the state it has, and a list that is loaded already asks for nothing.
      for (const [key, value] of Object.entries(get())) if (!before.has(key) && !(key in state)) untouched[key] = value;
      set({ ...untouched, ...state });
    };
  };
  return { Light, Full, Insight, storeMaker };
};

const nativeRoles: Record<string, string> = {
  BUTTON: "button",
  TEXTAREA: "textbox",
  SELECT: "combobox",
  NAV: "navigation",
  TR: "row",
};
const inputRoles: Record<string, string> = {
  checkbox: "checkbox",
  date: "date",
  "datetime-local": "date",
  time: "time",
};
const roleOf = (el: Element) =>
  el.getAttribute("role") ??
  (el instanceof HTMLInputElement ? (inputRoles[el.type] ?? "textbox") : nativeRoles[el.tagName]);

const textOfIds = (ids: string | null) =>
  (ids ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? `missing #${id}`)
    .join(" ");

/** The parts of the accessible name computation the framework's controls use, in its order. */
export const nameOf = (el: Element) =>
  textOfIds(el.getAttribute("aria-labelledby")) ||
  el.getAttribute("aria-label") ||
  el.getAttribute("placeholder") ||
  (el instanceof HTMLInputElement ? "" : (el.textContent?.trim() ?? ""));

export const descriptionOf = (el: Element) => textOfIds(el.getAttribute("aria-describedby"));

export const allByRole = (role: string, root: ParentNode = document) =>
  [...root.querySelectorAll("*")].filter((el): el is HTMLElement => el instanceof HTMLElement && roleOf(el) === role);

export const byRole = (role: string, name: string, root: ParentNode = document) => {
  const found = allByRole(role, root).filter((el) => nameOf(el) === name);
  if (found.length === 1) return found[0];
  const seen = allByRole(role, root).map(nameOf);
  throw new Error(`${found.length} ${role} named "${name}", among ${JSON.stringify(seen)}`);
};

/** A press as the keyboard makes it: the element's own click is `detail: 0`, after a keydown nothing refused. */
export const pressKey = (el: Element, key: string) => {
  act(() => {
    if (el instanceof HTMLElement) el.focus();
    const allowed = el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    if (allowed && (key === "Enter" || key === " ") && el.tagName === "BUTTON")
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  });
};
