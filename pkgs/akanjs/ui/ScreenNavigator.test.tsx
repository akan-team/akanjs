import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { mountAsync, setTestEnv } from "./testHelpers.fixture";

let ScreenNavigator: typeof import("./ScreenNavigator").ScreenNavigator;

beforeAll(async () => {
  setTestEnv("screennavigatortest");
  ({ ScreenNavigator } = await import("./ScreenNavigator"));
});

const VIEWPORT = 300;

const springTo = async (done: () => boolean) => {
  for (let elapsed = 0; elapsed < 3000 && !done(); elapsed += 16)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 16));
    });
};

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
    await springTo(() => track.style.transform.includes(`-${VIEWPORT * 2}px`));
    expect(track.style.transform).toContain(`translate3d(-${VIEWPORT * 2}px`);
    expect(tab("c").className).toContain("opacity-100");

    act(() => tab("b").click());
    await springTo(() => track.style.transform.includes(`-${VIEWPORT}px,`));
    expect(track.style.transform).toContain(`translate3d(-${VIEWPORT}px,`);
    expect(tab("b").className).toContain("opacity-100");
    unmount();
  });
});
