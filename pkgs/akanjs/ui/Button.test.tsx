import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { pass, useFakeClock } from "../test/fakeClock.fixture";
import { l, mount, setTestEnv, waitFor } from "./testHelpers.fixture";

let Button: typeof import("./Button").Button;
let ShellState: typeof import("akanjs/client").ShellState;

beforeAll(async () => {
  setTestEnv("buttontest");
  const { registerClientRuntime, ShellState: shellState } = await import("akanjs/client");
  ShellState = shellState;
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }) } as never);
  ({ Button } = await import("./Button"));
});

describe("Button", () => {
  test("keeps the error an onClick reported through onError when it then rejects", async () => {
    let settled = false;
    const { container, unmount } = mount(
      <Button
        onClick={async (_event, { onError }) => {
          await Promise.resolve();
          onError("button.error.refused");
          settled = true;
          throw new Error("refused");
        }}
      >
        save
      </Button>,
    );
    await act(async () => {
      container.querySelector("button")?.click();
    });
    await waitFor(() => settled);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("button.error.refused");
    expect(container.querySelector("button")?.disabled).toBe(false);
    unmount();
  });

  test("a rejection with no onError goes back to idle without an error line", async () => {
    let settled = false;
    const { container, unmount } = mount(
      <Button
        onClick={async () => {
          await Promise.resolve();
          settled = true;
          throw new Error("refused");
        }}
      >
        save
      </Button>,
    );
    await act(async () => {
      container.querySelector("button")?.click();
    });
    await waitFor(() => settled);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector("button")?.disabled).toBe(false);
    unmount();
  });
});

describe("Button while it works", () => {
  useFakeClock();
  const later = (ms: number) => act(async () => void (await pass(ms)));

  test("keeps the focus, takes no second press, and says that it works and that it is done", async () => {
    const work = Promise.withResolvers<void>();
    const onClick = mock(() => work.promise);
    const onOuterClick = mock(() => undefined);
    const { container, unmount } = mount(
      <div onClick={onOuterClick}>
        <Button onClick={onClick}>save</Button>
      </div>,
    );
    const button = container.querySelector("button");
    if (!button) throw new Error("no button");
    button.focus();
    await act(async () => button.click());
    await act(async () => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onOuterClick).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);
    expect([button.disabled, button.getAttribute("aria-disabled"), button.getAttribute("aria-busy")]).toEqual([
      false,
      "true",
      "true",
    ]);
    const said = () => document.body.querySelector("output")?.textContent;
    await later(100);
    expect(said()).toBe("base.processing");
    await act(async () => work.resolve());
    await later(100);
    expect(said()).toBe("base.processed");
    await later(1000);
    expect([button.getAttribute("aria-disabled"), button.getAttribute("aria-busy")]).toEqual([null, null]);
    unmount();
  });

  test("does not say that it works once it was refused", async () => {
    for (const onClick of [
      async (_e: unknown, { onError }: { onError: (error: string) => void }) => {
        await Promise.resolve();
        onError("order.error.notWorking");
      },
      () => Promise.reject(new Error("refused")),
    ]) {
      const { container, unmount } = mount(<Button onClick={onClick}>finish</Button>);
      const region = document.body.querySelector("output");
      if (region) region.textContent = "";
      await act(async () => container.querySelector("button")?.click());
      await later(100);
      expect(document.body.querySelector("output")?.textContent).toBe("");
      unmount();
    }
  });

  test("turns its spinner while it works, and not at rest, where nobody sees it", async () => {
    for (const loadingMode of ["hold", "replace"] as const) {
      const work = Promise.withResolvers<void>();
      const { container, unmount } = mount(
        <Button loadingMode={loadingMode} onClick={() => work.promise}>
          save
        </Button>,
      );
      const isTurning = () => !container.querySelector(".animate-spin")?.matches("[class*='play-state:paused']");
      expect(isTurning()).toBe(false);
      await act(async () => container.querySelector("button")?.click());
      expect(isTurning()).toBe(true);
      await act(async () => work.reject(new Error("refused")));
      expect(isTurning()).toBe(false);
      unmount();
    }
  });

  test("calls onSuccess though its own dialog closed meanwhile, and not once the person is on another page", async () => {
    const onSuccess = mock(() => undefined);
    const press = async (meanwhile: () => void) => {
      const { container, unmount } = mount(
        <Button onClick={() => Promise.resolve("saved")} onSuccess={onSuccess}>
          save
        </Button>,
      );
      await act(async () => container.querySelector("button")?.click());
      unmount();
      meanwhile();
      await later(1000);
    };
    await press(() => undefined);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const { pathname } = ShellState.get();
    await press(() => ShellState.set({ pathname: "/en/elsewhere" }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    ShellState.set({ pathname });
  });
});
