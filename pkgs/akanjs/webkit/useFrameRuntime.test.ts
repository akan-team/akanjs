import { describe, expect, test } from "bun:test";
import type { Location, PageState, PathRoute } from "akanjs/client";
import { defaultPageState } from "akanjs/client";

process.env.AKAN_PUBLIC_APP_NAME = "test";
process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
process.env.AKAN_PUBLIC_OPERATION_MODE = "local";

const pageState = (override: Partial<PageState> = {}): PageState => ({
  ...defaultPageState,
  ...override,
});

const route = (path: string, override: Partial<PathRoute> = {}): PathRoute => ({
  path,
  pathSegments: path.split("/").filter(Boolean),
  renderPage: { render: () => null },
  pageState: pageState(),
  renderRootLayouts: [],
  renderLayouts: [],
  ...override,
});

const location = (path: string, pathRoute = route(path)): Location => ({
  href: path,
  pathname: path,
  search: "",
  params: {},
  searchParams: {},
  pathRoute,
  hash: "",
});

describe("useFrameRuntime", () => {
  test("resolves keyboard offset by platform policy", async () => {
    const { resolveKeyboardFrame } = await import("./useFrameRuntime");

    expect(
      resolveKeyboardFrame({
        keyboardHeight: 320,
        bottomSafeArea: 20,
        visualViewportKeyboardHeight: 320,
        platformProfile: "ios",
        sticky: true,
      }),
    ).toMatchObject({ height: 320, offset: 320, visible: true, sticky: true, animationDuration: 420 });

    expect(
      resolveKeyboardFrame({
        keyboardHeight: 320,
        bottomSafeArea: 20,
        visualViewportKeyboardHeight: 180,
        platformProfile: "android",
        sticky: true,
      }),
    ).toMatchObject({ height: 180, offset: 180, source: "visualViewport" });

    expect(
      resolveKeyboardFrame({
        keyboardHeight: 320,
        bottomSafeArea: 20,
        visualViewportKeyboardHeight: 0,
        platformProfile: "ios",
        sticky: false,
      }),
    ).toMatchObject({ offset: 0, sticky: false, animationDuration: 420 });
  });

  test("a bar over the keys is at its place at once in Chrome on Android, and glides there in other browsers", async () => {
    const { resolveKeyboardFrame } = await import("./useFrameRuntime");
    const frame = { keyboardHeight: 0, bottomSafeArea: 0, visualViewportKeyboardHeight: 0, sticky: true } as const;
    const own = Object.getOwnPropertyDescriptor(navigator, "userAgent");
    const durationIn = (userAgent: string) => {
      Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
      return resolveKeyboardFrame({ ...frame, platformProfile: "mobileWeb" }).animationDuration;
    };
    try {
      expect(durationIn("Mozilla/5.0 (Linux; Android 10; K) Chrome/145.0.0.0 Mobile Safari/537.36")).toBe(0);
      expect(durationIn("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Safari/604.1")).toBe(90);
    } finally {
      if (own) Object.defineProperty(navigator, "userAgent", own);
      else Reflect.deleteProperty(navigator, "userAgent");
    }
  });

  test("ends the content at the keyboard on its own timing where the ios shell left the keyboard to the page", async () => {
    const { IOS_KEYBOARD_ANIMATION_EASING, resolveKeyboardFrame, resolveKeyboardLayout } =
      await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 336,
      bottomSafeArea: 34,
      visualViewportKeyboardHeight: 0,
      platformProfile: "ios",
      sticky: false,
      pageAvoidsKeyboard: true,
      nativeAnimationDuration: 250,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 0, bottomSafeArea: 34 });

    expect(keyboard).toMatchObject({
      offset: 0,
      visible: true,
      avoidsContent: true,
      animationDuration: 250,
      animationEasing: IOS_KEYBOARD_ANIMATION_EASING,
    });
    expect(layout.contentViewport).toMatchObject({ top: 0, bottom: 508, height: 508 });

    const closed = resolveKeyboardFrame({
      keyboardHeight: 0,
      bottomSafeArea: 34,
      visualViewportKeyboardHeight: 0,
      platformProfile: "ios",
      sticky: false,
      pageAvoidsKeyboard: true,
      nativeAnimationDuration: 250,
    });
    expect(closed).toMatchObject({ visible: false, avoidsContent: true, animationDuration: 250 });
    expect(
      resolveKeyboardLayout({ viewport, keyboard: closed, accessoryHeight: 0, bottomSafeArea: 34 }).contentViewport,
    ).toMatchObject({ height: 844 });
  });

  test("ends the content at the keyboard on android's curve where the android shell left the keyboard to the page", async () => {
    const { ANDROID_KEYBOARD_ANIMATION_EASING, resolveKeyboardFrame, resolveKeyboardLayout } =
      await import("./useFrameRuntime");

    const viewport = { width: 360, height: 780, visualWidth: 360, visualHeight: 780, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 342,
      bottomSafeArea: 48,
      visualViewportKeyboardHeight: 294,
      platformProfile: "android",
      sticky: false,
      pageAvoidsKeyboard: true,
      nativeAnimationDuration: 285,
    });

    expect(keyboard).toMatchObject({
      height: 342,
      source: "native",
      visible: true,
      avoidsContent: true,
      animationDuration: 285,
      animationEasing: ANDROID_KEYBOARD_ANIMATION_EASING,
    });
    expect(
      resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 0, bottomSafeArea: 48 }).contentViewport,
    ).toMatchObject({ bottom: 438, height: 438 });
  });

  test("leaves the content whole under a shell that still pans to the field", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 336,
      bottomSafeArea: 34,
      visualViewportKeyboardHeight: 0,
      platformProfile: "ios",
      sticky: false,
      nativeAnimationDuration: 250,
    });

    expect(keyboard).toMatchObject({ avoidsContent: false, animationDuration: 420 });
    expect(
      resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 0, bottomSafeArea: 34 }).contentViewport,
    ).toMatchObject({ height: 844 });
  });

  test("uses visual viewport keyboard fallback on ios when native height is missing", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 544, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 0,
      bottomSafeArea: 20,
      visualViewportKeyboardHeight: 300,
      platformProfile: "ios",
      sticky: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 20 });

    expect(keyboard).toMatchObject({ height: 300, offset: 300, visible: true, sticky: true, source: "visualViewport" });
    expect(layout.keyboardAccessory).toMatchObject({ top: 472, bottom: 544, height: 72, visible: true });
  });

  test("resolves keyboard layout as a content viewport reducer", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 320,
      bottomSafeArea: 20,
      visualViewportKeyboardHeight: 320,
      platformProfile: "ios",
      sticky: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 20 });

    expect(layout.keyboardAccessory).toMatchObject({
      top: 452,
      bottom: 524,
      height: 72,
      visible: true,
      slotHeight: 72,
    });
    expect(layout.contentViewport).toMatchObject({ top: 0, bottom: 452, height: 452 });
  });

  test("keeps android keyboard accessory above the keyboard when visual viewport also shrinks", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 524, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 520,
      bottomSafeArea: 0,
      visualViewportKeyboardHeight: 320,
      platformProfile: "android",
      sticky: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 0 });

    expect(keyboard).toMatchObject({ height: 320, offset: 320, visible: true, sticky: true, source: "visualViewport" });
    expect(layout.keyboardAccessory).toMatchObject({ top: 452, bottom: 524, height: 72, visible: true });
    expect(layout.contentViewport).toMatchObject({ top: 0, bottom: 452, height: 452 });
  });

  test("keeps android keyboard accessory at the resized WebView edge", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 448, height: 896, visualWidth: 448, visualHeight: 608, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 336,
      bottomSafeArea: 48,
      visualViewportKeyboardHeight: 288,
      platformProfile: "android",
      sticky: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 48 });

    expect(keyboard).toMatchObject({ height: 288, offset: 288, visible: true, sticky: true, source: "visualViewport" });
    expect(layout.keyboardAccessory).toMatchObject({ top: 536, bottom: 608, height: 72, visible: true });
    expect(layout.contentViewport).toMatchObject({ top: 0, bottom: 536, height: 536 });
  });

  test("keeps content viewport above keyboard accessory even while keyboard is hidden", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 0,
      bottomSafeArea: 20,
      visualViewportKeyboardHeight: 0,
      platformProfile: "ios",
      sticky: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 20 });

    expect(layout.keyboardAccessory).toMatchObject({ top: 752, bottom: 824, height: 72, visible: true });
    expect(layout.contentViewport.height).toBe(752);
  });

  test("keeps keyboard accessory mounted while keyboard state is frozen", async () => {
    const { resolveKeyboardFrame, resolveKeyboardLayout } = await import("./useFrameRuntime");

    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const keyboard = resolveKeyboardFrame({
      keyboardHeight: 320,
      bottomSafeArea: 20,
      visualViewportKeyboardHeight: 320,
      platformProfile: "ios",
      sticky: true,
      freeze: true,
    });
    const layout = resolveKeyboardLayout({ viewport, keyboard, accessoryHeight: 72, bottomSafeArea: 20 });

    expect(keyboard).toMatchObject({ offset: 0, visible: false, sticky: true, frozen: true });
    expect(keyboard.animationDuration).toBe(90);
    expect(layout.keyboardAccessory).toMatchObject({ top: 752, bottom: 824, height: 72, visible: true });
  });

  test("uses max keyboard accessory slot height for route layout", async () => {
    const { hasBottomAnchoredKeyboardSlot, resolveKeyboardAccessoryHeight } = await import("./useFrameRuntime");

    expect(
      resolveKeyboardAccessoryHeight("/chat", {
        "/chat": {
          input: { type: "bottomInset", role: "keyboardAccessory", height: 72, source: "bottomInset" },
          toolbar: { type: "bottomInset", role: "keyboardAccessory", estimatedHeight: 48, source: "bottomInset" },
          tab: { type: "bottomInset", role: "bottomChrome", height: 64, source: "bottomTab" },
        },
      }),
    ).toBe(72);
    expect(
      hasBottomAnchoredKeyboardSlot("/chat", {
        "/chat": {
          input: {
            type: "bottomInset",
            role: "keyboardAccessory",
            contentAnchor: "bottom",
            height: 72,
            source: "bottomInset",
          },
        },
      }),
    ).toBe(true);
  });

  test("keeps inset reservation explicit while preserving the base page state", async () => {
    const { applyFrameSlots } = await import("./useFrameRuntime");

    const activeRoute = route("/chat", { pageState: pageState({ bottomInset: 0 }) });
    const base = pageState({ bottomInset: 0 });
    const resolved = applyFrameSlots(
      activeRoute,
      base,
      {
        "/chat": {
          input: {
            type: "bottomInset",
            role: "keyboardAccessory",
            height: 72,
            source: "bottomInset",
          },
        },
      },
      [activeRoute],
      new Set(["/chat"]),
    );

    expect(resolved.bottomInset).toBe(0);
    expect(base.bottomInset).toBe(0);
  });

  test("an undeclared inset takes the height of the chrome on screen, and a declared one keeps its own", async () => {
    const { applyFrameSlots } = await import("./useFrameRuntime");
    const slots = {
      "/feed": {
        bar: { type: "topInset" as const, source: "navbar" as const, estimatedHeight: 48, height: 56 },
        tab: { type: "bottomInset" as const, role: "bottomChrome" as const, source: "bottomTab" as const, height: 64 },
      },
    };
    const undeclared = route("/feed", { pageState: pageState({ topInset: 0, bottomInset: 0 }) });
    const declared = route("/feed", {
      pageState: pageState({ topInset: 0, bottomInset: 72 }),
      explicitPageConfigKeys: { topInset: true, bottomInset: true },
    });

    const measured = applyFrameSlots(undeclared, undeclared.pageState, slots, [undeclared], new Set(["/feed"]));
    const kept = applyFrameSlots(declared, declared.pageState, slots, [declared], new Set(["/feed"]));

    expect([measured.topInset, measured.bottomInset]).toEqual([56, 64]);
    expect([kept.topInset, kept.bottomInset]).toEqual([0, 72]);
  });

  test("a tab bar has the pages beside it kept, but for one that stays mounted by itself", async () => {
    const { applyFrameSlots } = await import("./useFrameRuntime");
    const slots = {
      "/room": {
        tab: { type: "bottomInset" as const, source: "bottomTab" as const, scope: "layout" as const, cache: true },
      },
    };
    const cacheOf = (state: PageState) => {
      const room = route("/room", { pageState: state });
      return applyFrameSlots(room, room.pageState, slots, [room], new Set(["/room"])).cache;
    };
    expect(cacheOf(pageState({}))).toBe(true);
    expect(cacheOf(pageState({ remount: false }))).toBe(false);
    expect(cacheOf(pageState({ remount: false, cache: true }))).toBe(true);
  });

  test("keeps cached layout slots but excludes inactive page-scoped slots", async () => {
    const { getFrameSlotsForPath } = await import("./useFrameRuntime");

    const layout = { render: () => null };
    const chatRoute = route("/chat", { renderLayouts: [layout] });
    const tabRoute = route("/tab", { renderLayouts: [layout] });
    const slots = getFrameSlotsForPath(
      tabRoute,
      {
        "/chat": {
          input: {
            type: "bottomInset",
            role: "keyboardAccessory",
            height: 72,
            source: "bottomInset",
            scope: "page",
          },
          tab: {
            type: "bottomInset",
            role: "bottomChrome",
            height: 64,
            source: "bottomTab",
            scope: "layout",
            cache: true,
          },
        },
      },
      [chatRoute, tabRoute],
      new Set(["/tab"]),
    );

    expect(slots).toHaveLength(1);
    expect(slots[0]?.source).toBe("bottomTab");
  });

  test("keeps page-scoped slots for visible previous pages during transitions", async () => {
    const { getFrameSlotsForPath } = await import("./useFrameRuntime");

    const prevRoute = route("/list");
    const currentRoute = route("/list/detail");
    const slots = getFrameSlotsForPath(
      prevRoute,
      {
        "/list": {
          navbar: {
            type: "topInset",
            role: "topChrome",
            height: 48,
            source: "navbar",
            scope: "page",
          },
        },
      },
      [prevRoute, currentRoute],
      new Set(["/list/detail", "/list"]),
    );

    expect(slots).toHaveLength(1);
    expect(slots[0]?.source).toBe("navbar");
  });

  test("applies pending frame slots only to the pending route", async () => {
    const { resolveFramePageStateMap } = await import("./useFrameRuntime");

    const listRoute = route("/trips", { pageState: pageState({ bottomInset: 64 }) });
    const detailRoute = route("/trips/detail", { pageState: pageState({ bottomInset: 192 }) });
    const resolved = resolveFramePageStateMap({
      pathRoutes: [listRoute, detailRoute],
      frameSlots: {
        "/trips": {
          tab: { type: "bottomInset", role: "bottomChrome", height: 64, source: "bottomTab" },
        },
      },
      pendingFrameSlots: {
        "/trips/detail": {
          sheet: { type: "bottomInset", role: "bottomChrome", height: 192, source: "bottomInset" },
        },
      },
      pendingPath: "/trips/detail",
      visiblePaths: ["/trips", "/trips/detail"],
      basePageStateMap: new WeakMap(),
    });

    expect(resolved.get("/trips")?.bottomInset).toBe(64);
    expect(resolved.get("/trips/detail")?.bottomInset).toBe(192);
  });

  test("marks pending frame ready with measured or fallback heights", async () => {
    const { isPendingFrameReady, PENDING_FRAME_READY_MAX_TIMEOUT_MS, PENDING_FRAME_READY_TIMEOUT_MS } =
      await import("./useFrameRuntime");

    expect(
      isPendingFrameReady({
        path: "/trips/detail",
        pendingFrameSlots: {
          "/trips/detail": {
            sheet: { type: "bottomInset", role: "bottomChrome", height: 192, source: "bottomInset" },
          },
        },
        elapsedMs: 16,
      }),
    ).toBe(true);
    expect(
      isPendingFrameReady({
        path: "/trips/detail",
        pendingFrameSlots: { "/trips/detail": {} },
        elapsedMs: PENDING_FRAME_READY_TIMEOUT_MS,
      }),
    ).toBe(true);
    expect(
      isPendingFrameReady({
        path: "/trips/detail",
        pendingFrameSlots: {
          "/trips/detail": {
            sheet: { type: "bottomInset", role: "bottomChrome", source: "bottomInset" },
          },
        },
        elapsedMs: PENDING_FRAME_READY_MAX_TIMEOUT_MS,
      }),
    ).toBe(true);
  });

  test("creates transition plans with fixed frame snapshots", async () => {
    const { createFrameSnapshot, createTransitionPlan } = await import("./useFrameRuntime");

    const fromRoute = route("/trips", { pageState: pageState({ bottomInset: 64 }) });
    const toRoute = route("/trips/detail", { pageState: pageState({ bottomInset: 192, transition: "stack" }) });
    const from = location("/trips", fromRoute);
    const to = location("/trips/detail", toRoute);
    const viewport = { width: 390, height: 844, visualWidth: 390, visualHeight: 844, visualOffsetTop: 0 };
    const fromFrame = createFrameSnapshot({
      location: from,
      pageState: fromRoute.pageState,
      viewport,
      frameSlots: [{ type: "bottomInset", role: "bottomChrome", height: 64, source: "bottomTab" }],
    });
    const toFrame = createFrameSnapshot({
      location: to,
      pageState: toRoute.pageState,
      viewport,
      frameSlots: [{ type: "bottomInset", role: "bottomChrome", height: 192, source: "bottomInset" }],
    });
    const plan = createTransitionPlan({
      id: 1,
      intent: { id: 1, kind: "push", from, to, scrollTop: 0, createdAt: Date.now() },
      type: "stack",
      direction: "forward",
      fromFrame,
      toFrame,
    });

    expect(plan.actions.map((action) => action.type)).toEqual([
      "safeArea",
      "topChrome",
      "bottomChrome",
      "keyboard",
      "page",
    ]);
    expect(plan.fromFrame.pageState.bottomInset).toBe(64);
    expect(plan.toFrame.pageState.bottomInset).toBe(192);
  });
});
