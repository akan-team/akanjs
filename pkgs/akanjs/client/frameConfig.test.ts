import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { PageConfig } from "./csrTypes";
import {
  breakpointAt,
  breakpointQuery,
  getExplicitPageConfigKeys,
  insetAt,
  insetBreakpoints,
  insetsByBreakpoint,
  mergePageConfigs,
  resolvePageState,
  validatePageConfig,
} from "./frameConfig";

describe("frameConfig", () => {
  test("applies platform profiles and route roles as auto defaults", () => {
    expect(
      resolvePageState({
        path: "/explore/detail",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
      }),
    ).toMatchObject({
      transition: "stack",
      gesture: true,
      topSafeArea: 11,
      bottomSafeArea: 22,
    });
    expect(
      resolvePageState({
        path: "/explore/detail",
        platform: "android",
        deviceSafeArea: { top: 11, bottom: 22 },
      }),
    ).toMatchObject({
      transition: "scaleOut",
      gesture: false,
      topSafeArea: 0,
      bottomSafeArea: 0,
    });
    expect(
      resolvePageState({
        path: "/[lang]/explore",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
      }),
    ).toMatchObject({ transition: "none", gesture: false, cache: true });
    expect(
      resolvePageState({
        path: "/[lang]/minimal/explore",
        basePath: "minimal",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
      }),
    ).toMatchObject({ transition: "none", gesture: false, cache: true });
  });

  test("treats pageConfig as an explicit override over auto values", () => {
    const configChain = [{ topInset: 0, transition: "none" as const }, { bottomInset: 72 }];

    expect(mergePageConfigs(configChain)).toMatchObject({
      topInset: 0,
      bottomInset: 72,
      transition: "none",
    });
    expect(getExplicitPageConfigKeys(configChain)).toMatchObject({
      topInset: true,
      bottomInset: true,
      transition: true,
    });
    expect(
      resolvePageState({
        path: "/[lang]/explore/detail",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
        configChain: [{ transition: "none" }],
      }),
    ).toMatchObject({ transition: "none", gesture: false });
    expect(
      resolvePageState({
        path: "/[lang]/explore/detail",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
        configChain,
      }),
    ).toMatchObject({ transition: "none", gesture: false, topInset: 0, bottomInset: 72 });
  });

  test("resolves boolean inset config values", () => {
    expect(
      resolvePageState({
        path: "/[lang]/explore/detail",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
        configChain: [{ topInset: true, bottomInset: true }],
      }),
    ).toMatchObject({ topInset: 48, bottomInset: 48 });
    expect(
      resolvePageState({
        path: "/[lang]/explore/detail",
        platform: "ios",
        deviceSafeArea: { top: 11, bottom: 22 },
        configChain: [{ topInset: false, bottomInset: false }],
      }),
    ).toMatchObject({ topInset: 0, bottomInset: 0 });
  });

  test("keeps Android double-padding fallback unless edge-to-edge insets are reliable", () => {
    expect(
      resolvePageState({
        path: "/detail",
        platform: "android",
        deviceSafeArea: { top: 24, bottom: 48 },
        cssSafeArea: { top: 0, bottom: 0 },
      }),
    ).toMatchObject({ topSafeArea: 0, bottomSafeArea: 0 });
    expect(
      resolvePageState({
        path: "/detail",
        platform: "android",
        deviceSafeArea: { top: 24, bottom: 48 },
        cssSafeArea: { top: 12, bottom: 16 },
      }),
    ).toMatchObject({ topSafeArea: 12, bottomSafeArea: 16 });
    expect(
      resolvePageState({
        path: "/detail",
        platform: "android",
        deviceSafeArea: { top: 24, bottom: 48 },
        cssSafeArea: { top: 0, bottom: 0 },
        configChain: [{ safeArea: { android: "edge-to-edge" } }],
      }),
    ).toMatchObject({ topSafeArea: 24, bottomSafeArea: 48 });
  });

  test("rejects unsupported pageConfig keys and transition typos", () => {
    expect(() => validatePageConfig("bad.tsx", { transtion: "stack" } as never)).toThrow(
      'unsupported pageConfig option "transtion"',
    );
    expect(() => validatePageConfig("bad.tsx", { transition: "slide" as never })).toThrow(
      'unsupported pageConfig.transition "slide"',
    );
    expect(() => validatePageConfig("bad.tsx", { topInset: -1 })).toThrow(
      "pageConfig.topInset in bad.tsx must be a boolean, a non-negative px number",
    );
  });

  test("resolves the ssr render mode, defaulting to stream", () => {
    expect(
      resolvePageState({
        path: "/detail",
        platform: "web",
        deviceSafeArea: { top: 0, bottom: 0 },
      }).ssr,
    ).toBe("stream");
    expect(
      resolvePageState({
        path: "/detail",
        platform: "web",
        deviceSafeArea: { top: 0, bottom: 0 },
        configChain: [{ ssr: "block" }],
      }).ssr,
    ).toBe("block");
  });

  test("defaults both safe-area colors to the theme background", () => {
    const state = resolvePageState({ path: "/detail", platform: "web", deviceSafeArea: { top: 0, bottom: 0 } });

    expect(state.topSafeAreaColor).toBe("var(--color-background, Canvas)");
    expect(state.bottomSafeAreaColor).toBe("var(--color-background, Canvas)");
  });

  test("rejects unsupported pageConfig.ssr values", () => {
    expect(() => validatePageConfig("bad.tsx", { ssr: "wait" as never })).toThrow('unsupported pageConfig.ssr "wait"');
    expect(() => validatePageConfig("ok.tsx", { ssr: "block" })).not.toThrow();
    expect(() => validatePageConfig("ok.tsx", { ssr: "static" })).not.toThrow();
    expect(() => validatePageConfig("bad.tsx", { keep: "yes" as never })).toThrow(
      "pageConfig.keep in bad.tsx must be a boolean",
    );
    expect(() => validatePageConfig("ok.tsx", { keep: true })).not.toThrow();
  });

  test("accepts pageConfig.devOnly but never merges it into page state", () => {
    expect(() => validatePageConfig("ok.tsx", { devOnly: true })).not.toThrow();
    expect(() => validatePageConfig("bad.tsx", { devOnly: "yes" as never })).toThrow(
      "pageConfig.devOnly in bad.tsx must be a boolean.",
    );
    expect(mergePageConfigs([{ devOnly: true }, { cache: true }])).toEqual({ cache: true });
  });

  test("accepts pageConfig.pageCache but never merges it into page state", () => {
    const pageCache = { ttl: 3_600_000, tags: ["blog"] };
    for (const accepted of [pageCache, { ttl: 0.5 }, { tags: [] }, {}])
      expect(() => validatePageConfig("blog.tsx", { pageCache: accepted })).not.toThrow();
    for (const refused of [3600, { ttl: 0 }, { ttl: Infinity }, { tags: "blog" }, { tags: [""] }, { tag: ["blog"] }])
      expect(() => validatePageConfig("bad.tsx", { pageCache: refused as never })).toThrow(
        "pageConfig.pageCache in bad.tsx must be { ttl?, tags? }",
      );
    expect(mergePageConfigs([{ pageCache }])).not.toHaveProperty("pageCache");
  });

  test("takes pageConfig.prefetch as a boolean that a layout hands down and its page may override", () => {
    expect(() => validatePageConfig("bad.tsx", { prefetch: "no" as never })).toThrow(
      "pageConfig.prefetch in bad.tsx must be a boolean.",
    );
    expect(mergePageConfigs([{ prefetch: false }, { cache: true }]).prefetch).toBe(false);
    expect(mergePageConfigs([{ prefetch: false }, { prefetch: true }]).prefetch).toBe(true);
  });

  test("takes pageConfig.navbarMotion from a layout down, and leaves it out of a page that declares none", () => {
    expect(() => validatePageConfig("bad.tsx", { navbarMotion: "slide" as never })).toThrow(
      'pageConfig.navbarMotion in bad.tsx must be "crossfade" or "page", not "slide".',
    );
    expect(() => validatePageConfig("ok.tsx", { navbarMotion: "page" })).not.toThrow();
    const resolve = (configChain: { navbarMotion?: "crossfade" | "page" }[]) =>
      resolvePageState({ configChain, path: "/a/b", platform: "ios", deviceSafeArea: { top: 0, bottom: 0 } });
    expect(resolve([{ navbarMotion: "page" }, {}]).navbarMotion).toBe("page");
    expect(resolve([{ navbarMotion: "page" }, { navbarMotion: "crossfade" }]).navbarMotion).toBe("crossfade");
    expect(resolve([{}])).not.toHaveProperty("navbarMotion");
  });

  test("takes pageConfig.canonicalQuery as a boolean that a layout hands down", () => {
    expect(() => validatePageConfig("bad.tsx", { canonicalQuery: "no" as never })).toThrow(
      "pageConfig.canonicalQuery in bad.tsx must be a boolean.",
    );
    expect(mergePageConfigs([{ canonicalQuery: false }, { cache: true }]).canonicalQuery).toBe(false);
  });

  test("takes pageConfig.stackOn as a route path that a layout hands down and its page may override", () => {
    expect(() => validatePageConfig("bad.tsx", { stackOn: "org/:orgId" })).toThrow(
      'pageConfig.stackOn in bad.tsx must be a route path starting with "/".',
    );
    expect(() => validatePageConfig("bad.tsx", { stackOn: true as never })).toThrow("pageConfig.stackOn");
    expect(() => validatePageConfig("ok.tsx", { stackOn: "/org/:orgId" })).not.toThrow();
    expect(mergePageConfigs([{ stackOn: "/org/:orgId" }, { cache: true }]).stackOn).toBe("/org/:orgId");
    expect(mergePageConfigs([{ stackOn: "/org/:orgId" }, { stackOn: "/org/:orgId/chat/:channelId" }]).stackOn).toBe(
      "/org/:orgId/chat/:channelId",
    );
  });
});

describe("overlay", () => {
  const ios = { path: "/home", platform: "ios", deviceSafeArea: { top: 47, bottom: 34 } } as const;

  test("a page runs under the chrome of the sides it names, and a page below a layout may turn it off", () => {
    expect(resolvePageState({ ...ios, configChain: [{ overlay: true }] }).overlay).toEqual({ top: true, bottom: true });
    expect(resolvePageState({ ...ios, configChain: [{ overlay: "bottom" }] }).overlay).toEqual({
      top: false,
      bottom: true,
    });
    expect(resolvePageState({ ...ios, configChain: [{ overlay: "top" }, { overlay: false }] }).overlay).toBeUndefined();
    expect(resolvePageState({ ...ios, configChain: [] }).overlay).toBeUndefined();
  });

  test("an overlaid side's safe area is transparent unless the page colours it", () => {
    const bottom = resolvePageState({ ...ios, configChain: [{ overlay: "bottom" }] });
    expect(bottom.bottomSafeAreaColor).toBe("transparent");
    expect(bottom.topSafeAreaColor).toBe("var(--color-background, Canvas)");
    expect(
      resolvePageState({ ...ios, configChain: [{ overlay: true, topSafeAreaColor: "#111111" }] }).topSafeAreaColor,
    ).toBe("#111111");
  });

  test("is validated as a boolean or one side", () => {
    expect(() => validatePageConfig("ok.tsx", { overlay: "top" })).not.toThrow();
    expect(() => validatePageConfig("ok.tsx", { overlay: false })).not.toThrow();
    expect(() => validatePageConfig("bad.tsx", { overlay: "both" as never })).toThrow(
      'pageConfig.overlay in bad.tsx must be a boolean, "top" or "bottom".',
    );
  });
});

describe("responsive insets and the web safe area", () => {
  const web = { path: "/office/inbox", platform: "web", deviceSafeArea: { top: 0, bottom: 0 } } as const;

  test("a per-breakpoint inset resolves at the width it is given and keeps its spec for CSS", () => {
    const configChain = [{ topInset: { base: 48, md: 0 }, bottomInset: 64 }];

    expect(resolvePageState({ ...web, configChain })).toMatchObject({
      topInset: 48,
      bottomInset: 64,
      responsiveInset: { top: { base: 48, md: 0 }, bottom: { base: 64 } },
    });
    expect(resolvePageState({ ...web, configChain, width: 1024 }).topInset).toBe(0);
    expect(insetsByBreakpoint({ base: 48, md: 0, xl: 12 })).toEqual({
      base: 48,
      sm: 48,
      md: 0,
      lg: 0,
      xl: 12,
      "2xl": 12,
    });
    expect(insetAt({ base: 48, md: 0 }, 767)).toBe(48);
    expect(insetAt({ base: 48, md: 0 }, 768)).toBe(0);
  });

  test("a width in px falls in the last Tailwind breakpoint it reaches, and below sm in base", () => {
    expect([0, 639, 640, 767, 768, 1023, 1024, 1279, 1280, 1535, 1536].map(breakpointAt)).toEqual([
      "base",
      "base",
      "sm",
      "sm",
      "md",
      "md",
      "lg",
      "lg",
      "xl",
      "xl",
      "2xl",
    ]);
  });

  test("a responsive inset is validated like a plain one", () => {
    expect(() => validatePageConfig("./a.tsx", { topInset: { base: 48, md: 0 } })).not.toThrow();
    expect(() => validatePageConfig("./a.tsx", { topInset: { md: 0 } as never })).toThrow();
    expect(() => validatePageConfig("./a.tsx", { topInset: { base: 48, tablet: 0 } as never })).toThrow();
    expect(() => validatePageConfig("./a.tsx", { topInset: { base: -1 } })).toThrow();
  });

  test("on the web a declared safe area is left to env(), and a page that declares none has none", () => {
    expect(resolvePageState({ ...web, configChain: [{ safeArea: true }] }).safeAreaEnv).toEqual({
      top: true,
      bottom: true,
    });
    expect(resolvePageState({ ...web, configChain: [{ safeArea: "bottom" }] }).safeAreaEnv).toEqual({
      top: false,
      bottom: true,
    });
    expect(resolvePageState({ ...web, configChain: [] }).safeAreaEnv).toBeUndefined();
    expect(
      resolvePageState({ ...web, platform: "ios", configChain: [{ safeArea: true }] }).safeAreaEnv,
    ).toBeUndefined();
  });
});

describe("a transition by width", () => {
  const web = { path: "/office/inbox", platform: "web", deviceSafeArea: { top: 0, bottom: 0 } } as const;
  const transition = { base: "stack", lg: "none" } as const;

  test("resolves at the width it is given, at `base` without one, and keeps its spec", () => {
    const at = (width?: number) => resolvePageState({ ...web, configChain: [{ transition }], width });
    expect([at(), at(1023), at(1024), at(1600)].map((state) => state.transition)).toEqual([
      "stack",
      "stack",
      "none",
      "none",
    ]);
    expect(at(1024).responsiveTransition).toEqual(transition);
    expect(resolvePageState({ ...web, configChain: [{ transition: "stack" }] })).not.toHaveProperty(
      "responsiveTransition",
    );
  });

  test("a swipe back is on where the page slides, by default on iOS and where the page asks for it", () => {
    const gestureAt = (width: number, platform: "ios" | "web", gesture?: boolean) =>
      resolvePageState({
        ...web,
        platform,
        configChain: [{ transition, ...(gesture === undefined ? {} : { gesture }) }],
        width,
      }).gesture;
    expect([gestureAt(390, "ios"), gestureAt(1280, "ios")]).toEqual([true, false]);
    expect([gestureAt(390, "web"), gestureAt(1280, "web")]).toEqual([false, false]);
    expect([gestureAt(390, "web", true), gestureAt(1280, "web", true)]).toEqual([true, false]);
    expect([gestureAt(390, "ios", false), gestureAt(1280, "ios", false)]).toEqual([false, false]);
    expect(resolvePageState({ ...web, configChain: [{ transition: "none", gesture: true }] }).gesture).toBe(true);
  });

  test("a page's own takes the place of its layout's whole, by width or not", () => {
    const resolved = (...configChain: PageConfig[]) => resolvePageState({ ...web, configChain, width: 1280 });
    expect(resolved({ transition }, { transition: "fade" })).toMatchObject({ transition: "fade" });
    expect(resolved({ transition }, { transition: "fade" })).not.toHaveProperty("responsiveTransition");
    expect(resolved({ transition: "fade" }, { transition }).transition).toBe("none");
  });

  test("is validated as a plain one is, at each width", () => {
    expect(() => validatePageConfig("./a.tsx", { transition })).not.toThrow();
    expect(() => validatePageConfig("./a.tsx", { transition: { lg: "none" } as never })).toThrow(
      'unsupported pageConfig.transition {"lg":"none"} in ./a.tsx: it is one of none, fade, bottomUp, stack, scaleOut, or { base',
    );
    expect(() => validatePageConfig("./a.tsx", { transition: { base: "stack", tablet: "none" } as never })).toThrow();
    expect(() => validatePageConfig("./a.tsx", { transition: { base: "stack", lg: "slide" } as never })).toThrow();
  });
});

describe("previousPageStays", () => {
  test("is milliseconds or `untilDrawn`, held by a layout for its pages, and left out where nothing declares it", () => {
    const resolved = (...configChain: PageConfig[]) =>
      resolvePageState({ path: "/a/b", platform: "web", deviceSafeArea: { top: 0, bottom: 0 }, configChain });
    expect(resolved({ previousPageStays: "untilDrawn" }, { cache: true }).previousPageStays).toBe("untilDrawn");
    expect(resolved({ previousPageStays: "untilDrawn" }, { previousPageStays: 0 }).previousPageStays).toBe(0);
    expect(resolved({ cache: true })).not.toHaveProperty("previousPageStays");
  });

  test("is refused as anything else", () => {
    for (const previousPageStays of [0, 5000, "untilDrawn"] as const)
      expect(() => validatePageConfig("./a.tsx", { previousPageStays })).not.toThrow();
    for (const previousPageStays of [-1, Number.POSITIVE_INFINITY, "forever", true])
      expect(() => validatePageConfig("./a.tsx", { previousPageStays: previousPageStays as never })).toThrow(
        'pageConfig.previousPageStays in ./a.tsx must be a non-negative number of milliseconds or "untilDrawn".',
      );
  });
});

describe("remount", () => {
  test("is `false` on a page that stays mounted, held by a layout for its pages, and left out of any other", () => {
    const resolved = (...configChain: PageConfig[]) =>
      resolvePageState({ path: "/a/b", platform: "web", deviceSafeArea: { top: 0, bottom: 0 }, configChain });
    expect(resolved({ remount: false }, { transition: "none" }).remount).toBe(false);
    for (const chain of [[{}], [{ remount: true }], [{ remount: false }, { remount: true }]])
      expect(resolved(...chain)).not.toHaveProperty("remount");
  });

  test("is refused as anything but a boolean", () => {
    for (const remount of [true, false]) expect(() => validatePageConfig("ok.tsx", { remount })).not.toThrow();
    expect(() => validatePageConfig("bad.tsx", { remount: "no" as never })).toThrow(
      "pageConfig.remount in bad.tsx must be a boolean.",
    );
  });
});

describe("breakpoints", () => {
  test("queries the width a Tailwind variant matches from, or the widths below it", () => {
    expect(breakpointQuery("md")).toBe("(width >= 48rem)");
    expect(breakpointQuery("sm", { below: true })).toBe("(width < 40rem)");
  });

  test("ui/styles.css switches a responsive frame's insets at exactly these widths, in this order", () => {
    const css = readFileSync(new URL("../ui/styles.css", import.meta.url), "utf8");
    const switches = [
      ...css.matchAll(
        /@media \(width >= (\d+)rem\) \{\s*\[data-akan-frame-responsive\] \{\s*--akan-top-inset: var\(--akan-top-inset-([\w-]+)\);/g,
      ),
    ];

    expect(switches.map(([, rem, name]) => [name, Number(rem)])).toEqual(
      insetBreakpoints.map(([name, rem]) => [name, rem]),
    );
  });
});

test("a layout's `keep` stays its own: the pages and layouts under it do not inherit it", () => {
  expect(mergePageConfigs([{ keep: true, transition: "none" }, { cache: true }])).toEqual({
    transition: "none",
    cache: true,
  });
});
