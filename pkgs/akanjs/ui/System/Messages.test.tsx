import "../../test/registerDom";
import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, Suspense, use, useEffect } from "react";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { l, mountAsync, setTestEnv } from "../testHelpers.fixture";
import { type AkanUiOverrides, UiOverrideProvider } from "../UiOverride";

let Messages: typeof import("./Messages").Messages;
let st: typeof import("akanjs/store").st;

useFakeClock();

beforeAll(async () => {
  setTestEnv("messagestest");
  const { registerClientRuntime } = await import("akanjs/client");
  // `msg` is a proxy over the runtime: the shell assigns the real `msg.*` onto it, so the stub needs the target.
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {}, msg: {} } as never);
  ({ Messages } = await import("./Messages"));
  ({ st } = await import("akanjs/store"));
});

const mount = async (children = <Messages />) => (await mountAsync(children)).unmount;

const wait = (ms: number) => act(async () => void (await pass(ms)));

const stateOf = (text: string) =>
  [...document.querySelectorAll("[data-state]")]
    .find((card) => card.textContent?.includes(text))
    ?.getAttribute("data-state");

describe("Messages", () => {
  test("shows a message through the framework toast and drops it once its exit ends", async () => {
    const unmount = await mount();
    await act(async () => st.do.showMessage({ content: "SAVED", duration: 0.05 }));
    const toast = document.querySelector("#toast");
    expect(toast?.textContent).toContain("SAVED");
    expect(document.querySelector('[data-state="in"]')).not.toBeNull();

    await wait(80);
    const leaving = document.querySelector('[data-state="out"]');
    expect(leaving).not.toBeNull();
    expect(st.get().messages).toHaveLength(1);

    // The default card drops the message when its leave animation ends; happy-dom runs no CSS animation.
    await act(async () => leaving?.dispatchEvent(new Event("animationend", { bubbles: true })));
    expect(st.get().messages).toHaveLength(0);
    expect(document.querySelector("#toast")).toBeNull();
    unmount();
  });

  test("keeps a message shown for `Infinity`", async () => {
    const unmount = await mount();
    await act(async () => st.do.showMessage({ content: "OFFLINE", duration: Number.POSITIVE_INFINITY, key: "line" }));
    await wait(60_000);
    expect(stateOf("OFFLINE")).toBe("in");
    await act(async () => st.do.hideMessage("line"));
    unmount();
  });

  test("dismisses a message a replacement never finishes, so a skin without an exit animation cannot stick", async () => {
    const BareToast: AkanUiOverrides["Toast"] = ({ messages }) => (
      <div data-slot="bare-toast">{messages.map((message) => message.content)}</div>
    );
    const unmount = await mount(
      <UiOverrideProvider value={{ Toast: BareToast }}>
        <Messages />
      </UiOverrideProvider>,
    );
    await act(async () => st.do.showMessage({ content: "SKINNED", duration: 0.05 }));
    expect(document.querySelector('[data-slot="bare-toast"]')?.textContent).toContain("SKINNED");
    expect(document.querySelector("#toast")).toBeNull();

    await wait(2200);
    expect(st.get().messages).toHaveLength(0);
    unmount();
  }, 10_000);

  test("keeps a running countdown when another message arrives", async () => {
    const unmount = await mount();
    await act(async () => st.do.showMessage({ key: "first", content: "FIRST", duration: 0.2 }));
    await wait(150);
    await act(async () => st.do.showMessage({ key: "second", content: "SECOND", duration: 0.2 }));
    await wait(100);
    // The first message's 200ms elapsed while the second was still counting: a re-armed timer would have
    // restarted it and left both on screen.
    expect(document.querySelector('[data-state="out"]')?.textContent).toContain("FIRST");
    expect(document.querySelector('[data-state="in"]')?.textContent).toContain("SECOND");
    unmount();
  });

  test("keeps a message with a duration of 0 until one with its key replaces it", async () => {
    const unmount = await mount();
    await act(async () => st.do.showMessage({ key: "upload", type: "loading", content: "UPLOADING", duration: 0 }));
    await wait(100);
    expect(stateOf("UPLOADING")).toBe("in");

    await act(async () => st.do.showMessage({ key: "upload", type: "success", content: "UPLOADED", duration: 0.05 }));
    expect(stateOf("UPLOADING")).toBeUndefined();
    expect(stateOf("UPLOADED")).toBe("in");
    await wait(80);
    expect(stateOf("UPLOADED")).toBe("out");
    unmount();
  });

  test("holds a toast whose text is still loading, and the toasts after it, so they show in the order sent", async () => {
    const { msg, Translator } = await import("akanjs/client");
    const loaded = Promise.withResolvers<boolean>();
    const ready = spyOn(Translator, "ready").mockImplementation((_, key) =>
      key.startsWith("memo.") ? loaded.promise : null,
    );
    const unmount = await mount();
    try {
      await act(async () => {
        msg.loading("memo.saving", { key: "save", duration: 0 });
        msg.success("base.saved", { key: "save", duration: 0 });
      });
      expect(stateOf("memo.saving")).toBeUndefined();
      expect(stateOf("base.saved")).toBeUndefined();

      await act(async () => loaded.resolve(true));
      expect(stateOf("memo.saving")).toBeUndefined();
      expect(stateOf("base.saved")).toBe("in");
    } finally {
      ready.mockRestore();
      unmount();
    }
  });

  test("shows what the page sent before the shell's own effects ran, on a page that has just loaded", async () => {
    const { makePageProto, registerClientRuntime, ShellState } = await import("akanjs/client");
    const { ClientInner } = await import("./Client");
    const { msg } = makePageProto<{ __Dict_Key__: "base.failed" | "base.saved"; __Error_Key__: never }>({});
    registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {}, msg } as never);
    const Page = () => {
      useEffect(() => {
        msg.error("base.failed", { duration: 0 });
      }, []);
      return null;
    };
    ShellState.set({ uiOperation: "loading" });
    const { unmount } = await mountAsync(
      <>
        <Page />
        <ClientInner />
      </>,
    );
    expect(stateOf("base.failed")).toBe("in");
    await act(async () => msg.success("base.saved", { duration: 0 }));
    expect(stateOf("base.saved")).toBe("in");
    unmount();
  });

  test("leaves the page on screen while the code of a toast of the app's own is still away", async () => {
    const { ClientInner } = await import("./Client");
    const { promise, resolve } = Promise.withResolvers<void>();
    const SlowToast: AkanUiOverrides["Toast"] = ({ messages }) => {
      use(promise);
      return <p id="slow-toast">{messages.map((message) => message.content)}</p>;
    };
    const { container, unmount } = await mountAsync(
      <Suspense fallback={<p id="blank" />}>
        <UiOverrideProvider value={{ Toast: SlowToast }}>
          <p id="page" />
          <ClientInner />
        </UiOverrideProvider>
      </Suspense>,
    );
    await act(async () => st.do.showMessage({ key: "slow", content: "SLOW", duration: 0 }));
    await wait(400);
    expect(container.querySelector("#blank")).toBeNull();
    expect(container.querySelector<HTMLElement>("#page")?.style.display).toBe("");
    await act(async () => resolve());
    expect(document.querySelector("#slow-toast")?.textContent).toContain("SLOW");
    await act(async () => st.do.hideMessage("slow"));
    unmount();
  });

  test("holds a toast that is hovered or focused until a second after the person leaves it", async () => {
    const unmount = await mount();
    await act(async () => st.do.showMessage({ key: "read", content: "READ ME", duration: 0.05 }));
    const close = document.querySelector<HTMLElement>("#toast button");
    act(() => close?.focus());
    await wait(3000);
    expect(stateOf("READ ME")).toBe("in");
    act(() => close?.blur());
    await wait(1100);
    expect(stateOf("READ ME")).toBe("out");
    await act(async () => st.do.hideMessage("read"));
    unmount();
  });

  test("gives a message no sender timed a time to be read in, and an error more of it", async () => {
    const { ShellState } = await import("akanjs/client");
    const secondsOf = (type: "success" | "error", content: string) => {
      const [message] = ShellState.messagesWith([], { type, content, key: "k" });
      return message?.duration;
    };
    expect(secondsOf("success", "Saved")).toBe(3);
    expect(secondsOf("error", "Failed")).toBe(5);
    expect(
      secondsOf("error", "The card was refused. Check its number and its expiry date, or pay with another one."),
    ).toBe(9);
    expect(secondsOf("error", "x".repeat(900))).toBe(20);
    expect(ShellState.messagesWith([], { type: "error", content: "x", key: "k", duration: 1 })[0]?.duration).toBe(1);
  });
});
