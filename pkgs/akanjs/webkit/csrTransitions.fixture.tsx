import "../test/registerDom";
import type { Location, PageState, RouteState } from "akanjs/client";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { setTestEnv } from "../ui/testHelpers.fixture";

setTestEnv("csrtransitionstest");
const { useCsrTransitions } = await import("./useCsrTransitions");
const client = await import("akanjs/client");
await client.Device.load({ supportLanguages: ["en"] });

export { useCsrTransitions };
export const { router, defaultPageState } = client;

export const locationOf = (pageState: Partial<PageState>) =>
  ({ pathRoute: { pageState: { ...defaultPageState, ...pageState } } }) as unknown as Location;

export const transitionsOf = (
  pageState: Partial<PageState>,
  prevPageState: Partial<PageState>,
  frameLayout: object = {},
) => {
  const routeState = {
    clientWidth: 400,
    clientHeight: 800,
    location: locationOf(pageState),
    prevLocation: locationOf(prevPageState),
    history: { current: { type: "back" } },
    onBack: { current: {} },
    pageContentRef: { current: null },
    prevPageContentRef: { current: null },
    frameLayout: {
      keyboard: { sticky: false, avoidsContent: false },
      keyboardAccessory: { height: 0 },
      contentViewport: { height: 800 },
      viewport: { height: 800 },
      ...frameLayout,
    },
  } as unknown as RouteState;
  const seen: { styles?: ReturnType<typeof useCsrTransitions> } = {};
  const Probe = () => {
    seen.styles = useCsrTransitions(routeState);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  const styles = seen.styles;
  if (!styles) throw new Error("the transitions did not render");
  return { styles, unmount: () => act(() => root.unmount()) };
};

interface Fluid {
  get: () => unknown;
  source?: unknown;
  calc?: unknown;
  advance?: () => void;
}
const isFluid = (value: unknown): value is Fluid => !!value && typeof value === "object" && "get" in value;
//? An interpolation nothing draws is not observed, so it reads its sources again only when advanced, innermost first.
const readFluid = (value: Fluid): unknown => {
  if (value.calc) {
    for (const source of [value.source].flat()) if (isFluid(source)) readFluid(source);
    value.advance?.();
  }
  return value.get();
};
export const valueOf = (style: unknown, key: string) => {
  const value = (style as Record<string, unknown> | undefined)?.[key];
  return isFluid(value) ? readFluid(value) : value;
};
