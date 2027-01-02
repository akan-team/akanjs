"use client";
import { LangChoice, LocaleTag, parseAkanI18nEnv } from "akanjs/common";
import type { RefObject } from "react";
import { shellBoot } from "../base/shellBoot";
import { ClientRuntimeError } from "./clientRuntimeError";
import { csrLocation } from "./csrLocation";
import { readCssSafeAreaInsets } from "./frameConfig";
import { KeptLang } from "./keptLang";
import type { DeviceInfo } from "./native";

declare global {
  interface Window {
    __AKAN_MOBILE_TARGET__?: {
      name: string;
      basePath?: string;
      indexPath?: string;
      incomingPage?: string;
      allowedServerOrigins?: string[];
    };
  }
}

type NativeModule = typeof import("./native");
type KeyboardRideClass = typeof import("./keyboardRide").KeyboardRide;
type NativeControls = Pick<NativeModule, "haptics" | "keyboard"> & Partial<Pick<NativeModule, "appState">>;
type ProcessEnvLike = { env?: Record<string, string | undefined> };
type DebugPayload = Record<string, unknown>;

const globalWithProcess = globalThis as typeof globalThis & { process?: ProcessEnvLike };

/** @internal Whether the shell left the keyboard to the page; an older shell still pans to the field, so the page must not. */
export const isPageKeyboardAvoidance = () => shellBoot()?.keyboardAvoidance === "page";

//? UIKit moves the keyboard on its private curve 7; this is the cubic-bezier it is usually fitted with.
/** @internal */
export const IOS_KEYBOARD_ANIMATION_EASING = "cubic-bezier(0.38, 0.7, 0.125, 1)";
//? Android's InsetsController moves the IME on PathInterpolator(0.2, 0, 0, 1) once the app watches the animation.
/** @internal */
export const ANDROID_KEYBOARD_ANIMATION_EASING = "cubic-bezier(0.2, 0, 0, 1)";
export const nativeKeyboardEasing = () =>
  shellBoot()?.platform === "android" ? ANDROID_KEYBOARD_ANIMATION_EASING : IOS_KEYBOARD_ANIMATION_EASING;

const KEYBOARD_SETTLE_MS = 300;

const debugSessionId = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
let debugSeq = 0;

const FRAME_TRACE_LIMIT = 2000;
const frameTrace: { seq: number; event: string; details: DebugPayload }[] = [];

const readFrameDebugFlag = () => {
  const fromSearch = new URLSearchParams(window.location.search).get("akanFrameDebug");
  if (fromSearch) return fromSearch;
  try {
    return window.localStorage.getItem("akan:debug:frame");
  } catch {
    // Storage a page cannot read (a sandboxed frame, a stub window) leaves tracing off instead of failing the caller.
    return null;
  }
};

//? Opt-in only: every native dev build carries a mobile target, so keying on one traced every visibility change of
//? every desktop and phone session into its terminal.
//? `memory` keeps the trace off the console: a native dev build mirrors each console call over the bridge, which slows
//? the frame enough to hide a race. Read it back from `window.__AKAN_FRAME_TRACE__`.
const frameDebugMode = (): "console" | "memory" | null => {
  if (typeof window === "undefined") return null;
  const flag = readFrameDebugFlag();
  return flag === "1" ? "console" : flag === "memory" ? "memory" : null;
};

/** @internal */
export function debugFrame(event: string, payload: DebugPayload = {}) {
  const mode = frameDebugMode();
  if (!mode) return;
  debugSeq += 1;
  const details = {
    href: window.location.href,
    now: Math.round(performance.now()),
    ...payload,
  };
  if (mode === "memory") {
    frameTrace.push({ seq: debugSeq, event, details });
    if (frameTrace.length > FRAME_TRACE_LIMIT) frameTrace.splice(0, frameTrace.length - FRAME_TRACE_LIMIT);
    (window as { __AKAN_FRAME_TRACE__?: typeof frameTrace }).__AKAN_FRAME_TRACE__ = frameTrace;
    return;
  }
  // eslint-disable-next-line eslint/no-console -- opt-in tracing, kept at debug so a native terminal files it under debug
  console.debug(`[akan:frame:${debugSessionId}:${debugSeq}] ${event}`, details);
}

interface DeviceInitOption {
  lang: string;
  info: DeviceInfo;
  topSafeArea: number;
  bottomSafeArea: number;
  /** The shell's keyboard, haptics and app state; a page outside a native shell has none. */
  native: NativeControls | null;
}

const webDeviceInfo: DeviceInfo = {
  platform: "web",
  model: "",
  manufacturer: "unknown",
  osName: "unknown",
  osVersion: "",
  isVirtual: false,
  webViewVersion: null,
};

const getRenderMode = () => globalWithProcess.process?.env?.AKAN_PUBLIC_RENDER_ENV ?? "csr";

const getBrowserLanguage = () => globalThis.navigator?.language ?? "en";

/** @internal */
export const isNativeTarget = () => {
  if (typeof window === "undefined") return false;
  return Boolean(window.__AKAN_MOBILE_TARGET__);
};

export const isMobileDevice = () => {
  if (typeof navigator === "undefined") return false;
  if (typeof window !== "undefined" && window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches) return true;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
};

const langInPath = (pathname: string, supportLanguages: string[] | readonly string[]) => {
  const predefinedLangPath = pathname.split("/")[1]?.split("?")[0];
  return supportLanguages.find((language) => language === predefinedLangPath);
};

//? A device can prefer a language the app has no pages for, and a path in it would be a 404.
const supportedLang = (tag: string, supportLanguages: string[] | readonly string[]) => {
  const [code = tag] = tag.split("-");
  if (supportLanguages.length === 0) return code;
  const matched = LocaleTag.match(tag, supportLanguages);
  if (matched) return matched;
  const { defaultLocale } = parseAkanI18nEnv();
  return supportLanguages.includes(defaultLocale) ? defaultLocale : (supportLanguages[0] ?? code);
};

const createWebDevice = ({
  lang,
  supportLanguages,
}: {
  lang?: string;
  supportLanguages: string[] | readonly string[];
}) => {
  const pathname = typeof window === "undefined" ? "" : csrLocation.pathname;
  return new Device({
    lang:
      lang ??
      langInPath(pathname, supportLanguages) ??
      KeptLang.inBrowser(supportLanguages) ??
      supportedLang(getBrowserLanguage(), supportLanguages),
    info: webDeviceInfo,
    topSafeArea: 0,
    bottomSafeArea: 0,
    native: null,
  });
};

export class Device {
  static instance: Device | null = null;
  static async load({
    lang,
    supportLanguages = [],
  }: {
    lang?: string;
    supportLanguages?: string[] | readonly string[];
  }) {
    if (Device.instance) return Device.instance;
    if (getRenderMode() !== "csr" || !isNativeTarget()) {
      Device.instance = createWebDevice({ lang, supportLanguages });
      return Device.instance;
    }
    const [native] = await Promise.all([import("./native"), import("./nativeBoot")]);
    //? a mobile target opened in a browser has no shell to ask
    if (!native.isNativeApp()) {
      Device.instance = createWebDevice({ lang, supportLanguages });
      return Device.instance;
    }
    const key = LangChoice.storageKey;
    KeptLang.keepIn({
      get: async () => (await native.preferences.get({ key })).value,
      set: (value) => native.preferences.set({ key, value }),
    });
    const [info, { tag: languageTag }, keptLang] = await Promise.all([
      native.device.getInfo(),
      native.device.getLanguage(),
      KeptLang.inStore(supportLanguages),
    ]);
    //* The shell writes the insets into --akan-native-safe-area-* before the bundle runs, on both platforms.
    const { top: topSafeArea, bottom: bottomSafeArea } = readCssSafeAreaInsets();
    Device.instance = new Device({
      lang:
        lang ??
        langInPath(window.location.pathname, supportLanguages) ??
        keptLang ??
        supportedLang(languageTag, supportLanguages),
      info,
      topSafeArea,
      bottomSafeArea,
      native: { keyboard: native.keyboard, haptics: native.haptics, appState: native.appState },
    });
    return Device.instance;
  }
  static getDevice() {
    if (!Device.instance) throw new ClientRuntimeError("deviceNotLoaded", "Device is not loaded yet");
    return Device.instance;
  }

  info: DeviceInfo;
  lang: string;
  topSafeArea: number;
  bottomSafeArea: number;
  isMobile = isMobileDevice();
  keyboardAnimationMs = 0;
  keyboardHeight = 0;
  #keyboardSubscribers = new Set<(height: number) => void>();
  #native: NativeControls | null;
  #stopKeyboardListeners: (() => void)[] = [];
  #pageContentRef: RefObject<HTMLDivElement | null> | null = null;

  constructor({ lang, info, topSafeArea, bottomSafeArea, native }: DeviceInitOption) {
    this.info = info;
    this.lang = lang;
    this.topSafeArea = topSafeArea;
    this.bottomSafeArea = bottomSafeArea;
    this.#native = native;
  }
  setPageContentRef(pageContentRef: RefObject<HTMLDivElement | null>) {
    this.#pageContentRef = pageContentRef;
  }
  async hideKeyboard() {
    await this.#native?.keyboard.hide();
  }
  //? Loaded only where the shell left the keyboard to the page, so no web bundle carries it; the keys never rise before
  //? a page that just mounted has it.
  static #keyboardRide: KeyboardRideClass | null = null;
  listenKeyboardChanged(onKeyboardChanged: (height: number) => void) {
    const keyboard = this.#native?.keyboard;
    if (!keyboard) return;
    if (isPageKeyboardAvoidance())
      void import("./keyboardRide").then(({ KeyboardRide }) => {
        Device.#keyboardRide = KeyboardRide;
        KeyboardRide.watchFocus();
      });
    let currentHeight = 0;
    const follow = (event: string, height: number, durationMs: number) => {
      Device.#keyboardRide?.move(height, durationMs);
      debugFrame("keyboard.event", { event, height, previousHeight: currentHeight });
      if (currentHeight === height) return;
      currentHeight = height;
      this.keyboardHeight = height;
      onKeyboardChanged(height);
      for (const subscriber of this.#keyboardSubscribers) subscriber(height);
    };
    //? Android sends no willHide or didHide for keys that went down while the app was away, so the shell's state decides.
    this.#reconcileKeyboard = async (reason: string) => {
      const state = await keyboard.getState().catch(() => null);
      if (!state || state.visible === currentHeight > 0) return;
      follow(reason, state.visible ? state.height : 0, 0);
    };
    let unsettled: ReturnType<typeof setTimeout> | null = null;
    this.#stopKeyboardListeners.push(
      ...(["willShow", "didShow", "willHide", "didHide"] as const).map((event) =>
        keyboard.listen(event, ({ height, duration }) => {
          if (duration > 0) this.keyboardAnimationMs = duration;
          follow(event, height, this.keyboardAnimationMs);
        }),
      ),
      //? The state changes just before the hide it starts; one with no hide after it was the keys leaving unseen.
      keyboard.listen("change", ({ visible }) => {
        if (unsettled) clearTimeout(unsettled);
        unsettled = visible ? null : setTimeout(() => void this.reconcileKeyboard("change"), KEYBOARD_SETTLE_MS);
      }),
      this.#native?.appState?.listen("change", ({ state }) => {
        if (state === "active") void this.reconcileKeyboard("appState");
      }) ?? (() => undefined),
      () => {
        if (unsettled) clearTimeout(unsettled);
        this.#reconcileKeyboard = null;
      },
    );
  }
  #reconcileKeyboard: ((reason: string) => Promise<void>) | null = null;
  /** false where no shell keyboard can be asked. */
  reconcileKeyboard(reason = "reconcile") {
    if (!this.#reconcileKeyboard) return false;
    void this.#reconcileKeyboard(reason);
    return true;
  }
  subscribeKeyboard(onKeyboardChanged: (height: number) => void) {
    this.#keyboardSubscribers.add(onKeyboardChanged);
    return () => {
      this.#keyboardSubscribers.delete(onKeyboardChanged);
    };
  }
  unlistenKeyboardChanged() {
    for (const stop of this.#stopKeyboardListeners.splice(0)) stop();
  }
  async vibrate(type: "light" | "medium" | "heavy" | number = "medium") {
    const haptics = this.#native?.haptics;
    if (!haptics) return;
    if (typeof type === "number") await haptics.vibrate({ duration: type });
    else await haptics.impact({ style: type });
  }
  getScrollTop() {
    if (this.info.platform === "web") return window.scrollY;
    return this.#pageContentRef?.current?.scrollTop ?? 0;
  }
  setScrollTop(scrollTop: number) {
    if (this.info.platform === "web") {
      window.scrollTo({ top: scrollTop });
      return;
    }
    return this.#pageContentRef?.current?.scrollTo({ top: scrollTop });
  }
}
