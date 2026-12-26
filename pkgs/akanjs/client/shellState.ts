import { isQueryEqual, LocalePath, parseAkanI18nEnv, parseSearchParams } from "akanjs/common";
import { csrLocation } from "./csrLocation";
import type { PageState } from "./csrTypes";
import { defaultPageState } from "./frameConfig";
import { useSyncExternalStore } from "./shellStateHooks";

export interface ShellMessage {
  type: "info" | "success" | "error" | "warning" | "loading";
  content: string;
  /** Seconds. */
  duration: number;
  key: string;
}

/** @internal */
export interface ShellStateValue {
  path: string;
  pathname: string;
  params: { [key: string]: string };
  searchParams: { [key: string]: string | string[] };
  theme: string;
  uiOperation: "sleep" | "loading" | "idle";
  messages: ShellMessage[];
  keyboardHeight: number;
  pageState: PageState;
}

interface ShellStateStore {
  state: ShellStateValue;
  initial: ShellStateValue;
  listeners: Set<() => void>;
  mounts: number;
  mountListeners: Set<() => void>;
}

declare global {
  var __AKAN_SHELL_STATE__: ShellStateStore | undefined;
}

const shownMessageLimit = 7;

type UntimedMessage = Omit<ShellMessage, "duration"> & { duration?: number };

//? What a sender that names no time gets: long enough to be read, and longer for an error, which is also acted on.
const secondsToRead = ({ type, content }: UntimedMessage) =>
  Math.min(20, Math.max(type === "error" ? 5 : 3, Math.ceil(String(content).length / 10)));

/**
 * What the page shell (`System`, `Link`, the toasts) reads and writes, so a page that uses no store does not load one.
 * `akanjs/store` copies each key to and from its own state of the same name once it is on the page.
 * @internal
 */
export class ShellState {
  static readonly keys = [
    "path",
    "pathname",
    "params",
    "searchParams",
    "theme",
    "uiOperation",
    "messages",
    "keyboardHeight",
    "pageState",
  ] as const satisfies readonly (keyof ShellStateValue)[];

  static initial(): ShellStateValue {
    const pathname = typeof window !== "undefined" ? csrLocation.pathname : "/";
    return {
      path: LocalePath.split(pathname, parseAkanI18nEnv()).path,
      pathname,
      params: {},
      //? Read before hydration, so an SSR page's first browser render sees the params its server render did.
      searchParams: typeof window !== "undefined" ? parseSearchParams(window.location.search) : {},
      theme: "system",
      uiOperation: "sleep",
      messages: [],
      keyboardHeight: 0,
      pageState: { ...defaultPageState },
    };
  }

  //? On `globalThis`: this file is bundled into more than one browser chunk, and each copy must see one state.
  static #store(): ShellStateStore {
    if (!globalThis.__AKAN_SHELL_STATE__) {
      const initial = ShellState.initial();
      globalThis.__AKAN_SHELL_STATE__ = {
        state: initial,
        initial,
        listeners: new Set(),
        mounts: 0,
        mountListeners: new Set(),
      };
    }
    return globalThis.__AKAN_SHELL_STATE__;
  }

  static get(): ShellStateValue {
    return ShellState.#store().state;
  }

  static set(patch: Partial<ShellStateValue>) {
    //? One process renders every request: a write on the server would show one visitor's path or toast to the next.
    if (typeof window === "undefined") return;
    const store = ShellState.#store();
    //? By value, keeping the shown object: a reader redraws at SyncLane, and one above a page still hydrating that
    //? hands it new props throws away the page's server HTML, as the parse of an unchanged query after mount did.
    const keys = (Object.keys(patch) as (keyof ShellStateValue)[]).filter(
      (key) => !isQueryEqual(store.state[key], patch[key]),
    );
    if (!keys.length) return;
    store.state = { ...store.state, ...Object.fromEntries(keys.map((key) => [key, patch[key]])) };
    for (const listener of [...store.listeners]) listener();
  }

  static subscribe(listener: () => void) {
    const { listeners } = ShellState.#store();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  static use<Key extends keyof ShellStateValue>(key: Key): ShellStateValue[Key] {
    return ShellState.useSelect((state) => state[key]);
  }

  /** What `pick` reads off the state, redrawn only when that changes: it returns a value it found, never a new one. */
  //? The server snapshot is the state the module started with, as the store's is: nothing on the server ever sets it.
  static useSelect<Value>(pick: (state: ShellStateValue) => Value): Value {
    return useSyncExternalStore(
      ShellState.subscribe,
      () => pick(ShellState.#store().state),
      () => pick(ShellState.#store().initial),
    );
  }

  static messagesWith(messages: ShellMessage[], sent: UntimedMessage): ShellMessage[] {
    const message = { ...sent, duration: sent.duration ?? secondsToRead(sent) };
    if (messages.some((shown) => shown.key === message.key))
      return messages.map((shown) => (shown.key === message.key ? message : shown));
    return [...(messages.length >= shownMessageLimit ? messages.slice(1) : messages), message];
  }

  static showMessage(message: Omit<Partial<ShellMessage>, "content"> & { content: string | string[] }) {
    const key = message.key ?? Math.random().toString(36).slice(2, 15);
    const shown = { type: "info", ...message, key };
    ShellState.set({ messages: ShellState.messagesWith(ShellState.get().messages, shown as UntimedMessage) });
  }

  static hideMessage(key: string) {
    ShellState.set({ messages: ShellState.get().messages.filter((message) => message.key !== key) });
  }

  static mount() {
    const store = ShellState.#store();
    store.mounts += 1;
    for (const listener of [...store.mountListeners]) listener();
    return () => {
      store.mounts -= 1;
    };
  }

  static onMount(listener: () => void) {
    const store = ShellState.#store();
    store.mountListeners.add(listener);
    if (store.mounts > 0) listener();
    return () => {
      store.mountListeners.delete(listener);
    };
  }
}
