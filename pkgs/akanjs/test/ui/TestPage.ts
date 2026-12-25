import { afterEach, jest } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { dayjs } from "akanjs/base";
import {
  type AllDictionary,
  csrLocation,
  fetch,
  isClientRuntimeRegistered,
  router,
  ShellState,
  Translator,
} from "akanjs/client";
import { LocalePath, parseAkanI18nEnv } from "akanjs/common";
import { FetchClient } from "akanjs/fetch";
import { StoreRegistry } from "akanjs/store";
import { announceAuth } from "../../client/cookie";
import { HeldMessages } from "../../client/heldMessages";
import { SignalSandbox } from "../signalSandbox";
import { EndpointAnswers } from "./EndpointAnswers";

const origin = "http://localhost";
const appFiles = ["lib/useClient.ts", "lib/st.ts"];

/** The one page of a test file: its address, session, store and endpoints, as new at the start of each test. */
export class TestPage {
  static readonly answers = new EndpointAnswers();
  static #isOpen = false;
  static readonly #start = new Map<string, unknown>();
  static readonly #leaving = new Set<() => Promise<void>>();

  static get isOpen() {
    return TestPage.#isOpen;
  }

  static async open() {
    FetchClient.setBridge(TestPage.answers);
    await TestPage.#loadApp();
    TestPage.#noteStart();
    TestPage.#isOpen = true;
    afterEach(TestPage.#clear);
  }

  /** Goes to `address`, a path of the app or a whole URL, in `lang`, with `state` over what the store starts with. */
  static visit({ lang, address, state }: { lang?: string; address: string; state: Record<string, unknown> }) {
    const i18n = parseAkanI18nEnv();
    const locale = lang ?? i18n.defaultLocale;
    TestPage.#moveTo(address.startsWith("/") ? LocalePath.join(locale, address, i18n) : address);
    Translator.setActiveLocale(locale);
    dayjs.locale(locale);
    TestPage.#openRouter(locale);
    TestPage.#noteStart();
    const store = StoreRegistry.instance;
    const unknown = Object.keys(state).filter((key) => !(key in store.get()));
    if (unknown.length) throw new Error(`mount's state names ${unknown.join(", ")}, which no store of this app holds.`);
    store.set(state);
    if (isClientRuntimeRegistered()) TestPage.answers.attach(fetch.instance as FetchClient);
    return locale;
  }

  static onLeave(leave: () => Promise<void>) {
    TestPage.#leaving.add(leave);
    return () => TestPage.#leaving.delete(leave);
  }

  static async #loadApp() {
    const [client, store] = appFiles.map((file) => path.resolve(file));
    if (!client || !store || !existsSync(client) || !existsSync(store)) return;
    await import(pathToFileURL(client).href);
    await import(pathToFileURL(store).href);
    const { getAllDictionary } = (await import(pathToFileURL(path.resolve("lib/dict.ts")).href)) as {
      getAllDictionary: () => AllDictionary;
    };
    for (const [lang, dictionary] of Object.entries(getAllDictionary())) Translator.seed(lang, dictionary);
  }

  //? A store a test file registers by itself starts with what it held when it was first seen.
  static #noteStart() {
    const store = StoreRegistry.instance;
    for (const [key, value] of Object.entries(store.get()))
      if (!TestPage.#start.has(key) && !store.derivedKeys.has(key)) TestPage.#start.set(key, value);
  }

  static #moveTo(address: string) {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
      new URL(address, origin).href,
    );
    window.history.replaceState(null, "");
    csrLocation.observe();
    ShellState.set(ShellState.initial());
  }

  //? No server renders the next page here, so a move changes the address and what reads it.
  static #openRouter(lang: string) {
    const shown = () => {
      const { path, pathname, searchParams } = ShellState.initial();
      ShellState.set({ path, pathname, searchParams });
    };
    router.init({
      type: "ssr",
      side: "client",
      lang,
      prefix: "",
      router: {
        push: (href) => {
          csrLocation.push(null, href);
          shown();
        },
        replace: (href) => {
          csrLocation.replace(null, href);
          shown();
        },
        back: () => csrLocation.back().then(shown),
        refresh: () => undefined,
        prefetch: () => () => undefined,
      },
    });
  }

  static readonly #clear = async () => {
    jest.useRealTimers();
    for (const leave of [...TestPage.#leaving]) await leave();
    const store = StoreRegistry.instance;
    store.flushDrafts();
    HeldMessages.take();
    if (isClientRuntimeRegistered()) (fetch.instance as FetchClient).setJwt(null);
    TestPage.#moveTo("/");
    const state = store.get();
    store.set(Object.fromEntries([...TestPage.#start].filter(([key, value]) => !Object.is(state[key], value))));
    await TestPage.#forgetDevice();
    announceAuth();
    SignalSandbox.forgetCalls();
    try {
      TestPage.answers.assertAnswered();
    } finally {
      TestPage.answers.forget();
    }
  };

  static async #forgetDevice() {
    localStorage.clear();
    sessionStorage.clear();
    for (const { name = "" } of await cookieStore.getAll()) await cookieStore.delete(name);
    document.head.replaceChildren();
    document.body.replaceChildren();
    for (const el of [document.documentElement, document.body])
      for (const { name } of [...el.attributes]) el.removeAttribute(name);
  }
}
