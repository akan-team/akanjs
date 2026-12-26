import { ShellState } from "akanjs/client";
import { act, type ReactNode, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ClientInner, ClientPathWrapper } from "../../ui/System/Client";
import { isShown, matches, nameOf, roleOf, textOf } from "./accessible";
import type { Answers } from "./EndpointAnswers";
import { gestures } from "./gestures";
import { TestPage } from "./TestPage";
import { lazyPieces } from "./watchedReact";

export interface MountOptions {
  /** What each endpoint answers. One the page calls and this does not name fails the test. */
  answers?: Answers;
  /** Store state over what the stores start with, by its key on `st.use`. */
  state?: Record<string, unknown>;
  /** The app's default language unless given. */
  lang?: string;
  /** The address: a path without its locale, with its query, or a whole URL. */
  path?: string;
}

//? Taken before a test sets a fake clock, which replaces them and stops every clock there is to read a limit from.
const { setTimeout: startTimer, setImmediate: nextTurn } = globalThis;
const askAgainMs = 5;
const quietTurns = 2;
const turnLimit = 200;

//? Bun writes a letter outside ASCII in a pattern as its escape.
const quoted = (text: string | RegExp) =>
  typeof text === "string"
    ? JSON.stringify(text)
    : String(text).replace(/\\u([0-9A-F]{4})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));

const actOnce = async (run: () => unknown) => {
  const scope = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const outer = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => {
      await run();
    });
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = outer;
  }
};
let lastAct: Promise<unknown> = Promise.resolve();
//? One after another: a test an unhandled rejection ends leaves its act open, and React draws nothing under two.
const acting = async (run: () => unknown) => {
  const own = lastAct.then(() => actOnce(run));
  lastAct = own.catch(() => undefined);
  await own;
};

/** A component on the test's page, read and used as the person in front of it does. */
export class Screen {
  readonly #lang: string;
  readonly #container: HTMLElement;
  readonly #root: Root;
  readonly #offLeave: () => void;
  readonly #hideShell: () => void;
  #isDrawn = true;

  private constructor({ answers = {}, state = {}, lang, path = "/" }: MountOptions) {
    TestPage.answers.give(answers);
    this.#lang = TestPage.visit({ lang, address: path, state });
    this.#container = document.body.appendChild(document.createElement("div"));
    this.#root = createRoot(this.#container);
    this.#hideShell = ShellState.mount();
    this.#offLeave = TestPage.onLeave(() => this.unmount());
  }

  static async open(node: ReactNode, options: MountOptions = {}) {
    if (!TestPage.isOpen)
      throw new Error("mount() draws in a file named *.ui.test.tsx, run by `akan test`, which sets its page up.");
    const screen = new Screen(options);
    await screen.rerender(node);
    return screen;
  }

  async rerender(node: ReactNode) {
    await this.#do(() =>
      this.#root.render(
        <>
          <ClientPathWrapper initialParams={{ lang: this.#lang }}>
            <Suspense>{node}</Suspense>
          </ClientPathWrapper>
          <ClientInner />
        </>,
      ),
    );
  }

  async unmount() {
    if (!this.#isDrawn) return;
    this.#isDrawn = false;
    this.#offLeave();
    this.#hideShell();
    await acting(() => this.#root.unmount());
    this.#container.remove();
  }

  allByRole(role: string, name?: string | RegExp): HTMLElement[] {
    return this.#shown().filter((el) => roleOf(el) === role && (name === undefined || matches(nameOf(el), name)));
  }

  /** The one element of `role` with `name`, as a screen reader names it. Throws with what is there instead. */
  byRole(role: string, name?: string | RegExp): HTMLElement {
    const found = this.allByRole(role, name);
    if (found.length === 1 && found[0]) return found[0];
    const wanted = name === undefined ? role : `${role} ${quoted(name)}`;
    throw this.#missing(`${found.length || "No"} ${wanted} on the screen`, this.byRole);
  }

  /** The innermost element that reads `text`. */
  byText(text: string | RegExp): HTMLElement {
    const reads = this.#shown().filter((el) => matches(textOf(el), text));
    const found = reads.filter((el) => !reads.some((other) => other !== el && el.contains(other)));
    if (found.length === 1 && found[0]) return found[0];
    throw this.#missing(`${found.length || "No"} element that reads ${quoted(text)} on the screen`, this.byText);
  }

  async press(el: Element) {
    await this.#do(() => gestures.press(el));
  }

  /** Puts `text` in place of what the field holds; in a `<select>`, picks the option so named. */
  async type(el: Element, text: string) {
    await this.#do(() => gestures.type(el, text));
  }

  /** Presses one key, by its `KeyboardEvent.key`, with `el` focused. */
  async key(el: Element, key: string) {
    await this.#do(() => gestures.key(el, key));
  }

  /** The toasts shown now, the oldest first. */
  messages(): string[] {
    return ShellState.get().messages.map(({ content }) => content);
  }

  /** The arguments of each call of the endpoint so far, as they were sent. */
  calls(endpoint: string): unknown[][] {
    return TestPage.answers.callsOf(endpoint);
  }

  /** Resolves once React and the answers have come to rest: after a fake clock was moved, or a held answer let go. */
  async settle() {
    await this.#do(() => undefined);
  }

  /** The first answer of `read` that is neither `false` nor `null`, asked again while it throws or answers either. */
  async waitFor<Value>(read: () => Value | Promise<Value>, timeoutMs = 1000): Promise<Exclude<Value, false | null>> {
    for (let waitedMs = 0; ; waitedMs += askAgainMs) {
      let failure: unknown = new Error(`Waited ${timeoutMs} ms in vain. The screen has: ${this.#inventory()}`);
      try {
        const value = await read();
        if (value !== false && value !== null) return value as Exclude<Value, false | null>;
      } catch (error) {
        failure = error;
      }
      if (waitedMs >= timeoutMs) throw failure;
      await acting(() => new Promise<void>((resolve) => startTimer(resolve, askAgainMs)));
      TestPage.answers.assertAnswered();
    }
  }

  async #do(run: () => void) {
    await acting(run);
    //? An answer the test holds back never comes, so what ends the wait is stillness and not the last answer.
    for (let turn = 0, quiet = 0; this.#isDrawn && turn < turnLimit && quiet < quietTurns; turn += 1) {
      const moves = TestPage.answers.moves;
      await acting(async () => {
        await Promise.allSettled(lazyPieces);
        await new Promise<void>((resolve) => nextTurn(resolve));
      });
      quiet = TestPage.answers.moves === moves && !lazyPieces.size ? quiet + 1 : 0;
    }
    TestPage.answers.assertAnswered();
  }

  //? Told from the test's own line, which is the one to change.
  #missing(what: string, asked: (...args: never[]) => unknown) {
    const error = new Error(`${what}, which has: ${this.#inventory()}`);
    Error.captureStackTrace(error, asked);
    return error;
  }

  #shown() {
    return [...document.body.querySelectorAll<HTMLElement>("*")].filter(isShown);
  }

  #inventory() {
    const named = this.#shown().flatMap((el) => {
      const role = roleOf(el);
      return role ? [`${role} ${JSON.stringify(nameOf(el))}`] : [];
    });
    return named.join(", ") || JSON.stringify(textOf(document.body));
  }
}

/** Draws `node` on the test's page, over the app's own store and texts, and takes it away after the test. */
export const mount = async (node: ReactNode, options?: MountOptions): Promise<Screen> =>
  await Screen.open(node, options);
