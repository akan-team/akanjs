import "../../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { csrLocation } from "../../client/csrLocation";
import type { AwaitedPart, PageNotices, ReloadWords } from "../../client/pageNotices";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { l, mountAsync, setTestEnv } from "../testHelpers.fixture";
import { type AkanUiOverrides, UiOverrideProvider } from "../UiOverride";

let Messages: typeof import("./Messages").Messages;
let st: typeof import("akanjs/store").st;
const shell = globalThis as { __AKAN_NATIVE__?: unknown; __AKAN_SHELL_MIRROR__?: unknown };

const answer = { probe: async (): Promise<Response> => new Response(null) };
const realFetch = globalThis.fetch;

useFakeClock();

beforeAll(async () => {
  globalThis.fetch = Object.assign(() => answer.probe(), realFetch);
  setTestEnv("noticestest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {}, msg: {} } as never);
  ({ Messages } = await import("./Messages"));
  ({ st } = await import("akanjs/store"));
  await import("./PageNotices");
});

afterAll(() => void (globalThis.fetch = realFetch));

let unmount: () => void = () => undefined;
let field: HTMLInputElement;
const wait = (ms: number) => act(async () => void (await pass(ms)));
const mount = async (notices?: PageNotices, overrides?: Partial<AkanUiOverrides>) => {
  const messages = <Messages notices={notices} />;
  const drawn = overrides ? <UiOverrideProvider value={overrides}>{messages}</UiOverrideProvider> : messages;
  ({ unmount } = await mountAsync(drawn));
  await wait(2_100);
};

beforeEach(() => {
  answer.probe = async () => new Response(null);
  field = document.body.appendChild(document.createElement("input"));
});
afterEach(async () => {
  for (const { key } of st.get().messages) await act(async () => st.do.hideMessage(key));
  unmount();
  field.remove();
  globalThis.__AKAN_ASK_RELOAD__ = undefined;
  globalThis.__AKAN_PART_NOTICES__ = undefined;
  Reflect.deleteProperty(shell, "__AKAN_NATIVE__");
});

const type = (value: string, element: HTMLElement = field) => {
  if (element instanceof HTMLInputElement) element.value = value;
  else element.textContent = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
};
const ask = async (
  reload: (() => void) | null = () => undefined,
  isUnsure = false,
  words: ReloadWords = "base.newVersion",
) => {
  let isAsked: boolean | undefined;
  await act(async () => void (isAsked = globalThis.__AKAN_ASK_RELOAD__?.(reload, isUnsure, words)));
  return isAsked;
};
const gone = () => {
  const part = { isAwaited: false, missing: (): ReactNode => "loading", redraw: mock(() => undefined) };
  const error = Object.assign(new Error("lost"), { isGone: true });
  globalThis.__AKAN_PART_NOTICES__?.gone?.(part, error);
  return { part, error };
};
const toldKeys = () => st.get().messages.map(({ key }) => key);
const press = async (name: string) =>
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>("#toast button")]
      .find((button) => (button.textContent || button.getAttribute("aria-label") || "").includes(name))
      ?.click(),
  );

describe("the notice of a newer version", () => {
  test("counts what was typed and left before its own file was in", async () => {
    type("Weekend");
    await mount();
    expect(await ask()).toBe(true);
  });

  test("asks only where something typed still stands on the page, and its button runs the reload", async () => {
    await mount();
    const reload = mock(() => undefined);
    expect([await ask(reload), toldKeys()]).toEqual([false, []]);

    type("Weekend");
    expect([await ask(reload), toldKeys()]).toEqual([true, ["base.newVersion"]]);
    expect(document.querySelector("#toast")?.textContent).toContain("base.newVersion");
    expect(document.querySelector("#toast")?.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    await wait(60_000);
    expect([toldKeys(), reload.mock.calls.length, field.value]).toEqual([["base.newVersion"], 0, "Weekend"]);

    await press("base.refresh");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("a page that failed is said to have, in the place of the other question, and what a reload costs with it", async () => {
    await mount();
    type("Weekend");
    await ask();
    expect(await ask(undefined, false, "base.pageLoadFailed")).toBe(true);
    await wait(2_100);
    expect(toldKeys()).toEqual(["base.pageLoadFailed"]);
    expect(document.querySelector("#toast")?.textContent).toBe("base.pageLoadFailed base.refreshClearsbase.refresh");
    await ask(null);
    expect(toldKeys()).toEqual([]);
  });

  test("its button loads nothing without a line and says so, and works once there is one", async () => {
    await mount();
    type("Weekend");
    const reload = mock(() => undefined);
    await ask(reload);
    for (const [probe, givenUpAfterMs] of [
      [() => Promise.reject(new TypeError("no line")), 10],
      [async () => new Response(null, { status: 503 }), 10],
      [() => new Promise<Response>(() => {}), 5_010],
    ] as const) {
      answer.probe = probe;
      await press("base.refresh");
      await wait(givenUpAfterMs);
      expect([reload.mock.calls.length, toldKeys()]).toEqual([0, ["base.newVersion", "base.lineLost"]]);
      await act(async () => st.do.hideMessage("base.lineLost"));
    }
    answer.probe = async () => new Response(null, { status: 404 });
    await press("base.refresh");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("a field emptied again, or gone with its dialog, loses nothing; an editable text does", async () => {
    await mount();
    type("Weekend");
    type("");
    expect(await ask()).toBe(false);
    type("Weekend");
    field.remove();
    expect(await ask()).toBe(false);

    const note = document.body.appendChild(document.createElement("p"));
    note.contentEditable = "true";
    type("a note", note);
    expect(await ask()).toBe(true);
    note.remove();
  });

  test("a form of the store that was changed is asked about as well", async () => {
    await mount();
    const mirror = Object.getOwnPropertyDescriptor(shell, "__AKAN_SHELL_MIRROR__");
    shell.__AKAN_SHELL_MIRROR__ = { hasChangedForm: () => true };
    expect(await ask()).toBe(true);
    if (mirror) Object.defineProperty(shell, "__AKAN_SHELL_MIRROR__", mirror);
    else Reflect.deleteProperty(shell, "__AKAN_SHELL_MIRROR__");
  });

  test("a reload that may not help is always asked about, and the question goes once there is nothing to load", async () => {
    await mount();
    expect([await ask(undefined, true), toldKeys()]).toEqual([true, ["base.newVersion"]]);
    expect([await ask(null), toldKeys()]).toEqual([false, []]);
  });

  test("an app asks always, or never", async () => {
    await mount({ newVersion: "always" });
    expect(await ask()).toBe(true);
    await act(async () => st.do.hideMessage("base.newVersion"));
    unmount();

    globalThis.__AKAN_ASK_RELOAD__ = undefined;
    await mount({ newVersion: "never" });
    type("Weekend");
    expect(await ask(undefined, true)).toBeUndefined();
    expect(gone().error.isGone).toBe(false);
    type("");
    expect(gone().error.isGone).toBe(true);
  });

  test("a part that is gone offers the reload in its own place", async () => {
    await mount();
    type("Weekend");
    const { part, error } = gone();
    await wait(900);
    expect([error.isGone, part.redraw.mock.calls.length, part.missing()]).toEqual([true, 0, "loading"]);
    await wait(200);
    expect(part.redraw).toHaveBeenCalledTimes(1);
    const place = await mountAsync(part.missing());
    const reload = spyOn(csrLocation, "reload").mockImplementation(() => undefined);
    expect(place.container.querySelector("p")?.textContent).toBe("base.loadFailed");
    expect(place.container.querySelector("button")?.textContent).toBe("base.refresh");
    await act(async () => place.container.querySelector("button")?.click());
    expect(reload).toHaveBeenCalledTimes(1);
    reload.mockRestore();
    place.unmount();
  });

  test("a part whose file was gone before the notices were in offers the reload as well", async () => {
    const part = { isAwaited: false, goneWith: new Error("lost"), missing: (): ReactNode => "loading", redraw: mock() };
    globalThis.__AKAN_PART_NOTICES__ = new Set<AwaitedPart>([part]);
    await mount();
    await wait(1_100);
    expect(part.redraw).toHaveBeenCalledTimes(1);
    const place = await mountAsync(part.missing());
    expect(place.container.querySelector("button")?.textContent).toBe("base.refresh");
    place.unmount();
  });

  test("an app's own toast tells it by its key and gets the button with the text", async () => {
    const Toast: AkanUiOverrides["Toast"] = ({ messages }) => (
      <div id="toast">
        {messages.map(({ key, content }) => (
          <p key={key} data-key={key}>
            {content}
          </p>
        ))}
      </div>
    );
    await mount({ newVersion: "always" }, { Toast });
    const reload = mock(() => undefined);
    await ask(reload);
    expect(document.querySelector('[data-key="base.newVersion"]')?.textContent).toBe(
      "base.newVersion base.refreshClearsbase.refresh",
    );

    await press("base.refresh");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

test("a notice stands on an opaque ground, as it stays, and a passing toast lets the page through", async () => {
  await mount({ newVersion: "always" });
  await ask();
  await act(async () => st.do.showMessage({ type: "info", key: "passing", content: "passing", duration: 3 }));
  await act(async () => st.do.showMessage({ type: "info", key: "staying", content: "staying", duration: -1 }));
  const grounds = [...document.querySelectorAll('#toast [class*="bg-popover"]')].map(({ classList }) => [
    classList.contains("bg-popover"),
    classList.contains("bg-popover/95"),
  ]);
  expect(grounds).toEqual([
    [true, false],
    [false, true],
    [true, false],
  ]);
});

describe("the notice of a lost line", () => {
  const parts: { isAwaited: boolean }[] = [];
  const partOf = () => {
    const part: AwaitedPart & { isAwaited: boolean } = {
      isAwaited: true,
      missing: () => null,
      redraw: () => undefined,
    };
    parts.push(part);
    return part;
  };
  afterEach(async () => {
    for (const part of parts.splice(0)) part.isAwaited = false;
    await wait(600);
  });
  const draw = (part: AwaitedPart) => act(async () => void globalThis.__AKAN_PART_NOTICES__?.add(part));

  test("tells after five seconds, once for every part, and goes with the last of them", async () => {
    await mount();
    const [first, second] = [partOf(), partOf()];
    await draw(first);
    await wait(2_000);
    await draw(second);
    await draw(second);
    await wait(2_900);
    expect(toldKeys()).toEqual([]);
    await wait(200);
    expect(toldKeys()).toEqual(["base.lineLost"]);

    await wait(5_000);
    expect(toldKeys()).toEqual(["base.lineLost"]);
    first.isAwaited = false;
    await wait(600);
    expect(toldKeys()).toEqual(["base.lineLost"]);
    second.isAwaited = false;
    await wait(600);
    expect(toldKeys()).toEqual([]);
  });

  test("says nothing of a part that came in time, and tells anew of one that is lost later", async () => {
    await mount();
    const part = partOf();
    await draw(part);
    await wait(4_000);
    part.isAwaited = false;
    await wait(10_000);
    expect(toldKeys()).toEqual([]);

    part.isAwaited = true;
    await draw(part);
    await wait(5_100);
    expect(toldKeys()).toEqual(["base.lineLost"]);
  });

  test("knows the parts drawn before its own file was in", async () => {
    globalThis.__AKAN_PART_NOTICES__ = new Set([partOf()]);
    await mount();
    await wait(5_100);
    expect(toldKeys()).toEqual(["base.lineLost"]);
  });

  test("closed by the person, it stays away for the parts that are lost with the same line", async () => {
    await mount();
    await draw(partOf());
    await wait(5_100);
    await act(async () => st.do.hideMessage("base.lineLost"));
    await draw(partOf());
    await wait(10_000);
    expect(toldKeys()).toEqual([]);
  });

  test("an app switches it off, and a shell, whose files lie on the device, has none", async () => {
    await mount({ lineLost: false });
    await draw(partOf());
    await wait(10_000);
    expect(toldKeys()).toEqual([]);
    unmount();

    shell.__AKAN_NATIVE__ = { platform: "ios" };
    await mount();
    await draw(partOf());
    await wait(10_000);
    expect(toldKeys()).toEqual([]);
  });
});
