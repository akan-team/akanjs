"use client";
import {
  ANDROID_KEYBOARD_ANIMATION_EASING,
  debugFrame,
  defaultPageState,
  Device,
  type FrameLayoutState,
  type FramePlatformProfile,
  type FrameSlotRegistration,
  type FrameSnapshot,
  IOS_KEYBOARD_ANIMATION_EASING,
  isPageKeyboardAvoidance,
  type KeyboardAccessoryFrameState,
  type KeyboardFrameState,
  type Location,
  type NavigationIntent,
  type PageState,
  type PathRoute,
  type TransitionAction,
  type TransitionPlan,
  type TransitionType,
} from "akanjs/client";
import { st } from "akanjs/store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAndroidBrowser } from "./isAndroidBrowser";
import { prefersReducedMotion } from "./prefersReducedMotion";

export type FrameSlotMap = Record<string, Record<string, FrameSlotRegistration>>;
export type FrameSlotBucket = "active" | "pending";
export type FrameSlotMapByBucket = Record<FrameSlotBucket, FrameSlotMap>;
export const PENDING_FRAME_READY_TIMEOUT_MS = 80;
export const PENDING_FRAME_READY_MAX_TIMEOUT_MS = 120;
export const STACK_TRANSITION_DURATION_MS = 350;
export const KEYBOARD_SHOW_ANIMATION_DURATION_MS = 420;
export const KEYBOARD_HIDE_ANIMATION_DURATION_MS = 90;
export const KEYBOARD_SHOW_ANIMATION_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
export const KEYBOARD_HIDE_ANIMATION_EASING = "cubic-bezier(0.7, 0, 0.84, 0)";
export { ANDROID_KEYBOARD_ANIMATION_EASING, IOS_KEYBOARD_ANIMATION_EASING };

export const FRAME_Z_INDEX = {
  page: 10,
  previousPage: 0,
  cachedPage: -1,
  topChrome: 1000,
  bottomChrome: 1000,
  keyboard: 1100,
  overlay: 2000,
} as const satisfies FrameLayoutState["zIndex"];

export const clonePageState = (pageState: PageState): PageState => ({ ...pageState });

const resolveFrameSlotHeight = (slot: FrameSlotRegistration) => slot.height ?? slot.estimatedHeight ?? 0;

const getLeafLayout = (pathRoute: PathRoute) => pathRoute.renderLayouts.at(-1);

export function getFrameSlotsForPath(
  pathRoute: PathRoute,
  frameSlots: FrameSlotMap,
  pathRoutes: PathRoute[],
  visiblePaths: Set<string>,
) {
  const routeByPath = new Map(pathRoutes.map((route) => [route.path, route]));
  const targetLeafLayout = getLeafLayout(pathRoute);
  return Object.entries(frameSlots).flatMap(([sourcePath, slotsById]) => {
    const sourceRoute = routeByPath.get(sourcePath);
    const slots = Object.values(slotsById).filter(
      (slot) => visiblePaths.has(sourcePath) || (slot.scope === "layout" && Boolean(slot.cache)),
    );
    if (sourcePath === pathRoute.path) return slots;
    if (!sourceRoute || !targetLeafLayout || getLeafLayout(sourceRoute) !== targetLeafLayout) return [];
    return slots.filter((slot) => slot.scope === "layout");
  });
}

export function applyFrameSlots(
  pathRoute: PathRoute,
  basePageState: PageState,
  frameSlots: FrameSlotMap,
  pathRoutes: PathRoute[],
  visiblePaths: Set<string>,
) {
  const slots = getFrameSlotsForPath(pathRoute, frameSlots, pathRoutes, visiblePaths);
  const pageState = clonePageState(basePageState);
  const explicit = pathRoute.explicitPageConfigKeys ?? {};
  const isKept = !explicit.cache && pageState.remount !== false && slots.some((slot) => slot.cache);
  if (isKept) pageState.cache = true;
  //? An undeclared inset follows the chrome on screen; a keyboard accessory is reserved by the keyboard layout instead.
  for (const side of ["topInset", "bottomInset"] as const) {
    if (explicit[side]) continue;
    const heights = slots
      .filter((slot) => slot.type === side && !isKeyboardAccessorySlot(slot))
      .map(resolveFrameSlotHeight);
    if (heights.length) pageState[side] = Math.max(...heights);
  }
  return pageState;
}

const emptyFrameSlotMap = (): FrameSlotMap => ({});

export function useFrameSlots() {
  const [frameSlotsByBucket, setFrameSlotsByBucket] = useState<FrameSlotMapByBucket>({
    active: emptyFrameSlotMap(),
    pending: emptyFrameSlotMap(),
  });
  const frameSlotId = useRef(0);

  const registerFrameSlot = useCallback(
    (path: string, slot: FrameSlotRegistration, bucket: FrameSlotBucket = "active") => {
      const id = `${slot.source ?? slot.type}-${frameSlotId.current++}`;
      debugFrame("frameSlot.register", { path, id, bucket, slot });
      setFrameSlotsByBucket((prev) => ({
        ...prev,
        [bucket]: {
          ...prev[bucket],
          [path]: {
            ...(prev[bucket][path] ?? {}),
            [id]: slot,
          },
        },
      }));
      return () => {
        debugFrame("frameSlot.unregister", { path, id, bucket, type: slot.type, source: slot.source, role: slot.role });
        setFrameSlotsByBucket((prev) => {
          const pathSlots = prev[bucket][path];
          if (!pathSlots?.[id]) return prev;
          const nextPathSlots = { ...pathSlots };
          delete nextPathSlots[id];
          const nextBucket = { ...prev[bucket] };
          if (Object.keys(nextPathSlots).length > 0) nextBucket[path] = nextPathSlots;
          else delete nextBucket[path];
          return { ...prev, [bucket]: nextBucket };
        });
      };
    },
    [],
  );

  const promotePendingSlots = useCallback(() => {
    setFrameSlotsByBucket((prev) => ({
      active: {
        ...prev.active,
        ...prev.pending,
      },
      pending: emptyFrameSlotMap(),
    }));
  }, []);
  const clearPendingSlots = useCallback(() => {
    setFrameSlotsByBucket((prev) => ({ ...prev, pending: emptyFrameSlotMap() }));
  }, []);

  return {
    frameSlots: frameSlotsByBucket.active,
    pendingFrameSlots: frameSlotsByBucket.pending,
    frameSlotsByBucket,
    registerFrameSlot,
    promotePendingSlots,
    clearPendingSlots,
  };
}

const getCurrentPlatform = () => {
  try {
    return Device.getDevice().info.platform;
  } catch {
    return "web";
  }
};

const reconcileKeyboard = (reason: string) => {
  try {
    return Device.getDevice().reconcileKeyboard(reason);
  } catch {
    return false;
  }
};

const keyboardAnimationMs = () => {
  try {
    return Device.getDevice().keyboardAnimationMs;
  } catch {
    return 0;
  }
};

export function getFramePlatformProfile(): FramePlatformProfile {
  const platform = getCurrentPlatform();
  if (platform === "ios") return "ios";
  if (platform === "android") return "android";
  const isStandalone =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const hasCssSafeArea =
    typeof document !== "undefined" && typeof CSS !== "undefined" && CSS.supports("top: env(safe-area-inset-top)");
  return isStandalone || hasCssSafeArea ? "mobileWeb" : "web";
}

/** Zeroes, for the render that has no window: a `useState` initializer runs during render, server included. */
const emptyViewport = { width: 0, height: 0, visualWidth: 0, visualHeight: 0, visualOffsetTop: 0 };

export function useFrameViewport() {
  const [viewport, setViewport] = useState(() =>
    typeof window === "undefined"
      ? emptyViewport
      : {
          width: window.innerWidth,
          height: window.innerHeight,
          visualWidth: window.visualViewport?.width ?? window.innerWidth,
          visualHeight: window.visualViewport?.height ?? window.innerHeight,
          visualOffsetTop: window.visualViewport?.offsetTop ?? 0,
        },
  );

  const updateViewport = useCallback(
    (reason = "viewport.change") => {
      const visualViewport = window.visualViewport;
      const platform = getCurrentPlatform();
      const usesAkanKeyboardResize = platform === "ios" || platform === "android";
      const width = Math.round(visualViewport?.width ?? window.innerWidth);
      const currentHeight = Math.round(window.innerHeight);
      const stableHeight =
        usesAkanKeyboardResize && width === viewport.width ? Math.max(viewport.height, currentHeight) : currentHeight;
      const nextViewport = {
        width,
        height: usesAkanKeyboardResize ? stableHeight : Math.round(visualViewport?.height ?? window.innerHeight),
        visualWidth: Math.round(visualViewport?.width ?? window.innerWidth),
        visualHeight: Math.round(visualViewport?.height ?? window.innerHeight),
        visualOffsetTop: Math.round(visualViewport?.offsetTop ?? 0),
      };
      setViewport((prev) => {
        if (
          prev.width === nextViewport.width &&
          prev.height === nextViewport.height &&
          prev.visualWidth === nextViewport.visualWidth &&
          prev.visualHeight === nextViewport.visualHeight &&
          prev.visualOffsetTop === nextViewport.visualOffsetTop
        )
          return prev;
        debugFrame(reason, { from: prev, to: nextViewport, platform });
        return nextViewport;
      });
    },
    [viewport.height],
  );

  useEffect(() => {
    updateViewport("viewport.init");
    const onResize = () => updateViewport("viewport.change");
    const onOrientationChange = () => updateViewport("viewport.orientation");
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onOrientationChange);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onOrientationChange);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [updateViewport]);

  return { viewport, updateViewport };
}

const isKeyboardAccessorySlot = (slot: FrameSlotRegistration) => slot.role === "keyboardAccessory";

export function getKeyboardAccessorySlots(path: string, frameSlots: FrameSlotMap) {
  return Object.values(frameSlots[path] ?? {}).filter(isKeyboardAccessorySlot);
}

export function resolveKeyboardAccessoryHeight(path: string, frameSlots: FrameSlotMap) {
  return Math.max(0, ...getKeyboardAccessorySlots(path, frameSlots).map(resolveFrameSlotHeight));
}

export function hasKeyboardStickySlot(path: string, frameSlots: FrameSlotMap) {
  return getKeyboardAccessorySlots(path, frameSlots).length > 0;
}

export function hasBottomAnchoredKeyboardSlot(path: string, frameSlots: FrameSlotMap) {
  return getKeyboardAccessorySlots(path, frameSlots).some((slot) => slot.contentAnchor === "bottom");
}

export function resolveKeyboardFrame({
  keyboardHeight,
  visualViewportKeyboardHeight,
  platformProfile,
  sticky,
  freeze,
  pageAvoidsKeyboard = false,
  nativeAnimationDuration = 0,
}: {
  keyboardHeight: number;
  bottomSafeArea: number;
  visualViewportKeyboardHeight: number;
  platformProfile: FramePlatformProfile;
  sticky: boolean;
  freeze?: boolean;
  pageAvoidsKeyboard?: boolean;
  nativeAnimationDuration?: number;
}): KeyboardFrameState {
  const useVisualViewportHeight =
    platformProfile === "android" && !pageAvoidsKeyboard && visualViewportKeyboardHeight > 0;
  const visualFallbackHeight =
    keyboardHeight <= 0 && visualViewportKeyboardHeight > 0 ? visualViewportKeyboardHeight : 0;
  const effectiveKeyboardHeight = useVisualViewportHeight
    ? visualViewportKeyboardHeight
    : keyboardHeight > 0
      ? keyboardHeight
      : visualFallbackHeight;
  const source = useVisualViewportHeight
    ? "visualViewport"
    : keyboardHeight > 0
      ? "native"
      : visualFallbackHeight > 0
        ? "visualViewport"
        : "fallback";
  const isBrowser = platformProfile === "web" || platformProfile === "mobileWeb";
  const visualCompensation = isBrowser ? Math.min(visualViewportKeyboardHeight, effectiveKeyboardHeight) : 0;
  const offset = sticky && !freeze ? Math.max(0, effectiveKeyboardHeight - visualCompensation) : 0;
  const isShowing = effectiveKeyboardHeight > 0 && !freeze;
  const avoidsContent = (platformProfile === "ios" || platformProfile === "android") && pageAvoidsKeyboard;
  const followsKeyboard = avoidsContent && nativeAnimationDuration > 0;
  //? Chrome on Android looks for the field right after its keys are up, and moves its view for one still on its way.
  const placesAtOnce = isBrowser && isAndroidBrowser();
  return {
    height: effectiveKeyboardHeight,
    offset,
    visible: isShowing,
    sticky,
    frozen: freeze,
    source,
    animationDuration: followsKeyboard
      ? nativeAnimationDuration
      : placesAtOnce
        ? 0
        : isShowing
          ? KEYBOARD_SHOW_ANIMATION_DURATION_MS
          : KEYBOARD_HIDE_ANIMATION_DURATION_MS,
    animationEasing: followsKeyboard
      ? platformProfile === "android"
        ? ANDROID_KEYBOARD_ANIMATION_EASING
        : IOS_KEYBOARD_ANIMATION_EASING
      : isShowing
        ? KEYBOARD_SHOW_ANIMATION_EASING
        : KEYBOARD_HIDE_ANIMATION_EASING,
    avoidsContent,
  };
}

export function resolveKeyboardLayout({
  viewport,
  keyboard,
  accessoryHeight,
  bottomSafeArea,
}: {
  viewport: FrameLayoutState["viewport"];
  keyboard: KeyboardFrameState;
  accessoryHeight: number;
  bottomSafeArea: number;
}): Pick<FrameLayoutState, "contentViewport" | "keyboardAccessory"> {
  const resolvedAccessoryHeight = keyboard.sticky ? accessoryHeight : 0;
  const accessoryBottom = keyboard.visible
    ? Math.max(0, viewport.height - keyboard.offset)
    : Math.max(0, viewport.height - bottomSafeArea);
  const accessoryTop = Math.max(0, accessoryBottom - resolvedAccessoryHeight);
  const keyboardAccessory: KeyboardAccessoryFrameState = {
    top: accessoryTop,
    bottom: accessoryBottom,
    height: resolvedAccessoryHeight,
    visible: keyboard.sticky && resolvedAccessoryHeight > 0,
    slotHeight: accessoryHeight,
  };
  const contentBottom = keyboard.sticky
    ? keyboardAccessory.top
    : keyboard.avoidsContent && keyboard.visible
      ? Math.max(0, viewport.height - keyboard.height)
      : viewport.height;
  if (keyboard.sticky && accessoryHeight <= 0) {
    debugFrame("keyboard.accessoryLayout", {
      reason: "missing-accessory-height",
      viewport,
      keyboard,
      accessoryHeight,
    });
  }
  return {
    contentViewport: {
      top: 0,
      bottom: contentBottom,
      height: Math.max(0, contentBottom),
    },
    keyboardAccessory,
  };
}

export function useKeyboardFrame({
  bottomSafeArea,
  sticky,
  viewport,
  platformProfile,
  freeze,
}: {
  bottomSafeArea: number;
  sticky: boolean;
  viewport: { height: number; visualHeight: number; visualOffsetTop: number };
  platformProfile: FramePlatformProfile;
  freeze?: boolean;
}) {
  const keyboardHeight = st.use.keyboardHeight({ agent: false });
  const pageAvoidsKeyboard = isPageKeyboardAvoidance();
  const nativeAnimationDuration = keyboardAnimationMs();
  const androidViewportKeyboardHeight =
    platformProfile === "android" ? Math.max(0, Math.round(viewport.height - window.innerHeight)) : 0;
  const visualViewportKeyboardHeight = Math.max(
    0,
    androidViewportKeyboardHeight > 0
      ? androidViewportKeyboardHeight
      : Math.round(viewport.height - viewport.visualHeight - viewport.visualOffsetTop),
  );
  return useMemo(
    () =>
      resolveKeyboardFrame({
        keyboardHeight,
        bottomSafeArea,
        visualViewportKeyboardHeight,
        platformProfile,
        sticky,
        freeze,
        pageAvoidsKeyboard,
        nativeAnimationDuration,
      }),
    [
      keyboardHeight,
      bottomSafeArea,
      visualViewportKeyboardHeight,
      platformProfile,
      sticky,
      freeze,
      pageAvoidsKeyboard,
      nativeAnimationDuration,
    ],
  );
}

export function resolveFramePageStateMap({
  pathRoutes,
  frameSlots,
  pendingFrameSlots,
  pendingPath,
  visiblePaths,
  basePageStateMap,
}: {
  pathRoutes: PathRoute[];
  frameSlots: FrameSlotMap;
  pendingFrameSlots?: FrameSlotMap;
  pendingPath?: string | null;
  visiblePaths: string[];
  basePageStateMap: WeakMap<PathRoute, PageState>;
}) {
  const pageStateByPath = new Map<string, PageState>();
  const visiblePathSet = new Set(visiblePaths);
  for (const pathRoute of pathRoutes) {
    if (!basePageStateMap.has(pathRoute)) basePageStateMap.set(pathRoute, clonePageState(pathRoute.pageState));
    const basePageState = basePageStateMap.get(pathRoute) ?? defaultPageState;
    const activeState = applyFrameSlots(pathRoute, basePageState, frameSlots, pathRoutes, visiblePathSet);
    const shouldApplyPending = pendingPath === pathRoute.path && pendingFrameSlots;
    pageStateByPath.set(
      pathRoute.path,
      shouldApplyPending
        ? applyFrameSlots(pathRoute, activeState, pendingFrameSlots, pathRoutes, new Set([pathRoute.path]))
        : activeState,
    );
  }
  return pageStateByPath;
}

export function resolvePathRoutesWithFrameState(pathRoutes: PathRoute[], pageStateByPath: Map<string, PageState>) {
  return pathRoutes.map((pathRoute) => ({
    ...pathRoute,
    pageState: pageStateByPath.get(pathRoute.path) ?? pathRoute.pageState,
  }));
}

export function resolveLocationWithFrameState(
  location: Location | null,
  resolvedPathRouteMap: Map<string, PathRoute>,
): Location | null {
  if (!location) return null;
  const pathRoute = resolvedPathRouteMap.get(location.pathRoute.path);
  return pathRoute ? { ...location, pathRoute } : location;
}

export function useFrameRuntimeResync({ updateViewport }: { updateViewport: (reason?: string) => void }) {
  useEffect(() => {
    const resync = (reason: string) => {
      debugFrame("frameRuntime.resync", { reason, visibilityState: document.visibilityState });
      updateViewport("frameRuntime.viewportResync");
      if (document.visibilityState !== "visible" || reconcileKeyboard(reason)) return;
      if (!(document.activeElement instanceof HTMLInputElement)) st.do.setKeyboardHeight(0);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") resync("visibilitychange");
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resync("pageshow.persisted");
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [updateViewport]);
}

export function blurActiveElement() {
  const activeElement = document.activeElement;
  if (
    activeElement instanceof HTMLInputElement ||
    activeElement instanceof HTMLTextAreaElement ||
    activeElement instanceof HTMLSelectElement ||
    (activeElement instanceof HTMLElement && activeElement.isContentEditable)
  ) {
    activeElement.blur();
  }
}

export async function prepareForFrameTransition() {
  blurActiveElement();
  try {
    await Device.getDevice().hideKeyboard();
  } catch {
    // Device may not be loaded in web/test environments.
  }
  st.do.setKeyboardHeight(0);
}

export function getFrameSlotsForSnapshot(path: string, frameSlots: FrameSlotMap) {
  return Object.values(frameSlots[path] ?? {});
}

export function isPendingFrameReady({
  path,
  pendingFrameSlots,
  elapsedMs,
}: {
  path: string;
  pendingFrameSlots: FrameSlotMap;
  elapsedMs: number;
}) {
  const slots = getFrameSlotsForSnapshot(path, pendingFrameSlots);
  if (slots.length === 0) return elapsedMs >= PENDING_FRAME_READY_TIMEOUT_MS;
  if (slots.every((slot) => (slot.height ?? slot.estimatedHeight ?? 0) > 0)) return true;
  return elapsedMs >= PENDING_FRAME_READY_MAX_TIMEOUT_MS;
}

export function createFrameSnapshot({
  location,
  pageState,
  viewport,
  frameSlots,
}: {
  location: Location;
  pageState: PageState;
  viewport: FrameLayoutState["viewport"];
  frameSlots: FrameSlotRegistration[];
}): FrameSnapshot {
  return {
    location,
    pageState,
    viewport,
    frameSlots,
    measuredAt: Date.now(),
  };
}

const getTransitionDuration = (type: TransitionType) => {
  if (prefersReducedMotion()) return 1;
  if (type === "bottomUp" || type === "scaleOut") return 220;
  if (type === "stack") return STACK_TRANSITION_DURATION_MS;
  if (type === "fade") return 150;
  return 0;
};

export function createTransitionPlan({
  id,
  intent,
  type,
  direction,
  fromFrame,
  toFrame,
}: {
  id: number;
  intent: NavigationIntent;
  type: TransitionType;
  direction: "forward" | "back";
  fromFrame: FrameSnapshot;
  toFrame: FrameSnapshot;
}): TransitionPlan {
  const actions: TransitionAction[] = [
    { type: "safeArea", run: () => undefined },
    { type: "topChrome", run: () => undefined },
    { type: "bottomChrome", run: () => undefined },
    { type: "keyboard", run: () => undefined },
    { type: "page", run: () => undefined },
  ];
  return {
    id,
    intent,
    type,
    direction,
    fromFrame,
    toFrame,
    actions,
    duration: getTransitionDuration(type),
  };
}
