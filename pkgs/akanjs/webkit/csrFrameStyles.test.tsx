import { describe, expect, test } from "bun:test";
import type { PageState, UseCsrTransition } from "akanjs/client";
import { transitionsOf, valueOf } from "./csrTransitions.fixture";

const page: Partial<PageState> = { topInset: 56, bottomInset: 60, topSafeArea: 20, bottomSafeArea: 10 };
const under: Partial<PageState> = { topInset: 48, bottomInset: 0, topSafeArea: 30, bottomSafeArea: 34 };

const read = (style: object | undefined, keys: string[]) => keys.map((key) => valueOf(style, key));
const box = (style: object | undefined) => read(style, ["top", "height"]);
const halfway = (transition: UseCsrTransition) => {
  const [from = 0, to = 0] = transition.transUnitRange;
  transition.transUnit.set((from + to) / 2);
  return transition;
};

describe("the frame around two pages, halfway between them", () => {
  test("has its safe areas and insets halfway from one page's to the other's, whatever moves the pages", () => {
    const { styles, unmount } = transitionsOf(page, under);
    for (const kind of ["fade", "scaleOut", "stack", "bottomUp"] as const) {
      const frame = halfway(styles[kind]);
      expect(valueOf(frame.topSafeArea?.containerStyle, "height")).toBe(25);
      expect(box(frame.bottomSafeArea?.containerStyle)).toEqual([778, 22]);
      expect(box(frame.topInset?.containerStyle)).toEqual([25, 52]);
      expect(box(frame.bottomInset?.containerStyle)).toEqual([748, 30]);
    }
    const still = halfway(styles.none);
    expect(box(still.topInset?.containerStyle)).toEqual([20, 56]);
    expect(box(still.bottomInset?.containerStyle)).toEqual([730, 60]);
    unmount();
  });

  test("moves the two pages as its transition does", () => {
    const { styles, unmount } = transitionsOf(page, under);
    const moved = ["opacity", "transform", "translateX", "translateY"];
    const pagesOf = (kind: keyof typeof styles) => {
      const { page: shown, prevPage } = halfway(styles[kind]);
      return [shown?.containerStyle, shown?.contentStyle, prevPage?.containerStyle, prevPage?.contentStyle].map(
        (style) =>
          Object.fromEntries(moved.map((key) => [key, valueOf(style, key)]).filter(([, value]) => value !== undefined)),
      );
    };
    expect(pagesOf("none")).toEqual([{}, {}, {}, { opacity: 0 }]);
    expect(pagesOf("fade")).toEqual([{}, { opacity: 0.5 }, { opacity: 0.5 }, {}]);
    expect(pagesOf("scaleOut")).toEqual([
      { transform: `scale(${0.92 + 0.5 * 0.08})` },
      { opacity: 0.5 },
      { transform: "scale(0.99)" },
      { opacity: 0.825 },
    ]);
    expect(pagesOf("stack")).toEqual([{}, { translateX: 200 }, { translateX: -40 }, { opacity: 0.75 }]);
    expect(pagesOf("bottomUp")).toEqual([{}, { translateY: 400 }, { translateY: 0 }, { opacity: 0.75 }]);
    unmount();
  });
});

describe("the padding a page's content takes", () => {
  const paddings = ["paddingTop", "paddingBottom", "--akan-overlay-top", "--akan-overlay-bottom", "height"];

  test("clears the chrome of its own page, under the page on top as well", () => {
    const { styles, unmount } = transitionsOf(page, under);
    expect(read(styles.stack.page?.contentStyle, paddings)).toEqual([76, 70, "0px", "0px", 800]);
    expect(read(styles.stack.prevPage?.contentStyle, paddings)).toEqual([78, 34, "0px", "0px", 800]);
    unmount();
  });

  test("is left to the page on a side it overlays, which is told how much", () => {
    const { styles, unmount } = transitionsOf({ ...page, overlay: { top: true, bottom: false } }, under);
    expect(read(styles.stack.page?.contentStyle, paddings)).toEqual([0, 70, "76px", "0px", 800]);
    unmount();
  });

  test("goes under a keyboard the content avoids, and gives way to a bar that sits on the keyboard", () => {
    const keyboard = (sticky: boolean) => ({
      keyboard: { sticky, avoidsContent: true },
      keyboardAccessory: { height: 44 },
      contentViewport: { height: 700 },
    });
    const avoiding = transitionsOf(page, under, keyboard(false));
    expect(read(avoiding.styles.stack.page?.contentStyle, ["paddingBottom", "height"])).toEqual([
      "calc(70px - min(70px, var(--akan-keyboard-cover, 0px)))",
      "calc(800px - var(--akan-keyboard-cover, 0px))",
    ]);
    avoiding.unmount();
    const sticky = transitionsOf(page, under, keyboard(true));
    expect(read(sticky.styles.stack.page?.contentStyle, ["paddingBottom", "height"])).toEqual([26, 700]);
    sticky.unmount();
  });
});
