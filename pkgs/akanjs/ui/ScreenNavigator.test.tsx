import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { mountAsync, pressKey, setTestEnv } from "./testHelpers.fixture";

let ScreenNavigator: typeof import("./ScreenNavigator").ScreenNavigator;

beforeAll(async () => {
  setTestEnv("screennavigatortest");
  ({ ScreenNavigator } = await import("./ScreenNavigator"));
});

const VIEWPORT = 300;

const springTo = async (done: () => boolean) => {
  for (let elapsed = 0; !done(); elapsed += 16) {
    if (elapsed >= 3000) throw new Error(`the spring never came there: ${done}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 16));
    });
  }
};

const percentOf = (track: HTMLElement) => Number(/translate3d\((-?[\d.]+)%/.exec(track.style.transform)?.[1] ?? 0);
const screenAt = (index: number, total: number) => (-100 * index) / total;

const mountNavigator = async (menus: string[]) => {
  const mounted = await mountAsync(
    <ScreenNavigator menus={menus}>
      {menus.map((menu) => (
        <ScreenNavigator.Screen key={menu}>
          <ScreenNavigator.NavbarItem menu={menu}>{`tab-${menu}`}</ScreenNavigator.NavbarItem>
        </ScreenNavigator.Screen>
      ))}
    </ScreenNavigator>,
  );
  const track = mounted.container.querySelector<HTMLElement>(".flex");
  if (!track) throw new Error("navigator did not render");
  Object.defineProperty(track, "clientWidth", { value: VIEWPORT * menus.length });
  const tab = (menu: string) => {
    const node = [...track.querySelectorAll<HTMLElement>("div")].findLast((div) => div.textContent === `tab-${menu}`);
    if (!node) throw new Error(`no tab ${menu}`);
    return node;
  };
  return { ...mounted, track, tab };
};

describe("ScreenNavigator", () => {
  test("two menus keep a double-width track of half-width screens", async () => {
    const { track, unmount } = await mountNavigator(["a", "b"]);
    expect(track.style.width).toBe("200%");
    expect([...track.children].map((screen) => (screen as HTMLElement).style.width)).toEqual(["50%", "50%"]);
    unmount();
  });

  test("three menus size each screen to a third and slide the track one viewport per menu", async () => {
    const { track, tab, unmount } = await mountNavigator(["a", "b", "c"]);
    expect(track.style.width).toBe("300%");
    expect((track.children[0] as HTMLElement).style.width).toBe(`${100 / 3}%`);

    act(() => tab("c").click());
    await springTo(() => percentOf(track) === screenAt(2, 3));
    expect(percentOf(track)).toBe(screenAt(2, 3));
    expect(tab("c").className).toContain("opacity-100");

    act(() => tab("b").click());
    await springTo(() => percentOf(track) === screenAt(1, 3));
    expect(percentOf(track)).toBe(screenAt(1, 3));
    expect(tab("b").className).toContain("opacity-100");
    unmount();
  });

  test("only the screen shown takes the focus, and a tab holding no button is one itself", async () => {
    const { track, tab, unmount } = await mountNavigator(["a", "b"]);
    const inert = () => [...track.children].map((screen) => screen.hasAttribute("inert"));
    expect(inert()).toEqual([false, true]);

    expect(tab("b").getAttribute("role")).toBe("button");
    pressKey(tab("b"), "Enter");
    await springTo(() => percentOf(track) === screenAt(1, 2));
    expect(inert()).toEqual([true, false]);
    expect(tab("b").getAttribute("aria-current")).toBe("true");
    unmount();
  });

  test("a swipe goes on from the screen a tab went to", async () => {
    const { track, tab, unmount } = await mountNavigator(["a", "b", "c"]);
    act(() => tab("b").click());
    await springTo(() => percentOf(track) === screenAt(1, 3));
    const pointer = (type: string, clientX: number) =>
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        pointerType: "touch",
        buttons: type === "pointerup" ? 0 : 1,
        clientX,
        clientY: 0,
      });
    await act(async () => {
      track.dispatchEvent(pointer("pointerdown", 280));
      for (let x = 260; x >= 40; x -= 20) track.dispatchEvent(pointer("pointermove", x));
      track.dispatchEvent(pointer("pointerup", 40));
    });
    await springTo(() => percentOf(track) === screenAt(2, 3));
    expect(percentOf(track)).toBe(screenAt(2, 3));
    unmount();
  });
});
