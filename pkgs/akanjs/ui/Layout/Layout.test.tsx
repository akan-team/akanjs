import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let Layout: typeof import("./index").Layout;

beforeAll(async () => {
  setTestEnv("layouttest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  ({ Layout } = await import("./index"));
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
});

const renderToText = async (node: ReactNode) => new Response(await renderToReadableStream(node)).text();

describe("Layout chrome on the server", () => {
  test("the navbar is in the server HTML, in its slot's box, with its title and side slots", async () => {
    const html = await renderToText(
      <Layout.Navbar title="Ticket" left={<i>L</i>} right={<b>R</b>} back backFallback="/org">
        <span>extra</span>
      </Layout.Navbar>,
    );

    expect(html).toContain('data-akan-frame-fallback="topInset"');
    //? Below the safe area, moved down by the keyboard's pan on iOS, and clipped when its inset is 0 at a breakpoint.
    expect(html).toContain("top:calc(var(--akan-top-safe-area) + var(--akan-viewport-offset-top, 0px))");
    expect(html).toContain(
      'data-akan-frame-fallback="topInset" class="fixed inset-x-0 isolate overflow-hidden bg-background z-10',
    );
    expect(html).toContain(">Ticket</div>");
    expect(html).toContain("<i>L</i>");
    expect(html).toContain("<b>R</b>");
    expect(html).toContain("<span>extra</span>");
    expect(html).toContain('data-akan-frame-fallback="topLeftAction"');
    expect(html).toContain('<button type="button"');
    expect(html).toContain('<span class="sr-only">base.goBack</span></button>');
  });

  test("the icon that goes back follows the width the transition does, by CSS, in the server HTML too", async () => {
    const { pathContext, resolvePageState } = await import("akanjs/client");
    const navbarOf = async (transition: PageConfig["transition"]) => {
      const deviceSafeArea = { top: 0, bottom: 0 };
      const pageState = resolvePageState({
        configChain: [{ transition }],
        path: "/a",
        platform: "web",
        deviceSafeArea,
      });
      const location = { pathRoute: { path: "/a", pageState } };
      return renderToText(
        <pathContext.Provider value={{ location } as never}>
          <Layout.Navbar title="Ticket" back />
        </pathContext.Provider>,
      );
    };
    const svgClasses = (html: string) => [...html.matchAll(/<svg[^>]*?class="([^"]*)"/g)].map((found) => found[1]);

    expect(svgClasses(await navbarOf({ base: "bottomUp", md: "none", xl: "fade" }))).toEqual([
      "block sm:block md:hidden lg:hidden xl:block 2xl:block",
      "hidden sm:hidden md:block lg:block xl:hidden 2xl:hidden",
    ]);
    expect((await navbarOf("stack")).match(/<svg/g)).toHaveLength(1);
  });

  test("bottom chrome is in the server HTML above the bottom safe area", async () => {
    const html = await renderToText(
      <>
        <Layout.BottomInset>
          <p>composer</p>
        </Layout.BottomInset>
        <Layout.BottomInset keyboardSticky>
          <p>sticky</p>
        </Layout.BottomInset>
      </>,
    );

    expect(html).toContain('data-akan-frame-fallback="bottomInset"');
    expect(html).toContain('data-akan-frame-fallback="keyboardInset"');
    expect(html).toContain("bottom:var(--akan-bottom-safe-area)");
    expect(html).toContain("<p>composer</p>");
    expect(html).toContain("<p>sticky</p>");
  });

  test("once mounted, the chrome moves into the frame's slot, empties its server box, and leaves with it", () => {
    const slot = document.createElement("div");
    slot.id = "topInsetContent";
    document.body.appendChild(slot);
    const { container, unmount } = mount(<Layout.Navbar title="Ticket" />);

    expect(slot.textContent).toBe("Ticket");
    expect(container.querySelector("[data-akan-frame-fallback]")?.childElementCount).toBe(0);
    unmount();
    expect(slot.textContent).toBe("");
    slot.remove();
  });
});

describe("Layout.BottomTab", () => {
  test("lights a tab by segment, exactly or over extra paths, marks it the current page, and keeps badges under renderTab", async () => {
    const { st } = await import("akanjs/store");
    const { registerClientRuntime } = await import("akanjs/client");
    registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l: (key: string) => key }) } as never);
    const render = async (pathname: string, renderTab?: (tab: { name: ReactNode }) => ReactNode) => {
      st.set({ pathname } as never);
      const { container, unmount } = await mount(
        <Layout.BottomTab
          tabs={[
            { name: "Home", icon: <i />, href: "/org/1", exact: true },
            { name: "Tasks", icon: <i />, href: "/org/1/tasks", notiCount: 3 },
            { name: "More", icon: <i />, href: "/org/1/more", match: ["/org/1/members", "/org/1/billing"] },
          ]}
          renderTab={renderTab ? (tab) => renderTab(tab) : undefined}
        />,
      );
      const html = container.innerHTML;
      unmount();
      return html;
    };
    const current = (html: string) => {
      const tag = html.match(/<a\b[^>]*>/g)?.find((anchor) => anchor.includes('aria-current="page"'));
      return tag ? (/href="([^"]+)"/.exec(tag)?.[1] ?? null) : null;
    };

    expect(current(await render("/en/org/1"))).toBe("/en/org/1");
    expect(current(await render("/en/org/1/tasks/42"))).toBe("/en/org/1/tasks");
    expect(current(await render("/en/org/1/billing/plan"))).toBe("/en/org/1/more");
    expect(current(await render("/en/org/12"))).toBeNull();
    const custom = await render("/en/org/1/tasks", (tab) => <b>{tab.name}</b>);
    expect(custom).toContain("<b>Tasks</b>");
    expect(custom).toContain(">3</span>");
  });

  test("is a named navigation landmark, and takes each tab's drawing as nodes a server component can pass", async () => {
    const { st } = await import("akanjs/store");
    st.set({ pathname: "/en/org/1/tasks" } as never);
    const { container, unmount } = await mount(
      <Layout.BottomTab
        label="Sections"
        tabs={[
          { name: "Home", href: "/org/1", exact: true, content: <u>home</u> },
          { name: "Tasks", href: "/org/1/tasks", notiCount: 2, content: <u>tasks</u>, activeContent: <s>tasks</s> },
        ]}
      />,
    );
    const html = container.innerHTML;
    unmount();

    expect(html).toContain('<nav aria-label="Sections"');
    expect(html).toContain("<u>home</u>");
    expect(html).toContain("<s>tasks</s>");
    expect(html).not.toContain("<u>tasks</u>");
    expect(html).toContain(">2</span>");
  });
});
