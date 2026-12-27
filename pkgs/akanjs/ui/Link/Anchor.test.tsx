import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, createElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PendingNavigation } from "../../client/pendingNavigation";
import { mount, setTestEnv } from "../testHelpers.fixture";

let SsrLink: typeof import("./Anchor").SsrLink;
let CsrLink: typeof import("./Anchor").CsrLink;
let Link: typeof import("./index").Link;
let router: typeof import("akanjs/client").router;
let clientModule: typeof import("akanjs/client");

const pushes: string[] = [];
const prefetches: string[] = [];
const withdrawals: string[] = [];
const opens: Array<[string, string | undefined, string | undefined]> = [];
let originalOpen: typeof window.open;
const fakeRouter = {
  push: (href: string) => {
    pushes.push(href);
  },
  replace: (href: string) => {
    pushes.push(`replace ${href}`);
  },
  back: () => undefined,
  refresh: () => undefined,
  prefetch: (href: string, priority?: string) => {
    const asked = priority ? `${href} ${priority}` : href;
    prefetches.push(asked);
    return () => {
      withdrawals.push(asked);
    };
  },
};
const externalHrefs = [
  "HTTPS://example.com/x",
  "//example.com/x",
  "MAILTO:a@b.co",
  "sms:+82101234",
  "kakaotalk://open",
];

const click = (anchor: HTMLAnchorElement | null) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  anchor?.dispatchEvent(event);
  return event;
};

beforeAll(async () => {
  setTestEnv("linktest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l: (key: string) => key }) } as never);
  clientModule = await import("akanjs/client");
  ({ router } = clientModule);
  ({ SsrLink, CsrLink } = await import("./Anchor"));
  ({ Link } = await import("./index"));
  globalThis.__AKAN_RSC_NAVIGATE__ = () => Promise.resolve();
  router.init({ type: "ssr", side: "client", lang: "en", router: fakeRouter });
});

afterAll(() => {
  globalThis.__AKAN_RSC_NAVIGATE__ = undefined;
});

describe("SsrLink", () => {
  test("keeps the caller's anchor props on a #hash href", () => {
    const onClick = mock(() => undefined);
    const { container, unmount } = mount(
      <SsrLink href="#usage" target="_self" aria-label="Usage" onClick={onClick}>
        Usage
      </SsrLink>,
    );
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("#usage");
    expect(anchor?.getAttribute("target")).toBe("_self");
    expect(anchor?.getAttribute("aria-label")).toBe("Usage");
    anchor?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    unmount();
  });

  for (const href of externalHrefs) {
    test(`renders ${JSON.stringify(href)} unchanged and leaves the click to the browser`, () => {
      pushes.length = 0;
      const { container, unmount } = mount(<SsrLink href={href}>{href}</SsrLink>);
      const anchor = container.querySelector("a");
      expect(anchor?.getAttribute("href")).toBe(href);
      const event = click(anchor);
      expect(event.defaultPrevented).toBe(false);
      expect(pushes).toEqual([]);
      unmount();
    });
  }

  test("renders https:example.com/x unchanged and is not intercepted", () => {
    pushes.length = 0;
    const { container, unmount } = mount(<SsrLink href="https:example.com/x">docs</SsrLink>);
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("https:example.com/x");
    const event = click(anchor);
    expect(event.defaultPrevented).toBe(false);
    expect(pushes).toEqual([]);
    unmount();
  });

  test("renders an in-app path under /<lang> and intercepts the click", () => {
    pushes.length = 0;
    const { container, unmount } = mount(<SsrLink href="/faq">faq</SsrLink>);
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")?.startsWith("/en")).toBe(true);
    const event = click(anchor);
    expect(event.defaultPrevented).toBe(true);
    expect(pushes).toEqual(["/en/faq"]);
    unmount();
  });

  test('renders the default locale\'s path unprefixed under localePrefix "as-needed", and navigates there', () => {
    pushes.length = 0;
    process.env.AKAN_PUBLIC_LOCALE_PREFIX = "as-needed";
    try {
      const { container, unmount } = mount(<SsrLink href="/pokemon/deoxys">deoxys</SsrLink>);
      const anchor = container.querySelector("a");
      expect(anchor?.getAttribute("href")).toBe("/pokemon/deoxys");
      click(anchor);
      expect(pushes).toEqual(["/pokemon/deoxys"]);
      unmount();
    } finally {
      delete process.env.AKAN_PUBLIC_LOCALE_PREFIX;
    }
  });

  for (const href of ["javascript:alert(1)", "data:text/html,hi"]) {
    test(`renders ${JSON.stringify(href)} as an inert in-app path`, () => {
      const { container, unmount } = mount(<SsrLink href={href}>{href}</SsrLink>);
      expect(container.querySelector("a")?.getAttribute("href")?.startsWith("/en")).toBe(true);
      unmount();
    });
  }
});

describe("SsrLink navigation state", () => {
  test("activeClassName follows the store's path, which a push moves at the press, before any page arrives", () => {
    const { ShellState } = clientModule;
    act(() => ShellState.set({ pathname: "/en/chat/a" }));
    const { container, unmount } = mount(
      <>
        <SsrLink href="/chat/a" activeClassName="on">
          a
        </SsrLink>
        <SsrLink href="/chat/b" activeClassName="on">
          b
        </SsrLink>
      </>,
    );
    const [a, b] = [...container.querySelectorAll("a")];
    expect([a?.className, b?.className]).toEqual(["on", ""]);

    act(() => ShellState.set({ pathname: "/en/chat/b" }));

    expect([a?.className, b?.className]).toEqual(["", "on"]);
    unmount();
  });

  test("a link a loading navigation would light carries pendingClassName and data-pending until it ends", () => {
    const { container, unmount } = mount(
      <>
        <SsrLink href="/chat" pendingClassName="wait">
          chat
        </SsrLink>
        <SsrLink href="/chat" pendingClassName="wait" activeExact>
          chat home
        </SsrLink>
        <SsrLink href="/chat/b" pendingClassName="wait">
          b
        </SsrLink>
        <SsrLink href="/chat/c">c</SsrLink>
        <SsrLink href="#top" pendingClassName="wait">
          top
        </SsrLink>
      </>,
    );
    const anchors = [...container.querySelectorAll("a")];
    const state = () => anchors.map((anchor) => `${anchor.className}|${anchor.hasAttribute("data-pending")}`);
    expect(state()).toEqual(["|false", "|false", "|false", "|false", "|false"]);

    let pending: ReturnType<typeof PendingNavigation.begin> | undefined;
    act(() => {
      pending = PendingNavigation.begin("http://localhost/en/chat/b?thread=1");
    });
    expect(state()).toEqual(["|false", "|false", "|false", "|false", "|false"]);
    act(() => {
      if (pending) PendingNavigation.wait(pending);
    });
    expect(state()).toEqual(["wait|true", "|false", "wait|true", "|false", "|false"]);

    act(() => {
      if (pending) PendingNavigation.end(pending);
    });
    expect(state()).toEqual(["|false", "|false", "|false", "|false", "|false"]);
    unmount();
  });
});

describe("CsrLink", () => {
  beforeAll(() => {
    router.init({ type: "csr", lang: "en", router: fakeRouter });
    originalOpen = window.open;
    window.open = (url, target, features) => {
      opens.push([String(url), target, features]);
      return null;
    };
  });
  afterAll(() => {
    window.open = originalOpen;
  });

  for (const href of ["HTTPS://example.com/x", "//example.com/x"]) {
    test(`opens ${JSON.stringify(href)} through window.open as an absolute URL, not the router`, () => {
      opens.length = 0;
      pushes.length = 0;
      const { container, unmount } = mount(<CsrLink href={href}>{href}</CsrLink>);
      click(container.querySelector("a"));
      const target = new URL(href, window.location.href).href;
      expect(target.startsWith("http")).toBe(true);
      expect(opens).toEqual([[target, "_blank", "noopener,noreferrer"]]);
      expect(pushes).toEqual([]);
      unmount();
    });
  }

  test("opens https:example.com/x through window.open, not the router", () => {
    opens.length = 0;
    pushes.length = 0;
    const { container, unmount } = mount(<CsrLink href="https:example.com/x">docs</CsrLink>);
    click(container.querySelector("a"));
    const target = new URL("https:example.com/x", window.location.href).href;
    expect(target.startsWith("http")).toBe(true);
    expect(opens).toEqual([[target, "_blank", "noopener,noreferrer"]]);
    expect(pushes).toEqual([]);
    unmount();
  });

  test("routes a script href in-app instead of opening it", () => {
    opens.length = 0;
    pushes.length = 0;
    const { container, unmount } = mount(<CsrLink href="javascript:alert(1)">script</CsrLink>);
    click(container.querySelector("a"));
    expect(opens).toEqual([]);
    expect(pushes).toEqual(["/enjavascript:alert(1)"]);
    unmount();
  });

  const addressesOf = () => {
    const { container, unmount } = mount(
      <>
        <CsrLink href="/faq?q=1#top">faq</CsrLink>
        <CsrLink href="#usage">usage</CsrLink>
        <CsrLink href="https://example.com/x">docs</CsrLink>
      </>,
    );
    const links = [...container.querySelectorAll("a")];
    const attributes = ["href", "data-href", "role", "tabindex"].map((name) =>
      links.map((link) => link.getAttribute(name)),
    );
    unmount();
    return attributes;
  };
  const paths = ["/en/faq?q=1#top", "#usage", "https://example.com/x"];
  const [, , external] = paths;
  const none = [null, null, null];

  test("has the address its press shows, beside the path the in-page agent reads", () => {
    act(() => clientModule.ShellState.set({ pathname: "/en/docs" }));
    expect(addressesOf()).toEqual([["/en/faq?q=1#top", "/en/docs#usage", external], paths, none, none]);
    Object.assign(globalThis, { __AKAN_MOUNT__: "/apps/shop" });
    expect(addressesOf()[0]).toEqual(["/apps/shop/en/faq?q=1#top", "/apps/shop/en/docs#usage", external]);
    Object.assign(globalThis, { __AKAN_MOUNT__: "" });
    const originalHref = window.location.href;
    window.location.assign("http://page.test/en?csr=true&akanMobileTarget=shop&tab=2");
    try {
      const params = "csr=true&akanMobileTarget=shop";
      expect(addressesOf()[0]).toEqual([`/en/faq?q=1&${params}#top`, `/en/docs?${params}&tab=2#usage`, external]);
    } finally {
      window.location.assign(originalHref);
    }
  });

  test("a press on a section keeps the query the page is on", () => {
    const originalHref = window.location.href;
    window.location.assign("http://page.test/en/docs?tab=2#intro");
    pushes.length = 0;
    try {
      const { container, unmount } = mount(<CsrLink href="#usage">usage</CsrLink>);
      click(container.querySelector("a"));
      expect(pushes).toEqual(["/en/docs?tab=2#usage"]);
      unmount();
    } finally {
      window.location.assign(originalHref);
    }
  });

  test("leaves a click for another tab to the browser, and keeps a plain one from it", () => {
    pushes.length = 0;
    const { container, unmount } = mount(<CsrLink href="/faq">faq</CsrLink>);
    const press = (init: MouseEventInit) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      container.querySelector("a")?.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const forAnotherTab = [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }];
    expect(forAnotherTab.map(press)).toEqual([false, false, false, false, false]);
    expect(pushes).toEqual([]);
    expect(press({})).toBe(true);
    expect(pushes).toEqual(["/en/faq"]);
    unmount();
  });

  const shells = { "a phone shell": { __AKAN_NATIVE__: { platform: "ios" } }, "an MCP view": { __AKAN_EMBED__: {} } };
  for (const [name, mark] of Object.entries(shells)) {
    test(`has no address in ${name}, where Tab, Enter and every click take it`, () => {
      pushes.length = 0;
      Object.assign(globalThis, mark);
      try {
        expect(addressesOf()).toEqual([none, paths, ["link", "link", "link"], ["0", "0", "0"]]);
        const { container, unmount } = mount(
          <CsrLink href="/faq" onKeyDown={(event) => event.altKey && event.preventDefault()}>
            faq <button type="button">pin</button>
          </CsrLink>,
        );
        const link = container.querySelector("a");
        const key = (target: Element | null | undefined, init: KeyboardEventInit) =>
          target?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
        key(link, { key: " " });
        key(link, { key: "Enter", altKey: true });
        key(link?.querySelector("button"), { key: "Enter" });
        expect(pushes).toEqual([]);
        key(link, { key: "Enter" });
        link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }));
        expect(pushes).toEqual(["/en/faq", "/en/faq"]);
        unmount();
      } finally {
        for (const key of Object.keys(mark)) Reflect.deleteProperty(globalThis, key);
      }
    });
  }

  test("routes an in-app path through the router", () => {
    opens.length = 0;
    pushes.length = 0;
    const { container, unmount } = mount(<CsrLink href="/faq">faq</CsrLink>);
    click(container.querySelector("a"));
    expect(pushes).toEqual(["/en/faq"]);
    expect(opens).toEqual([]);
    unmount();
  });

  test("resolves an external href against document.baseURI, honoring a <base> element", () => {
    opens.length = 0;
    pushes.length = 0;
    const originalHref = window.location.href;
    window.location.assign("http://page.test/cur");
    const base = document.createElement("base");
    base.setAttribute("href", "https://docs.example/base/");
    document.head.appendChild(base);
    try {
      const { container, unmount } = mount(<CsrLink href="http:example.com/x">docs</CsrLink>);
      click(container.querySelector("a"));
      expect(opens).toEqual([["http://example.com/x", "_blank", "noopener,noreferrer"]]);
      expect(pushes).toEqual([]);
      unmount();
    } finally {
      base.remove();
      window.location.assign(originalHref);
    }
  });

  test("a link a loading navigation would light carries pendingClassName and data-pending until it ends", () => {
    const { container, unmount } = mount(
      <>
        <CsrLink href="/chat" pendingClassName="wait">
          chat
        </CsrLink>
        <CsrLink href="/chat" pendingClassName="wait" activeExact>
          chat home
        </CsrLink>
        <CsrLink href="/chat/c">c</CsrLink>
        <CsrLink href="https://example.com/chat" pendingClassName="wait">
          external
        </CsrLink>
      </>,
    );
    const anchors = [...container.querySelectorAll("a")];
    const state = () =>
      anchors.map((anchor) => `${anchor.classList.contains("wait")}|${anchor.hasAttribute("data-pending")}`);

    let pending: ReturnType<typeof PendingNavigation.begin> | undefined;
    act(() => {
      pending = PendingNavigation.begin("http://localhost/en/chat/b");
      PendingNavigation.wait(pending);
    });
    expect(state()).toEqual(["true|true", "false|false", "false|false", "false|false"]);

    act(() => {
      if (pending) PendingNavigation.end(pending);
    });
    expect(state()).toEqual(["false|false", "false|false", "false|false", "false|false"]);
    unmount();
  });

  test("routes a hostless network path in-app instead of throwing", () => {
    opens.length = 0;
    pushes.length = 0;
    const { container, unmount } = mount(<CsrLink href="//">hostless</CsrLink>);
    expect(() => click(container.querySelector("a"))).not.toThrow();
    expect(pushes).toEqual(["/en//"]);
    expect(opens).toEqual([]);
    unmount();
  });
});

describe("a press inside a link that is not the link's", () => {
  const take = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const links = { CsrLink: () => CsrLink, SsrLink: () => SsrLink };
  for (const [name, linkOf] of Object.entries(links)) {
    const pressIn = (inner: ReactNode, init: MouseEventInit = {}, href = "/faq") => {
      pushes.length = 0;
      const { unmount } = mount(createElement(linkOf(), { href }, inner));
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      document.querySelector("[data-press]")?.dispatchEvent(event);
      unmount();
      return { isKept: event.defaultPrevented, pushes: [...pushes] };
    };
    const quiet = (
      <button type="button" data-press="" onClick={() => undefined}>
        pin
      </button>
    );

    test(`${name} opens nothing for a click a control stops, with a modifier either`, () => {
      const button = (
        <button type="button" data-press="" onClick={take}>
          pin
        </button>
      );
      const wrapper = (
        <div onClick={take}>
          <span data-press="">edit</span>
        </div>
      );
      for (const inner of [button, wrapper])
        for (const href of ["/faq", "#usage", "https://example.com/x"])
          for (const init of [{}, { metaKey: true }])
            expect(pressIn(inner, init, href)).toEqual({ isKept: true, pushes: [] });
    });

    test(`${name} takes a click nobody stops, and leaves a modified one to the browser`, () => {
      expect(pressIn(quiet)).toEqual({ isKept: true, pushes: ["/en/faq"] });
      expect(pressIn(quiet, { metaKey: true })).toEqual({ isKept: false, pushes: [] });
    });

    test(`${name} leaves a stopped click to a control the browser acts for`, () => {
      const acting = [
        <input key="tick" type="checkbox" data-press="" onClick={take} />,
        <label key="label" data-press="" onClick={take}>
          label
        </label>,
      ];
      for (const inner of acting) expect(pressIn(inner)).toEqual({ isKept: false, pushes: [] });
    });

    test(`${name} takes no click in a dialog that was opened from it`, () => {
      expect(pressIn(createPortal(quiet, document.body))).toEqual({ isKept: false, pushes: [] });
    });
  }
});

describe("Link", () => {
  test("a disabled link renders a div that keeps the caller's attributes and none of the link-only props", () => {
    const originalError = console.error;
    const errors = mock(() => undefined);
    console.error = errors;
    try {
      const { container, unmount } = mount(
        <Link
          disabled
          href="/docs"
          className="c"
          aria-label="Docs"
          scrollToTop
          replace
          activeClassName="a"
          activeExact
          pendingClassName="p"
          prefetch="viewport"
        >
          Docs
        </Link>,
      );
      const div = container.querySelector("div");
      expect(div?.getAttributeNames().sort()).toEqual(["aria-label", "class"]);
      expect(errors).not.toHaveBeenCalled();
      unmount();
    } finally {
      console.error = originalError;
    }
  });
});

describe("SsrLink prefetch", () => {
  beforeAll(() => {
    router.init({ type: "ssr", side: "client", lang: "en", router: fakeRouter });
  });
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  //? Kept across tests: the links share one observer, made by the first viewport link.
  const observed: Array<(entries: Array<{ isIntersecting: boolean; target: Element }>) => void> = [];
  const targets: Element[] = [];
  const FakeIntersectionObserver = class {
    constructor(callback: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void) {
      observed.push(callback);
    }
    observe(target: Element) {
      targets.push(target);
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  const hover = (anchor: HTMLAnchorElement | null) =>
    act(() => {
      anchor?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    });
  const tab = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Tab" }));
  const inProduction = async (run: () => Promise<void>) => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    prefetches.length = 0;
    try {
      await run();
    } finally {
      process.env.NODE_ENV = previous;
    }
  };

  test("loads the page once the pointer rests on the link, under the path a click would push", () =>
    inProduction(async () => {
      const onPointerEnter = mock(() => undefined);
      const { container, unmount } = mount(
        <SsrLink href="/docs" onPointerEnter={onPointerEnter}>
          Docs
        </SsrLink>,
      );
      hover(container.querySelector("a"));
      expect(prefetches).toEqual([]);
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual(["/en/docs"]);
      expect(onPointerEnter).toHaveBeenCalledTimes(1);
      unmount();
    }));

  test("asks nothing when the pointer leaves before resting", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/docs">Docs</SsrLink>);
      const anchor = container.querySelector("a");
      hover(anchor);
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
      });
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual([]);
      unmount();
    }));

  test("asks nothing when the link is pressed before the pointer rests", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/docs">Docs</SsrLink>);
      const anchor = container.querySelector("a");
      hover(anchor);
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      });
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual([]);
      unmount();
    }));

  test("loads the page once the link has held keyboard focus a moment, and not when focus moves on first", () =>
    inProduction(async () => {
      const { container, unmount } = mount(
        <>
          <SsrLink href="/guide">Guide</SsrLink>
          <SsrLink href="/passed">Passed</SsrLink>
        </>,
      );
      const [guide, passed] = container.querySelectorAll("a");
      act(() => {
        tab();
        passed?.focus();
      });
      act(() => passed?.blur());
      act(() => {
        tab();
        guide?.focus();
      });
      expect(prefetches).toEqual([]);
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual(["/en/guide"]);
      unmount();
    }));

  test("takes the focus a press gives the link for no keyboard intent, mouse or touch", () =>
    inProduction(async () => {
      const { container, unmount } = mount(
        <>
          <SsrLink href="/clicked">Clicked</SsrLink>
          <SsrLink href="/tapped">Tapped</SsrLink>
        </>,
      );
      const [clicked, tapped] = container.querySelectorAll("a");
      hover(clicked);
      act(() => {
        clicked?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
        clicked?.focus();
      });
      act(() => {
        tapped?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
        tapped?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
        tapped?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "touch" }));
        tapped?.focus();
      });
      await act(async () => {
        await sleep(100);
      });
      expect(prefetches).toEqual([]);

      act(() => tapped?.blur());
      act(() => {
        tab();
        tapped?.focus();
      });
      await act(async () => {
        await sleep(100);
      });
      expect(prefetches).toEqual(["/en/tapped"]);
      unmount();
    }));

  test("reads a Tab onto a link as intent after a touch there turned into a scroll", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/scrolled">Scrolled</SsrLink>);
      const anchor = container.querySelector("a");
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
        anchor?.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
        anchor?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "touch" }));
      });
      act(() => {
        tab();
        anchor?.focus();
      });
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual(["/en/scrolled"]);
      unmount();
    }));

  test("reads a Tab onto a link as intent after a press that never focused it, as in Safari", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/pressed">Pressed</SsrLink>);
      const anchor = container.querySelector("a");
      hover(anchor);
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
        anchor?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
      });
      await act(async () => {
        await sleep(100);
      });
      expect(prefetches).toEqual([]);

      act(() => {
        tab();
        anchor?.focus();
      });
      await act(async () => {
        await sleep(100);
      });
      expect(prefetches).toEqual(["/en/pressed"]);
      unmount();
    }));

  test("takes the focus a pen tap gives the link for no keyboard intent, though the pen left as it lifted", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/penned">Penned</SsrLink>);
      const anchor = container.querySelector("a");
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "pen" }));
        anchor?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "pen" }));
        anchor?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "pen" }));
        anchor?.focus();
      });
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual([]);
      unmount();
    }));

  test("leaves a touch to the click", () =>
    inProduction(async () => {
      const { container, unmount } = mount(<SsrLink href="/docs">Docs</SsrLink>);
      const anchor = container.querySelector("a");
      act(() => {
        anchor?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
        anchor?.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
      });
      await act(async () => {
        await sleep(100);
      });

      expect(prefetches).toEqual([]);
      unmount();
    }));

  test("loads a viewport link once it shows, behind every link pointed at", () =>
    inProduction(async () => {
      const previous = globalThis.IntersectionObserver;
      globalThis.IntersectionObserver = FakeIntersectionObserver;
      try {
        const { unmount } = mount(
          <SsrLink href="/far" prefetch="viewport">
            Far
          </SsrLink>,
        );
        act(() => observed[0]?.([{ isIntersecting: true, target: targets.at(-1) as Element }]));

        expect(prefetches).toEqual(["/en/far low"]);
        unmount();
      } finally {
        globalThis.IntersectionObserver = previous;
      }
    }));

  test("withdraws a viewport link as it leaves the view, and asks again when it comes back", () =>
    inProduction(async () => {
      const previous = globalThis.IntersectionObserver;
      globalThis.IntersectionObserver = FakeIntersectionObserver;
      withdrawals.length = 0;
      try {
        const { unmount } = mount(
          <SsrLink href="/scrolled" prefetch="viewport">
            Scrolled
          </SsrLink>,
        );
        const notify = observed[0];
        const target = targets.at(-1);
        if (!notify || !target) throw new Error("the link was never observed");
        act(() => notify([{ isIntersecting: true, target }]));
        act(() => notify([{ isIntersecting: false, target }]));
        act(() => notify([{ isIntersecting: true, target }]));

        expect(prefetches).toEqual(["/en/scrolled low", "/en/scrolled low"]);
        expect(withdrawals).toEqual(["/en/scrolled low"]);
        unmount();
        expect(withdrawals).toEqual(["/en/scrolled low", "/en/scrolled low"]);
      } finally {
        globalThis.IntersectionObserver = previous;
      }
    }));

  test("loads nothing with prefetch={false}, for an external href, or outside production", async () => {
    await inProduction(async () => {
      const { container, unmount } = mount(
        <>
          <SsrLink href="/a" prefetch={false}>
            A
          </SsrLink>
          <SsrLink href="https://example.com/x">X</SsrLink>
        </>,
      );
      for (const anchor of container.querySelectorAll("a")) hover(anchor);
      await act(async () => {
        await sleep(100);
      });
      expect(prefetches).toEqual([]);
      unmount();
    });
    const { container, unmount } = mount(<SsrLink href="/b">B</SsrLink>);
    hover(container.querySelector("a"));
    await act(async () => {
      await sleep(100);
    });

    expect(prefetches).toEqual([]);
    unmount();
  });

  test("a CSR link asks for its page as a server-rendered one does, and hands its other props to the anchor", () =>
    inProduction(async () => {
      router.init({ type: "csr", lang: "en", router: fakeRouter });
      try {
        const onPointerEnter = mock(() => undefined);
        const { container, unmount } = mount(
          <>
            <CsrLink href="/docs" onPointerEnter={onPointerEnter} aria-label="docs">
              Docs
            </CsrLink>
            <CsrLink href="/quiet" prefetch={false}>
              Quiet
            </CsrLink>
          </>,
        );
        for (const anchor of container.querySelectorAll("a")) hover(anchor);
        await act(async () => {
          await sleep(100);
        });

        expect(prefetches).toEqual(["/en/docs"]);
        expect(onPointerEnter).toHaveBeenCalledTimes(1);
        expect(container.querySelector("a")?.getAttribute("aria-label")).toBe("docs");
        unmount();
      } finally {
        router.init({ type: "ssr", side: "client", lang: "en", router: fakeRouter });
      }
    }));
});
