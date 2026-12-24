import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { MenuItem, MenuProps } from "./Menu";
import { byRole, itemFixtureOf, l, mount, pressKey, setTestEnv } from "./testHelpers.fixture";

let Menu: typeof import("./Menu").DefaultMenu;
let st: typeof import("akanjs/store").st;

const itemWidth = 100;
let menuWidth = 1000;

const items: MenuItem[] = [
  { key: "home", label: "Home" },
  {
    key: "orders",
    label: "Orders",
    children: [
      { key: "open", label: "Open" },
      { key: "done", label: "Done" },
    ],
  },
  { key: "settings", label: "Settings", icon: <i data-icon="gear" /> },
];

beforeAll(async () => {
  setTestEnv("menutest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  const { storeMaker } = await itemFixtureOf("menuTestItem");
  storeMaker({ root: "menuRoot" })();
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return { width: this.id === "menu" ? menuWidth : itemWidth } as DOMRect;
  };
  ({ st } = await import("akanjs/store"));
  ({ DefaultMenu: Menu } = await import("./Menu"));
});

const render = (props: Partial<MenuProps> = {}) => {
  menuWidth = 1000;
  return mount(<Menu items={items} {...props} />);
};

const fire = (node: Element | null | undefined, type: "click" | "mouseover" | "mouseout") => {
  if (!node) throw new Error("No element to dispatch on");
  act(() => {
    node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  });
};

const rows = (container: HTMLElement) => [...container.querySelectorAll<HTMLLIElement>("ul > li")];
const row = (container: HTMLElement, key: string) => container.querySelector(`li#${key}`);
const textIn = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll("div")].find((node) => node.textContent === text && !node.children.length);

describe("Menu with a keyboard", () => {
  test("a row opens its submenu and a pick inside is reported, with the focus back on the row", () => {
    const onClick = mock((_: MenuItem) => undefined);
    const { unmount } = render({ onClick, defaultSelectedKeys: ["home"] });
    expect(byRole("button", "Home").getAttribute("aria-current")).toBe("true");
    const orders = byRole("button", "Orders");
    pressKey(orders, "Enter");
    expect(orders.getAttribute("aria-expanded")).toBe("true");
    pressKey(byRole("button", "Done"), " ");
    expect(onClick.mock.calls.map(([item]) => item.key)).toEqual(["done"]);
    expect(orders.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(orders);
    unmount();
  });

  test("what only hovering opened opens for the focus of a key too, and closes as the focus leaves", () => {
    const { unmount } = render({ mode: "horizontal" });
    const orders = byRole("button", "Orders");
    act(() => orders.focus());
    byRole("button", "Open");
    act(() => byRole("button", "Settings").focus());
    expect(orders.getAttribute("aria-expanded")).toBe("false");
    unmount();
  });
});

describe("Menu inline", () => {
  test("opens a parent's submenu without reporting it, and reports the child picked from it once", () => {
    const onClick = mock((_: MenuItem) => undefined);
    const { container, unmount } = render({ onClick });
    expect(container.textContent).not.toContain("Open");

    fire(row(container, "orders"), "click");
    expect(onClick).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Open");
    expect(row(container, "orders")?.querySelector("svg")?.getAttribute("class")).toContain("rotate-180");

    fire(textIn(container, "Open"), "click");
    expect(onClick.mock.calls.map(([item]) => item.key)).toEqual(["open"]);
    expect(container.textContent).not.toContain("Open");
    unmount();
  });

  test("closes the submenu on a second click on its parent", () => {
    const { container, unmount } = render();
    fire(row(container, "orders"), "click");
    fire(row(container, "orders"), "click");
    expect(container.textContent).not.toContain("Open");
    unmount();
  });

  test("marks the clicked row current, starting from the default one", () => {
    const onClick = mock((_: MenuItem) => undefined);
    const { container, unmount } = render({ onClick, defaultSelectedKeys: ["home"] });
    expect(row(container, "home")?.className).toContain("border-b-2");

    fire(row(container, "settings"), "click");
    expect(onClick.mock.lastCall?.[0].key).toBe("settings");
    expect(row(container, "settings")?.className).toContain("border-b-2");
    expect(row(container, "home")?.className).not.toContain("border-b-2");
    unmount();
  });

  test("keeps the controlled selection over a click", () => {
    const { container, unmount } = render({ selectedKeys: ["home"], activeStyle: "active" });
    fire(row(container, "settings"), "click");
    expect(row(container, "home")?.className).toContain("bg-border");
    expect(row(container, "settings")?.className).not.toContain("bg-border");
    unmount();
  });

  test("draws icons, hides labels when collapsed, and lets renderItem draw the body", () => {
    const collapsed = render({ inlineCollapsed: true });
    expect(collapsed.container.querySelector("[data-icon=gear]")).not.toBeNull();
    expect(collapsed.container.textContent).toBe("");
    collapsed.unmount();

    const custom = render({
      selectedKeys: ["home"],
      renderItem: (item, active) => <b>{`${item.key}:${active}`}</b>,
    });
    expect([...custom.container.querySelectorAll("b")].map((node) => node.textContent)).toEqual([
      "home:true",
      "orders:false",
      "settings:false",
    ]);
    custom.unmount();
  });
});

describe("Menu horizontal", () => {
  test("opens a submenu on hover and closes it on leave", () => {
    const onClick = mock((_: MenuItem) => undefined);
    const { container, unmount } = render({ mode: "horizontal", onClick });
    fire(row(container, "orders"), "mouseover");
    expect(container.textContent).toContain("Done");

    fire(row(container, "orders"), "mouseout");
    expect(container.textContent).not.toContain("Done");

    fire(row(container, "orders"), "click");
    expect(onClick.mock.lastCall?.[0].key).toBe("orders");
    unmount();
  });

  test("moves what does not fit, and the item before it, behind an ellipsis as the window narrows", () => {
    const onClick = mock((_: MenuItem) => undefined);
    const { container, unmount } = render({ mode: "horizontal", onClick });
    expect(rows(container).map((node) => node.id)).toEqual(["home", "orders", "settings"]);

    menuWidth = 250;
    act(() => {
      st.set({ innerWidth: 250 } as never);
    });
    expect(rows(container).map((node) => node.id)).toEqual(["home", ""]);

    const ellipsis = rows(container)[1];
    fire(ellipsis, "mouseover");
    expect(ellipsis.textContent).toBe("OrdersSettings");

    const orders = textIn(container, "Orders") ?? ellipsis.querySelector("div > div:last-child > div");
    fire(orders, "mouseover");
    expect(ellipsis.textContent).toContain("Done");
    fire(textIn(container, "Done"), "click");
    expect(onClick.mock.calls.map(([item]) => item.key)).toEqual(["done"]);
    expect(ellipsis.textContent).not.toContain("Done");

    fire(ellipsis, "mouseout");
    expect(ellipsis.textContent).toBe("");

    menuWidth = 1000;
    act(() => {
      st.set({ innerWidth: 1000 } as never);
    });
    expect(rows(container).map((node) => node.id)).toEqual(["home", "orders", "settings"]);
    unmount();
  });
});
