import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { useEscapeKey } from "./useEscapeKey";

const escape = () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

describe("useEscapeKey", () => {
  test("leaves an Escape a control already spent to that control, and takes the next one", () => {
    const onEscape = mock(() => undefined);
    const Surface = () => {
      useEscapeKey(true, onEscape);
      return null;
    };
    const host = document.createElement("div");
    const field = document.createElement("input");
    document.body.append(host, field);
    field.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    const root = createRoot(host);
    act(() => root.render(<Surface />));
    try {
      act(() => {
        field.dispatchEvent(escape());
      });
      expect(onEscape).not.toHaveBeenCalled();

      act(() => {
        field.dispatchEvent(escape());
      });
      expect(onEscape).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
      field.remove();
    }
  });

  test("an Escape that cancels what an input method composes closes nothing", () => {
    const onEscape = mock(() => undefined);
    const Surface = () => {
      useEscapeKey(true, onEscape);
      return null;
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Surface />));
    try {
      const composing = new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
      const afterComposition = Object.defineProperty(escape(), "keyCode", { value: 229 });
      act(() => {
        host.dispatchEvent(composing);
        host.dispatchEvent(afterComposition);
      });
      expect(onEscape).not.toHaveBeenCalled();

      act(() => {
        host.dispatchEvent(escape());
      });
      expect(onEscape).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  describe("the back button of Chrome on Android", () => {
    const watchers: { onclose: (() => void) | null }[] = [];
    class CloseWatcher {
      onclose: (() => void) | null = null;
      constructor() {
        watchers.push(this);
      }
      destroy() {
        const index = watchers.indexOf(this);
        if (index !== -1) watchers.splice(index, 1);
      }
    }
    const back = () => {
      const watcher = watchers.pop();
      act(() => watcher?.onclose?.());
      return watcher ? "surface" : "page";
    };
    const userAgent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
    const browse = (agent: string) =>
      Object.defineProperty(navigator, "userAgent", { value: agent, configurable: true });
    const open = (surfaces: string[], { refuses = [] as string[], hints = [] as string[] } = {}) => {
      const closed: string[] = [];
      const Surface = ({ name }: { name: string }) => {
        const [isOpen, setIsOpen] = useState(true);
        const close = () => {
          closed.push(name);
          if (!refuses.includes(name)) setIsOpen(false);
        };
        useEscapeKey(isOpen, close, { back: !hints.includes(name) });
        return null;
      };
      const root = createRoot(document.createElement("div"));
      act(() => root.render(surfaces.map((name) => <Surface key={name} name={name} />)));
      return { closed, leave: () => act(() => root.unmount()) };
    };

    beforeEach(() => {
      Object.assign(globalThis, { CloseWatcher });
      browse("Mozilla/5.0 (Linux; Android 10; K) Chrome/145.0.0.0 Mobile Safari/537.36");
    });

    afterEach(() => {
      Reflect.deleteProperty(globalThis, "CloseWatcher");
      if (userAgent) Object.defineProperty(navigator, "userAgent", userAgent);
      else Reflect.deleteProperty(navigator, "userAgent");
      watchers.length = 0;
    });

    test("closes the surfaces one by one, the newest first, and then leaves the page", () => {
      const { closed, leave } = open(["dialog", "sheet"]);
      expect([back(), back(), back()]).toEqual(["surface", "surface", "page"]);
      expect(closed).toEqual(["sheet", "dialog"]);
      leave();
    });

    test("is the page's again once a surface closed another way, and under a hint alone", () => {
      open(["dialog"]).leave();
      expect(back()).toBe("page");
      const { leave } = open(["tooltip"], { hints: ["tooltip"] });
      expect(back()).toBe("page");
      leave();
    });

    test("leaves the page at the second press when a dialog will not close", () => {
      const { closed, leave } = open(["dialog"], { refuses: ["dialog"] });
      expect([back(), back()]).toEqual(["surface", "page"]);
      expect(closed).toEqual(["dialog"]);
      leave();
    });

    test("is given up as the page is left, and taken again when the page comes back", () => {
      const { closed, leave } = open(["dialog"]);
      window.dispatchEvent(new Event("pagehide"));
      expect(watchers).toHaveLength(0);
      window.dispatchEvent(new Event("pageshow"));
      expect([back(), closed]).toEqual(["surface", ["dialog"]]);
      leave();
    });

    test("is not watched in an app, whose shell hears it", () => {
      const holder = globalThis as { __AKAN_NATIVE__?: { platform?: string } };
      const boot = holder.__AKAN_NATIVE__;
      holder.__AKAN_NATIVE__ = { ...boot, platform: "android" };
      try {
        const { leave } = open(["dialog"]);
        expect(watchers).toHaveLength(0);
        leave();
      } finally {
        holder.__AKAN_NATIVE__ = boot;
      }
    });

    test("is not watched on a desktop, where the watcher would hear Escape", () => {
      browse("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/145.0.0.0 Safari/537.36");
      const { leave } = open(["dialog"]);
      expect(watchers).toHaveLength(0);
      leave();
    });
  });
});
