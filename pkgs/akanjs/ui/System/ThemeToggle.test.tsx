import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { byRole, l, mount, setTestEnv } from "../testHelpers.fixture";

let ThemeToggle: typeof import("./ThemeToggle").ThemeToggle;
let ClientBridge: typeof import("./Client").ClientBridge;
let lib: typeof import("use-agentic");
let AgentBridge: typeof import("akanjs/store/agent").AgentBridge;
let StoreRegistry: typeof import("akanjs/store").StoreRegistry;

beforeAll(async () => {
  setTestEnv("themetest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ ThemeToggle } = await import("./ThemeToggle"));
  ({ ClientBridge } = await import("./Client"));
  ({ StoreRegistry } = await import("akanjs/store"));
  ({ AgentBridge } = await import("akanjs/store/agent"));
  lib = await import("use-agentic");
});

describe("ThemeToggle agent surface", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
    // eslint-disable-next-line unicorn/no-document-cookie -- happy-dom drops Secure cookies from setCookie.
    document.cookie = "theme=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  test("publishes the theme and an applyTheme tool the agent can drive, withdrawn on unmount", async () => {
    const { unmount } = mount(<ThemeToggle themes={["light", "dark"]} />);
    const surface = lib.AgenticSurface.shared;
    const snapshot = surface.snapshot();
    const instance = StoreRegistry.instance;
    const bridge = new AgentBridge(instance);
    expect(snapshot.tools.map((tool) => tool.name)).toContain("applyTheme");
    expect(instance.liveKeys.has("theme")).toBe(true);
    expect(bridge.readableKeys()).toContain("theme");
    await act(async () => {
      await surface.call("applyTheme", { theme: "dark" });
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(bridge.read("theme")).toBe("dark");
    unmount();
    expect(surface.snapshot().tools.map((tool) => tool.name)).not.toContain("applyTheme");
    expect(instance.liveKeys.has("theme")).toBe(false);
  });

  test("restores the cookie theme over a stale document attribute on mount", () => {
    // eslint-disable-next-line unicorn/no-document-cookie -- happy-dom drops Secure cookies from setCookie.
    document.cookie = "theme=light";
    document.documentElement.setAttribute("data-theme", "dark");
    const { unmount } = mount(<ThemeToggle themes={["light", "dark"]} />);
    const bridge = new AgentBridge(StoreRegistry.instance);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(bridge.read("theme")).toBe("light");
    unmount();
  });

  test("keeps the choice for a year, written anew on each page it is drawn on", async () => {
    const written: string[] = [];
    Object.defineProperty(document, "cookie", {
      get: () => written.at(-1)?.split(";")[0] ?? "",
      set: (line: string) => void written.push(line),
      configurable: true,
    });
    const themes = ["light", "dark"];
    try {
      const first = mount(<ThemeToggle themes={themes} />);
      expect(written).toEqual([]);
      await act(async () => {
        await lib.AgenticSurface.shared.call("applyTheme", { theme: "dark" });
      });
      first.unmount();
      mount(<ThemeToggle themes={themes} />).unmount();
      const lines = written.map((line) => line.split("; ").slice(0, 3));
      expect(lines).toEqual([
        ["theme=dark", "path=/", "Max-Age=31536000"],
        ["theme=dark", "path=/", "Max-Age=31536000"],
      ]);
    } finally {
      Reflect.deleteProperty(document, "cookie");
    }
  });

  test("follows the layout theme the client applies after a stale first-paint attribute", () => {
    //? One array for every render, as a server parent's props are: a fresh literal would re-run the toggle's effect.
    const themes = ["light", "dark"];
    document.documentElement.setAttribute("data-theme", "dark");
    const { container, unmount } = mount(
      <>
        <ThemeToggle themes={themes} />
        <ClientBridge theme="light" wsConnect={false} />
      </>,
    );
    const bridge = new AgentBridge(StoreRegistry.instance);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(bridge.read("theme")).toBe("light");
    expect(container.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
    unmount();
  });

  test("names its switch by the theme it turns on, and leaves no room under the menu of three", () => {
    const two = mount(<ThemeToggle themes={["light", "dark"]} />);
    byRole("switch", "base.theme: dark");
    two.unmount();
    const three = mount(<ThemeToggle themes={["light", "dark", "sepia"]} />);
    byRole("button", "base.theme");
    expect(three.container.firstElementChild?.className).not.toContain("mb-");
    three.unmount();
  });
});
