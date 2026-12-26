"use client";
import { debugFrame, normalizeDeepLinkHref, router as clientRouter } from "akanjs/client";
import { app, appState, desktopPlatform, isNativeApp, isNativeShell, push } from "akanjs/client/native";
import type { WindowHandle } from "akanjs/client/native/window";
import { OpenSurfaces } from "./openSurfaces";

export interface NativeBackState {
  path: string;
  keyboardHeight: number;
  keyboardVisible: boolean;
  router: { back: () => void };
}

export interface NativeBackProgress {
  phase: "started" | "progressed" | "cancelled";
  progress: number;
}

interface NativeNavigationOptions {
  historyIdx: () => number;
  backState: () => NativeBackState;
  /** A back press while the keyboard is up only puts it away. */
  dismissKeyboard: () => unknown;
  /** Android 14+: the swipe of a back this page will take, before it commits or is let go. */
  onBackProgress?: (progress: NativeBackProgress) => void;
  onMemoryWarning?: () => void;
}

/** A native shell's deep links, push taps and Android back button, for the CSR frame that owns the history. */
export class NativeNavigation {
  //? An index that sends a page straight back (a signed-out visitor's home redirecting to the sign-in) would keep every
  //? back on that page: a fallback that only redirects until it is on the page it left leaves the app instead.
  static #fallingBack: { navigation: NativeNavigation; path: string; navigations: number; redirects: number } | null =
    null;
  #mountedAt = Date.now();
  #handled: { href: string; handledAt: number } | null = null;
  #didResetStack = false;
  #backEnabled = true;

  constructor(readonly options: NativeNavigationOptions) {}

  //? A push that opens the page on screen is not shown in front: the chat a person is reading does not banner its own
  //? messages. A push names its page as `data.url`, spelled with or without the locale and the target's basePath.
  showPushesExcept(pathname: string) {
    if (!isNativeShell() || !push.isSupported("setForegroundPresentation")) return;
    const withoutLang = pathname.replace(/^\/[^/]+/, "") || "/";
    const basePath = window.__AKAN_MOBILE_TARGET__?.basePath?.replace(/^\/+|\/+$/g, "");
    const withoutBasePath =
      basePath && withoutLang.startsWith(`/${basePath}`) ? withoutLang.slice(basePath.length + 1) || "/" : withoutLang;
    void push
      .setForegroundPresentation({
        banner: true,
        list: true,
        sound: true,
        badge: true,
        except: { key: "url", values: [...new Set([pathname, withoutLang, withoutBasePath])] },
      })
      .catch(() => undefined);
  }

  listen() {
    const desktop = desktopPlatform();
    //? The runtime hides a push that arrives with the app in front unless asked; shown, it can be tapped like any other.
    if (isNativeShell() && push.isSupported("setForegroundPresentation"))
      void push
        .setForegroundPresentation({ banner: true, list: true, sound: true, badge: true })
        .catch(() => undefined);
    if (desktop) {
      const stops = [this.#listenDesktopLinks()];
      //? WebView2 walks history on Alt+← and the mouse back button by itself; WKWebView leaves both to the app.
      if (desktop === "macos") stops.push(this.#listenMacBack());
      return () => {
        for (const stop of stops) stop();
      };
    }
    if (!isNativeApp()) return () => undefined;
    const stops = [
      app.listen("urlOpen", ({ url }) => {
        this.openDeepLink(url);
      }),
      app.listen("backButton", () => {
        this.back();
      }),
      app.listen("backProgress", ({ phase, progress }) => {
        //? A back that will close a dialog does not leave the page, so the page shows no swipe of its own.
        if (OpenSurfaces.takesBack()) return;
        if (phase !== "progressed") debugFrame("native.backProgress", { phase });
        this.options.onBackProgress?.({ phase, progress });
      }),
      OpenSurfaces.listen(() => this.syncBack()),
      appState.listen("memoryWarning", ({ level }) => {
        debugFrame("native.memoryWarning", { level });
        this.options.onMemoryWarning?.();
      }),
      push.listen("action", ({ message }) => {
        this.openPushLink(message.data.url);
      }),
    ];
    //? After the listen above reaches the shell: a new back listener starts enabled there, and would undo this.
    const syncing = setTimeout(() => this.syncBack(true), 0);
    return () => {
      clearTimeout(syncing);
      for (const stop of stops) stop();
    };
  }

  /**
   * Tells an Android shell whether back is the page's right now: the keyboard is up, a dialog or sheet is open, there
   * is history, or the index is still to come. Otherwise the system takes it and shows its own back-to-home animation.
   */
  syncBack(force = false) {
    this.#leaveIfSentBack();
    if (!isNativeApp() || !app.isSupported("setBackEnabled")) return;
    const backState = this.options.backState();
    const enabled =
      backState.keyboardVisible ||
      OpenSurfaces.takesBack() ||
      this.options.historyIdx() > 0 ||
      !this.#leavesApp(backState.path);
    if (!force && enabled === this.#backEnabled) return;
    this.#backEnabled = enabled;
    void app.setBackEnabled({ enabled }).catch(() => undefined);
  }

  //? The runtime holds every link, the launch one included, until a listener takes it; the first one right after
  //? mount is the launch link, which starts a fresh stack.
  openDeepLink(url: string) {
    const href = normalizeDeepLinkHref(url);
    const now = Date.now();
    const lastHandled = this.#handled;
    const resetStack = !lastHandled && now - this.#mountedAt < 5000;
    if (lastHandled?.href === href && now - lastHandled.handledAt < 1000) return;
    this.#handled = { href, handledAt: now };
    debugFrame("native.deepLink", {
      href,
      resetStack,
      historyIdx: this.options.historyIdx(),
      mountedForMs: now - this.#mountedAt,
      routerReady: clientRouter.isInitialized,
    });
    if (resetStack) this.#didResetStack = true;
    clientRouter.enterDeepLink(href, { resetStack, scrollToTop: true });
  }

  /** Stays on the page when it is the one on screen: a second share joins what the person is already looking at. */
  openIncoming(page: string) {
    if (NativeNavigation.#homeRelative(this.options.backState().path) === page.split(/[?#]/, 1)[0]) return;
    this.openDeepLink(page);
  }

  //? Only an in-app path is followed: a push names a route, and an absolute URL would be read as one on any host.
  openPushLink(url: unknown) {
    if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) {
      debugFrame("native.pushLink.skipped", { url: typeof url === "string" ? url : null });
      return;
    }
    this.openDeepLink(url);
  }

  back() {
    const backState = this.options.backState();
    debugFrame("native.backButton", {
      historyIdx: this.options.historyIdx(),
      path: backState.path,
      keyboardHeight: backState.keyboardHeight,
    });
    if (backState.keyboardVisible) {
      void this.options.dismissKeyboard();
      return;
    }
    if (OpenSurfaces.closeForBack()) return;
    const idx = this.options.historyIdx();
    if (idx > 0) {
      backState.router.back();
      const comeBack = () => this.options.onBackProgress?.({ phase: "cancelled", progress: 0 });
      //? With a page still on its way, a back gives that move up and leaves the page on screen.
      const comeBackIfShown = () => (this.options.historyIdx() === idx ? comeBack() : undefined);
      void clientRouter.navigation().then(comeBackIfShown, comeBack);
      return;
    }
    if (this.#leavesApp(backState.path)) {
      void app.exit().catch(() => undefined);
      return;
    }
    clientRouter.backOrFallback(window.__AKAN_MOBILE_TARGET__?.indexPath ?? "/", { scrollToTop: false });
    NativeNavigation.#fallingBack = {
      navigation: this,
      path: backState.path,
      navigations: clientRouter.navigationCount(),
      redirects: clientRouter.redirectCount(),
    };
  }

  /** The frame's word that a move was sent back to the page on screen before it showed, as a refusing guard does. */
  static turnedBack() {
    const fallingBack = NativeNavigation.#fallingBack;
    if (fallingBack) fallingBack.navigation.#leaveIfSentBack();
  }

  //? A move of the visitor's own since the fallback ends it; a redirect is the index (or a guard on the way) answering.
  #leaveIfSentBack() {
    const fallingBack = NativeNavigation.#fallingBack;
    if (fallingBack?.navigation !== this) return;
    const redirects = clientRouter.redirectCount() - fallingBack.redirects;
    if (clientRouter.navigationCount() - fallingBack.navigations !== redirects) {
      NativeNavigation.#fallingBack = null;
      return;
    }
    if (!redirects || this.options.historyIdx() > 0 || this.options.backState().path !== fallingBack.path) return;
    NativeNavigation.#fallingBack = null;
    void app.exit().catch(() => undefined);
  }

  //? a stack a deep link started has nothing under it, so back leaves the app rather than inventing a history
  #leavesApp(path: string) {
    return this.#didResetStack || NativeNavigation.isHome(path);
  }

  static isHome(path: string) {
    const fallbackPath = (window.__AKAN_MOBILE_TARGET__?.indexPath ?? "/").split(/[?#]/, 1)[0] || "/";
    return NativeNavigation.#homeRelative(path) === fallbackPath;
  }

  //? The runtime hands a link, and a tap on a push, to the most recently focused window that listens, so a companion
  //? window stays out of it.
  #listenDesktopLinks() {
    const stops: (() => void)[] = [];
    let live = true;
    void import("akanjs/client/native/window")
      .then(async ({ appWindow, currentWindowId, getCurrentWindow }) => {
        const windows = await appWindow.list().catch(() => []);
        if (!live || windows.find((window) => window.id === currentWindowId)?.auxiliary) return;
        const comeForward = () => void NativeNavigation.#bringToFront(getCurrentWindow()).catch(() => undefined);
        stops.push(
          app.listen("urlOpen", ({ url }) => {
            comeForward();
            this.openDeepLink(url);
          }),
        );
        if (push.isSupported("register"))
          stops.push(
            push.listen("action", ({ message }) => {
              comeForward();
              this.openPushLink(message.data.url);
            }),
          );
      })
      .catch(() => undefined);
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }

  static async #bringToFront(window: WindowHandle) {
    const { minimized } = await window.show();
    if (minimized) await window.restore();
    await window.focus();
  }

  #listenMacBack() {
    const onKey = (event: KeyboardEvent) => {
      if (!NativeNavigation.isMacBackKey(event) || NativeNavigation.#isEditing(event.target)) return;
      event.preventDefault();
      this.options.backState().router.back();
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button !== 3) return;
      event.preventDefault();
      this.options.backState().router.back();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }

  static isMacBackKey({
    key,
    metaKey,
    altKey,
    ctrlKey,
    shiftKey,
  }: Pick<KeyboardEvent, "key" | "metaKey" | "altKey" | "ctrlKey" | "shiftKey">) {
    return metaKey && !altKey && !ctrlKey && !shiftKey && (key === "[" || key === "ArrowLeft");
  }

  //? ⌘← moves the caret to the start of the line and ⌘[ outdents in an editor, so a field keeps both.
  static #isEditing(target: EventTarget | null) {
    return (
      target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    );
  }

  //* The frame reports its route pattern (`/:lang/<basePath>/…`); the target's indexPath is relative to the basePath.
  static #homeRelative(routePath: string) {
    const basePath = window.__AKAN_MOBILE_TARGET__?.basePath?.replace(/^\/+|\/+$/g, "");
    const segments = routePath.split("/").filter(Boolean);
    if (segments[0] === ":lang") segments.shift();
    if (basePath && segments[0] === basePath) segments.shift();
    return `/${segments.join("/")}`;
  }
}
