import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import type { Location, RouteState, UseCsrTransition } from "akanjs/client";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { until } from "../test/until";
import { CsrLaidPages } from "./CsrLaidPages";
import { locationOf, router, transitionsOf, useCsrTransitions, valueOf } from "./csrTransitions.fixture";

const at = (transition: UseCsrTransition, unit: number) => {
  transition.transUnit.set(unit);
  return {
    bar: (key: string) => valueOf(transition.topInset?.contentStyle, key),
    barUnder: (key: string) => valueOf(transition.topInset?.prevContentStyle, key),
    layer: (key: string) => valueOf(transition.topInset?.containerStyle, key),
  };
};

describe("useCsrTransitions navbar", () => {
  test("on a stack slide the bar of a page that rides goes with its page, and the bar under is cut where it is covered", () => {
    const { styles, unmount } = transitionsOf({ topInset: 56, navbarMotion: "page" }, { topInset: 48 });
    const half = at(styles.stack, 200);

    expect(half.bar("translateX")).toBe(200);
    expect(half.bar("opacity")).toBeUndefined();
    expect(half.barUnder("translateX")).toBe(-40);
    //? The bar under ends at 400 - 40 = 360 on screen and the page coming in starts at 200: 160px of it is covered.
    expect(half.barUnder("clipPath")).toBe("inset(0px 160px 0px 0px)");
    expect(half.layer("height")).toBe(56);
    expect(at(styles.stack, 400).barUnder("clipPath")).toBe("inset(0px 0px 0px 0px)");
    unmount();
  });

  test("which bar moves is the page on top's to say: a crossfading page over a riding one fades the two bars", () => {
    const { styles, unmount } = transitionsOf({ topInset: 56 }, { topInset: 48, navbarMotion: "page" });
    const half = at(styles.stack, 200);

    expect(half.bar("opacity")).toBe(0.5);
    expect(half.barUnder("opacity")).toBe(0.5);
    expect(half.barUnder("clipPath")).toBeUndefined();
    expect(half.layer("height")).toBe(52);
    unmount();
  });

  test("a sheet rising with its bar cuts the bar under from the sheet's top edge down", () => {
    const { styles, unmount } = transitionsOf(
      { topInset: 56, navbarMotion: "page", topSafeArea: 20 },
      { topInset: 48, topSafeArea: 20 },
    );

    expect(at(styles.bottomUp, 800).bar("translateY")).toBe(800);
    expect(at(styles.bottomUp, 800).barUnder("clipPath")).toBe("inset(0px 0px 0px 0px)");
    expect(at(styles.bottomUp, 50).barUnder("clipPath")).toBe("inset(0px 0px 18px 0px)");
    expect(at(styles.bottomUp, 0).barUnder("clipPath")).toBe("inset(0px 0px 48px 0px)");
    unmount();
  });
});

describe("a swipe back with no page under", () => {
  const mounted: (() => void)[] = [];
  afterEach(() => {
    for (const unmount of mounted.splice(0)) unmount();
    delete window.__AKAN_MOBILE_TARGET__;
  });

  interface Stack {
    entries: { entryId: string; path: string }[];
    moves: string[];
  }
  const swipeOf = (
    kind: "stack" | "bottomUp",
    {
      path,
      onReplace,
      onBack,
      under = null,
      isTurned = false,
    }: {
      path: string;
      onReplace?: (s: Stack) => void;
      onBack?: (s: Stack) => void;
      under?: Location | null;
      isTurned?: boolean;
    },
  ) => {
    const over = onBack ? [{ entryId: "under", path: "/home" }] : [];
    const stack: Stack = { entries: [...over, { entryId: "first", path }], moves: [] };
    router.init({
      type: "csr",
      lang: "en",
      router: {
        push: () => undefined,
        replace: (href: string) => {
          stack.moves.push(`replace ${href}`);
          (onReplace ?? ((s) => (s.entries = [{ entryId: "second", path: href }])))(stack);
        },
        back: () => {
          stack.moves.push("back");
          onBack?.(stack);
        },
        refresh: () => undefined,
        canGoBack: () => stack.entries.length > 1,
      },
      indexPath: "/home",
    } as never);
    window.__AKAN_MOBILE_TARGET__ = { name: "test", indexPath: "/home" };
    const location = locationOf({ transition: kind });
    Object.assign(location, { entryId: "first" });
    Object.assign(location.pathRoute, { path: `/:lang${path}` });
    const routeState = {
      clientWidth: 400,
      clientHeight: 800,
      location,
      prevLocation: under,
      history: {
        get current() {
          return { type: "replace", idx: stack.entries.length - 1, locations: stack.entries };
        },
      },
      onBack: { current: {} },
      pageContentRef: { current: document.createElement("div") },
      prevPageContentRef: { current: null },
      frameLayout: {
        keyboard: { sticky: false, avoidsContent: false },
        keyboardAccessory: { height: 0 },
        contentViewport: { height: 800 },
        viewport: { height: 800 },
      },
    } as unknown as RouteState;
    let transition: UseCsrTransition | null = null;
    //? Turned, the page is switched in place: the frame takes the drag's handlers off it, as `ClientPathWrapper` does.
    const Page = ({ moves = true }: { moves?: boolean }) => {
      transition = useCsrTransitions(routeState)[kind];
      return <div id="page" {...(moves ? transition.pageBind() : {})} />;
    };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    act(() => root.render(<Page />));
    mounted.push(() => {
      act(() => root.unmount());
      host.remove();
    });
    const [far, axis] = kind === "stack" ? [380, "clientX"] : [780, "clientY"];
    const at = (type: string, along: number, buttons: number) =>
      new PointerEvent(type, {
        ...{ bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", buttons },
        ...{ clientX: 5, clientY: 5 },
        [axis]: along,
      });
    const page = document.getElementById("page");
    if (!page) throw new Error("the page did not render");
    page.dispatchEvent(at("pointerdown", 5, 1));
    for (const along of [far / 3, (far * 2) / 3, far]) page.dispatchEvent(at("pointermove", along, 1));
    const content = routeState.pageContentRef.current;
    const held = { unit: (transition as UseCsrTransition | null)?.transUnit.goal as number, ...lockOf(content) };
    if (isTurned) {
      Object.assign(location.pathRoute, { pageState: { ...location.pathRoute.pageState, transition: "none" } });
      act(() => root.render(<Page moves={false} />));
    }
    page.dispatchEvent(at("pointerup", far, 0));
    const shown = transition as UseCsrTransition | null;
    if (!shown) throw new Error("the transition did not render");
    return { stack, held, lock: () => lockOf(content), goal: () => shown.transUnit.goal as number };
  };
  const lockOf = (content: HTMLElement | null) => ({ overflowY: content?.style.overflowY });
  const settle = async () => await new Promise((resolve) => setTimeout(resolve, 20));

  for (const kind of ["stack", "bottomUp"] as const) {
    test(`${kind}: begins by making the page a deep link laid under this one`, () => {
      const under = Object.assign(locationOf({}), { entryId: `laid-under-${kind}` });
      CsrLaidPages.lay(under);
      swipeOf(kind, { path: "/ticket", under });
      expect(CsrLaidPages.has(under)).toBe(false);
    });

    test(`${kind}: goes to the app's first page, the page on its way out`, async () => {
      const { stack, goal } = swipeOf(kind, { path: "/ticket" });
      await settle();
      expect(stack.moves).toEqual(["replace /en/home"]);
      expect(goal()).toBe(kind === "stack" ? 400 : 800);
    });

    test(`${kind}: on the first page itself it moves nothing and the page comes back`, async () => {
      const { stack, goal } = swipeOf(kind, { path: "/home" });
      await settle();
      expect(stack.moves).toEqual([]);
      expect(goal()).toBe(0);
    });

    test(`${kind}: the page comes back when the first page sends the visitor to it again`, async () => {
      const { stack, goal } = swipeOf(kind, { path: "/signin", onReplace: () => undefined });
      await settle();
      expect(stack.moves).toEqual(["replace /en/home"]);
      expect(goal()).toBe(0);
    });

    test(`${kind}: the window turned under the finger to a width that does not slide, the lift still ends it`, async () => {
      const { stack, held, lock, goal } = swipeOf(kind, { path: "/ticket", onBack: () => undefined, isTurned: true });
      expect(held.unit).toBeGreaterThan(300);
      expect(held.overflowY).toBe(kind === "stack" ? "hidden" : "");
      await until(() => goal() === 0);
      expect(stack.moves).toEqual(["back"]);
      expect(lock().overflowY).toBe("");
    });

    test(`${kind}: with a page under it the back plays the way out`, async () => {
      const { stack, goal } = swipeOf(kind, { path: "/ticket", onBack: (s) => void s.entries.pop() });
      await router.navigation();
      expect(stack.moves).toEqual(["back"]);
      expect(goal()).not.toBe(0);
    });

    test(`${kind}: the page comes back when the back only gave up a page on its way`, async () => {
      const { stack, goal } = swipeOf(kind, { path: "/ticket", onBack: () => undefined });
      await until(() => goal() === 0);
      expect(stack.moves).toEqual(["back"]);
    });

    test(`${kind}: the page waits for a navigation guard, and comes back when it refuses`, async () => {
      let refuse: (isAllowed: boolean) => void = () => undefined;
      const asked: unknown[] = [];
      const release = router.addNavigationGuard((navigation) => {
        asked.push({ kind: navigation.kind, isBack: navigation.isBack, to: navigation.to });
        return new Promise<boolean>((resolve) => {
          refuse = resolve;
        });
      });
      try {
        const { stack, goal } = swipeOf(kind, { path: "/ticket" });
        await settle();
        expect(goal()).not.toBe(kind === "stack" ? 400 : 800);
        expect(asked).toEqual([{ kind: "replace", isBack: true, to: "/home" }]);
        refuse(false);
        await settle();
        expect(stack.moves).toEqual([]);
        expect(goal()).toBe(0);
      } finally {
        release();
      }
    });
  }
});
