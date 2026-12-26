"use client";
import { router, type RouteState } from "akanjs/client";
import { NativeNavigation } from "./nativeNavigation";

//? With no page under this one `router.back()` settles without moving, which would leave the page where the finger let
//? go. Such a swipe goes where the native back button does, the app's first page, and on that page only comes back.
export const backBySwipe = (
  { history, location }: RouteState,
  { slideOut, comeBack }: { slideOut: () => void; comeBack: () => void },
) => {
  if (router.canGoBack()) {
    router.back();
    void router.navigation().catch(comeBack);
    return;
  }
  if (NativeNavigation.isHome(location.pathRoute.path)) {
    comeBack();
    return;
  }
  const moves = router.navigationCount();
  router.backOrFallback(undefined, { scrollToTop: false });
  //? Not counted yet, a navigation guard is still deciding, and the page waits for it where it is.
  if (router.navigationCount() !== moves) slideOut();
  void router.navigation().then(() => {
    const shown = history.current.locations[history.current.idx];
    //? The first page may send the visitor straight back here, as a signed-out home does to its sign-in.
    if (shown?.entryId === location.entryId) comeBack();
  }, comeBack);
};
