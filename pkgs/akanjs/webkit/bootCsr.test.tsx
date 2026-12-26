import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ReactElement } from "react";
import { breakpointAt, insetBreakpoints } from "../client/frameConfig";
import { csrClientBase } from "./hookHarness.fixture";

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalEnv = { ...process.env };

const deviceState = {
  lang: "en",
  platform: "web",
  loadPaths: [] as string[],
};
const storageState = {
  jwt: null as string | null,
};
const initAuthCalls: unknown[] = [];
interface FailureProps {
  error?: unknown;
  onRetry?: () => void;
}
interface DrawnRoot {
  options?: { onUncaughtError?: (error: unknown) => void };
  drawn: ReactElement<FailureProps>[];
}
const drawnRoots: DrawnRoot[] = [];

const setRequiredEnv = () => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
};

beforeAll(() => {
  setRequiredEnv();
  mock.module("akanjs/client", () => ({
    ...csrClientBase(),
    router: {
      state: {},
      set: () => undefined,
      emit: () => undefined,
      on: () => undefined,
      off: () => undefined,
    },
    Device: {
      load: async () => {
        deviceState.loadPaths.push(window.location.pathname);
        return {
          lang: deviceState.lang,
          info: { platform: deviceState.platform },
          topSafeArea: 11,
          bottomSafeArea: 22,
        };
      },
      getDevice: () => ({
        info: { platform: deviceState.platform },
      }),
    },
    Translator: {
      getActiveLocale: () => undefined,
      getActivePath: () => undefined,
      hydrateMacroTranslations: () => undefined,
      isHydrated: () => true,
      markHydrated: () => undefined,
      seed: () => undefined,
      setActiveLocale: () => undefined,
      setActivePath: () => undefined,
    },
    // `akanjs/store` reads the auth token to scope a form draft, so the barrel links this even here.
    getAuthToken: () => undefined,
    getSessionClaims: () => undefined,
    getExplicitPageConfigKeys: () => ({}),
    breakpointAt,
    insetBreakpoints,
    normalizeDeepLinkHref: (href: string) => href,
    getPathInfo: (requestUrl: string, lang: string, prefix: string) => {
      const [urlWithoutHash, hash = ""] = requestUrl.split("#");
      const [url, search = ""] = urlWithoutHash.split("?");
      const langLength = lang.length + 1;
      const pathWithSubRoute = url === `/${lang}` ? "/" : url.startsWith(`/${lang}/`) ? url.slice(langLength) : url;
      const prefixLength = prefix ? prefix.length + 1 : 0;
      const path = !prefixLength
        ? pathWithSubRoute
        : pathWithSubRoute === `/${prefix}`
          ? "/"
          : pathWithSubRoute.startsWith(`/${prefix}`)
            ? pathWithSubRoute.slice(prefixLength)
            : pathWithSubRoute;
      const subRoute = prefix ? `/${prefix}` : "";
      const pathname = path.startsWith("http")
        ? path
        : path === "/"
          ? `/${lang}${subRoute}`
          : `/${lang}${subRoute}${path}`;
      const href = `${pathname}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
      return { path, pathname, hash, search, href };
    },
    debugFrame: () => undefined,
    initAuth: (option: unknown) => void initAuthCalls.push(option),
    readCssSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
    resolvePageState: ({
      configChain = [],
      platform,
    }: {
      configChain?: Array<{
        transition?: string;
        safeArea?: boolean;
        topInset?: number;
        bottomInset?: number;
      }>;
      platform: string;
    }) => {
      const config = Object.assign({}, ...configChain);
      return {
        transition: config.transition ?? "none",
        topSafeArea: config.safeArea === false || platform === "android" ? 0 : 11,
        bottomSafeArea: config.safeArea === false || platform === "android" ? 0 : 22,
        topInset: config.topInset ?? 0,
        bottomInset: config.bottomInset ?? 0,
        gesture: true,
        cache: false,
      };
    },
    getStoredAuthToken: async () => storageState.jwt ?? undefined,
    validatePageConfig: () => undefined,
    //? The fixtures are bare named-export modules, which the real resolver would refuse as no chain.
    resolveRouteModule: (mod: unknown) => ({ module: mod }),
  }));
  mock.module("react-dom/client", () => ({
    createRoot: (_el: unknown, options?: DrawnRoot["options"]) => {
      const root: DrawnRoot = { options, drawn: [] };
      drawnRoots.push(root);
      return { render: (element: ReactElement<FailureProps>) => void root.drawn.push(element) };
    },
  }));
  mock.module("@react-spring/web", () => ({
    useSpringValue: () => ({ to: () => 0, start: async () => undefined }),
  }));
  mock.module("@use-gesture/react", () => ({
    useDrag: () => () => ({}),
  }));
});

const installWindow = ({
  href,
  replace,
  root = true,
}: {
  href: string;
  replace?: (href: string) => void;
  root?: boolean;
}) => {
  const url = new URL(href);
  const body = { style: {} } as HTMLBodyElement;
  const document = {
    body,
    documentElement: { lang: "en" },
    getElementById: (id: string) => (root && id === "root" ? ({ nodeType: 1 } as HTMLElement) : null),
    title: "test",
  } as unknown as Document;
  const window = {
    document,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    location: {
      href,
      origin: url.origin,
      host: url.host,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      replace: replace ?? (() => undefined),
    },
    history: {
      state: null,
      replaceState: (_state: unknown, _unused: string, next: string) => {
        const nextUrl = new URL(next, url);
        Object.assign(window.location, {
          href: nextUrl.href,
          pathname: nextUrl.pathname,
          search: nextUrl.search,
          hash: nextUrl.hash,
        });
      },
    },
  } as unknown as Window & typeof globalThis;
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  Object.defineProperty(globalThis, "location", { value: window.location, configurable: true });
};

afterEach(() => {
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  Object.defineProperty(globalThis, "document", { value: originalDocument, configurable: true });
  Object.defineProperty(globalThis, "location", { value: originalWindow?.location, configurable: true });
  process.env = { ...originalEnv };
  setRequiredEnv();
  deviceState.lang = "en";
  deviceState.platform = "web";
  deviceState.loadPaths.length = 0;
  storageState.jwt = null;
  initAuthCalls.length = 0;
  drawnRoots.length = 0;
});

describe("bootCsr", () => {
  test("exits early on 404 before route loading", async () => {
    installWindow({ href: "https://example.test/404" });
    let loaded = false;
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({
      "./_index.tsx": async () => {
        loaded = true;
        return { default: () => null };
      },
    });

    expect(loaded).toBe(false);
    expect(document.body.style.overflow).toBe("hidden");
  });

  test("an error above every page puts a failure in the emptied root, whose retry draws the app again", async () => {
    installWindow({ href: "https://example.test/en/home" });
    const reported = spyOn(globalThis, "reportError").mockImplementation(() => undefined);
    const { bootCsr } = await import("./bootCsr");
    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });
    const [root] = drawnRoots;
    const broken = new Error("the frame broke");

    root?.options?.onUncaughtError?.(broken);
    await Bun.sleep(5);
    expect(reported).toHaveBeenCalledWith(broken);
    expect(root?.drawn.map(({ props }) => props.error)).toEqual([undefined, broken]);
    root?.drawn[1]?.props.onRetry?.();
    expect(root?.drawn[2]?.type).toBe(root?.drawn[0]?.type);
    reported.mockRestore();
  });

  test("a start that fails says so in the root and still rejects", async () => {
    installWindow({ href: "https://example.test/en/home" });
    const { bootCsr } = await import("./bootCsr");
    const missing = new Error("the texts did not come");
    const dictionaries = new Proxy(
      {},
      {
        get: () => {
          throw missing;
        },
        ownKeys: () => {
          throw missing;
        },
      },
    );

    await expect(bootCsr({ "./_index.tsx": async () => ({ default: () => null }) }, { dictionaries })).rejects.toBe(
      missing,
    );
    expect(drawnRoots.flatMap(({ drawn }) => drawn.map(({ props }) => props.error))).toEqual([missing]);
  });

  test("restores the stored token, or with none stored lets initAuth read the session cookie", async () => {
    installWindow({ href: "https://example.test/en/home" });
    const { bootCsr } = await import("./bootCsr");

    storageState.jwt = "stored";
    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });
    storageState.jwt = null;
    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(initAuthCalls).toEqual([{ jwt: "stored" }, {}]);
  });

  test("reads the dictionary file of the device's locale before it renders, and no other locale's", async () => {
    installWindow({ href: "https://example.test/ko/home" });
    deviceState.lang = "ko";
    const { bootCsr } = await import("./bootCsr");
    const { TranslatorState } = await import("../client/translatorState");
    const root = await mkdtemp(path.join(os.tmpdir(), "akan-boot-csr-"));
    const fileOf = async (lang: string, title: string) => {
      const file = path.join(root, `${lang}.js`);
      await writeFile(file, `export const lang = "${lang}";\nexport default {"app":{"title":{"t":"${title}"}}};\n`);
      return file;
    };
    const dictionaries = { en: await fileOf("en", "Title"), ko: await fileOf("ko", "제목") };

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) }, { dictionaries });

    const { langDictionaryMap, replacedByLang } = TranslatorState.get();
    expect(langDictionaryMap.get("ko")?.app?.title).toEqual({ t: "제목" });
    expect(langDictionaryMap.has("en")).toBe(false);
    langDictionaryMap.delete("ko");
    replacedByLang.delete("ko");
    delete TranslatorState.get().locales;
    await rm(root, { recursive: true, force: true });
  });

  test("names the device's language on the document before the first page draws", async () => {
    installWindow({ href: "https://example.test/ko/home" });
    deviceState.lang = "ko";
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(document.documentElement.lang).toBe("ko");
  });

  test("records this start's reads for the next when the build's page replays them, and not otherwise", async () => {
    installWindow({ href: "https://example.test/en/home" });
    const { bootCsr } = await import("./bootCsr");
    const { BootReads } = await import("../fetch/client/bootReads");
    const pages = { "./_index.tsx": async () => ({ default: () => null }) };

    const drawnAtEnd: number[] = [];
    const booted = spyOn(BootReads, "booted").mockImplementation(() => void drawnAtEnd.push(drawnRoots.length));
    BootReads.install();
    await bootCsr(pages);
    expect(drawnAtEnd).toEqual([1]);
    booted.mockRestore();
    expect(BootReads.sent("https://example.test/api/self", {})).toBeNull();
    await bootCsr(pages, { bootReads: true });
    expect(BootReads.sent("https://example.test/api/self", {})).not.toBeNull();
    BootReads.forget(BootReads.storageKeyOf("test"));
  });

  test("redirects to language-prefixed path when missing language prefix", async () => {
    const replacements: string[] = [];
    installWindow({ href: "https://example.test/home?a=1#top", replace: (href) => replacements.push(href) });
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({
      "./_index.tsx": async () => ({ default: () => null }),
    });

    expect(replacements).toEqual(["/en/home?a=1#top"]);
  });

  test("under a host's mount the language redirect stays below it", async () => {
    const holder = globalThis as { __AKAN_MOUNT__?: string };
    holder.__AKAN_MOUNT__ = "/apps/ticket";
    try {
      const replacements: string[] = [];
      installWindow({
        href: "https://example.test/apps/ticket/home?a=1#top",
        replace: (href) => replacements.push(href),
      });
      const { bootCsr } = await import("./bootCsr");

      await bootCsr({
        "./_index.tsx": async () => ({ default: () => null }),
      });

      expect(replacements).toEqual(["/apps/ticket/en/home?a=1#top"]);
    } finally {
      delete holder.__AKAN_MOUNT__;
    }
  });

  test("initializes mobile target from the dev start URL", async () => {
    const replacements: string[] = [];
    installWindow({
      href: "https://example.test/en/?csr=true&akanMobileTarget=default&akanMobileBasePath=minimal&akanMobileIndexPath=/explore",
      replace: (href) => replacements.push(href),
    });
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({
      "./_index.tsx": async () => ({ default: () => null }),
    });

    expect(window.__AKAN_MOBILE_TARGET__).toEqual({ name: "default", basePath: "minimal", indexPath: "/explore" });
    expect(replacements).toEqual([]);
  });

  test("a dev build swaps the default locale it opened on for the device's, and drops the marker", async () => {
    deviceState.lang = "ko";
    const replacements: string[] = [];
    installWindow({
      href: "https://example.test/en/office?csr=true&akanMobileTarget=office&akanMobileLang=device&akanMobileBasePath=office#top",
      replace: (href) => replacements.push(href),
    });
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(deviceState.loadPaths).toEqual(["/office"]);
    expect(window.location.pathname).toBe("/ko/office");
    expect(window.location.search).toBe("?csr=true&akanMobileTarget=office&akanMobileBasePath=office");
    expect(window.location.hash).toBe("#top");
    expect(replacements).toEqual([]);
  });

  test("a dev build opened on its bare home lands on the target's home in the device's language", async () => {
    deviceState.lang = "ko";
    installWindow({ href: "https://example.test/en?csr=true&akanMobileTarget=default&akanMobileLang=device" });
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(window.location.pathname).toBe("/ko");
    expect(window.location.search).toBe("?csr=true&akanMobileTarget=default");
  });

  test("keeps the language a dev page reloads on once the marker is gone", async () => {
    deviceState.lang = "en";
    installWindow({
      href: "https://example.test/ko/office?csr=true&akanMobileTarget=office&akanMobileBasePath=office",
    });
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(deviceState.loadPaths).toEqual(["/ko/office"]);
    expect(window.location.pathname).toBe("/ko/office");
  });

  test("starts a release bundle opened at / on the target's home, without a reload", async () => {
    const cases = [
      { target: { name: "default", indexPath: "/explore" }, home: "/en/explore" },
      { target: { name: "default", basePath: "minimal" }, home: "/en/minimal" },
      { target: { name: "default", basePath: "/minimal/", indexPath: "explore" }, home: "/en/minimal/explore" },
      { target: { name: "default" }, home: "/en" },
    ];
    for (const { target, home } of cases) {
      const replacements: string[] = [];
      installWindow({ href: "app://localhost/", replace: (href) => replacements.push(href) });
      window.__AKAN_MOBILE_TARGET__ = target;
      const { bootCsr } = await import("./bootCsr");

      await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

      expect(window.location.pathname).toBe(home);
      expect(replacements).toEqual([]);
    }
  });

  test("a release bundle starts on an indexPath's query and hash, the shell's own query after it", async () => {
    installWindow({ href: "app://localhost/?from=launch" });
    window.__AKAN_MOBILE_TARGET__ = { name: "default", basePath: "minimal", indexPath: "/explore?tab=new#top" };
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(window.location.pathname).toBe("/en/minimal/explore");
    expect(window.location.search).toBe("?tab=new&from=launch");
    expect(window.location.hash).toBe("#top");
  });

  test("a release bundle opened at / takes up the stack it was left on once the auth says whose it is", async () => {
    const { CsrStack } = await import("./CsrStack");
    const resumedAfter: number[] = [];
    const resume = spyOn(CsrStack, "resume").mockImplementation(() => resumedAfter.push(initAuthCalls.length) > 0);
    const starts = [
      { href: "app://localhost/", target: { name: "default" }, resumed: [1] },
      { href: "app://localhost/en/inbox", target: { name: "default" }, resumed: [] },
      { href: "https://example.test/en/inbox", target: undefined, resumed: [] },
    ];
    for (const { href, target, resumed } of starts) {
      resumedAfter.length = 0;
      initAuthCalls.length = 0;
      installWindow({ href });
      window.__AKAN_MOBILE_TARGET__ = target;
      const { bootCsr } = await import("./bootCsr");

      await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

      expect(resumedAfter).toEqual(resumed);
    }
    resume.mockRestore();
  });

  test("leaves a path the shell opened below / to the router", async () => {
    installWindow({ href: "app://localhost/en/inbox?tab=1" });
    window.__AKAN_MOBILE_TARGET__ = { name: "default", indexPath: "/explore" };
    const { bootCsr } = await import("./bootCsr");

    await bootCsr({ "./_index.tsx": async () => ({ default: () => null }) });

    expect(window.location.pathname).toBe("/en/inbox");
    expect(window.location.search).toBe("?tab=1");
  });

  test("replacePages rebuilds the route table in place, and refuses another set of routes", async () => {
    installWindow({ href: "https://example.test/en/home" });
    const { bootCsr, replacePages } = await import("./bootCsr");
    const { CsrRouteTable } = await import("./CsrRouteTable");
    const [index, first, second] = [() => null, () => null, () => null];
    await bootCsr({ "./_index.tsx": async () => ({ default: index }), "./home.tsx": async () => ({ default: first }) });
    const table = CsrRouteTable.active;
    let published = 0;
    table?.subscribe(() => {
      published += 1;
    });
    const renders = () => table?.snapshot().pathRoutes.map((pathRoute) => pathRoute.renderPage.render) ?? [];
    expect(renders()).toContain(first);

    expect(
      await replacePages({
        "./home.tsx": async () => ({ default: second }),
        "./_index.tsx": async () => ({ default: index }),
      }),
    ).toBe(true);
    expect(renders()).toContain(second);
    expect(renders()).not.toContain(first);
    expect(published).toBe(1);

    expect(await replacePages({ "./_index.tsx": async () => ({ default: index }) })).toBe(false);
    expect(renders()).toContain(second);
    expect(published).toBe(1);
  });
});
