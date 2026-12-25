"use client";
import { defaultPageState, type PathRoute, type RouteState, type UseCsrTransition } from "akanjs/client";

type Progress = UseCsrTransition["transProgress"];
export type FramePageState = PathRoute["pageState"];

export const getBottomInsetTop = (clientHeight: number, pageState: PathRoute["pageState"]) =>
  clientHeight - pageState.bottomInset - pageState.bottomSafeArea;

export const getFrameContentOffset = (ownTop: number, prevTop: number, pageTop: number, progress: number) =>
  ownTop - (prevTop + (pageTop - prevTop) * progress);

export const tween = (progress: Progress, from: number, to: number) => progress.to([0, 1], [from, to]);
export const fadeIn = (progress: Progress) => ({ opacity: progress.to((value) => value) });
export const fadeOut = (progress: Progress) => ({ opacity: progress.to((value) => 1 - value) });

const chromePadding = (pageState: FramePageState, top: number, bottom: number) => ({
  paddingTop: pageState.overlay?.top ? 0 : top,
  paddingBottom: pageState.overlay?.bottom ? 0 : bottom,
  "--akan-overlay-top": `${pageState.overlay?.top ? top : 0}px`,
  "--akan-overlay-bottom": `${pageState.overlay?.bottom ? bottom : 0}px`,
});

//? Under a shell that left the keyboard to the page the box follows the root's --akan-keyboard-cover, which the shell's
//? event sets before any render; the keys cover the safe area and the bottom chrome, so that padding goes under them.
const keyboardRide = (frameLayout: RouteState["frameLayout"], paddingBottom: number | string) => ({
  ...(typeof paddingBottom === "number" && paddingBottom > 0
    ? { paddingBottom: `calc(${paddingBottom}px - min(${paddingBottom}px, var(--akan-keyboard-cover, 0px)))` }
    : {}),
  height: `calc(${frameLayout.viewport.height}px - var(--akan-keyboard-cover, 0px))`,
});

export const pageContentStyle = ({ frameLayout }: RouteState, pageState: FramePageState) => {
  const padding = chromePadding(
    pageState,
    pageState.topSafeArea + pageState.topInset,
    Math.max(
      pageState.bottomSafeArea,
      pageState.bottomInset +
        pageState.bottomSafeArea -
        (frameLayout.keyboard.sticky ? frameLayout.keyboardAccessory.height : 0),
    ),
  );
  const rides = !!frameLayout.keyboard.avoidsContent && !frameLayout.keyboard.sticky;
  return {
    ...padding,
    height: frameLayout.contentViewport.height,
    ...(rides ? keyboardRide(frameLayout, padding.paddingBottom) : {}),
    "--akan-content-height": `${frameLayout.contentViewport.height}px`,
  };
};

export const prevPageContentStyle = (clientHeight: number, prevPageState: FramePageState) => ({
  ...chromePadding(
    prevPageState,
    prevPageState.topSafeArea + prevPageState.topInset,
    prevPageState.bottomInset + prevPageState.bottomSafeArea,
  ),
  height: clientHeight,
});

export const tweenedSafeAreas = (
  progress: Progress,
  clientHeight: number,
  pageState: FramePageState,
  prevPageState: FramePageState,
) => ({
  topSafeArea: {
    containerStyle: {
      backgroundColor: pageState.topSafeAreaColor,
      height: tween(progress, prevPageState.topSafeArea, pageState.topSafeArea),
    },
  },
  bottomSafeArea: {
    containerStyle: {
      backgroundColor: pageState.bottomSafeAreaColor,
      visibility:
        pageState.bottomInset > 0 || pageState.bottomSafeAreaColor !== defaultPageState.bottomSafeAreaColor
          ? ("visible" as const)
          : ("hidden" as const),
      top: tween(progress, clientHeight - prevPageState.bottomSafeArea, clientHeight - pageState.bottomSafeArea),
      height: tween(progress, prevPageState.bottomSafeArea, pageState.bottomSafeArea),
    },
  },
});

export const ridesPage = (pageState: FramePageState) => pageState.navbarMotion === "page";

//? A navbar riding its page keeps the taller of the two bars' heights, so neither is cut while it moves, where a
//? crossfading one folds from one height to the other.
export const tweenedTopInset = (progress: Progress, pageState: FramePageState, prevPageState: FramePageState) => ({
  top: tween(progress, prevPageState.topSafeArea, pageState.topSafeArea),
  height: ridesPage(pageState)
    ? Math.max(prevPageState.topInset, pageState.topInset)
    : tween(progress, prevPageState.topInset, pageState.topInset),
});

export const tweenedBottomInset = (
  progress: Progress,
  clientHeight: number,
  pageState: FramePageState,
  prevPageState: FramePageState,
) => ({
  height: tween(progress, prevPageState.bottomInset, pageState.bottomInset),
  top: tween(progress, getBottomInsetTop(clientHeight, prevPageState), getBottomInsetTop(clientHeight, pageState)),
});
