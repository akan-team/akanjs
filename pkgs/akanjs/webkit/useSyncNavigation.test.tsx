import "../test/registerDom";
import { describe, expect, test } from "bun:test";
import type { RouterInstance } from "akanjs/client";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { CsrLocationState } from "./useCsrLocationState";
import type { CsrRefs } from "./useCsrRefs";
import type { ResolvedFrame } from "./useResolvedFrame";
import { useSyncNavigation } from "./useSyncNavigation";

const orderAt = (pathname: string) =>
  ({
    pathname,
    search: "",
    hash: "",
    params: { lang: "en" },
    pathRoute: { path: "/:lang/orders/:orderId" },
  }) as unknown as ResolvedFrame["resolvedLocation"];

describe("useSyncNavigation", () => {
  test("a move to another param of the same route is announced to the other screens", async () => {
    const announced: string[] = [];
    const refs = {
      lastBroadcastSyncHref: { current: null },
      applyingSyncNavigation: { current: false },
      syncNavigationReset: { current: null },
    } as unknown as CsrRefs;
    const nav = {
      history: { current: { type: "forward" } },
      getCurrentLocation: () => orderAt("/en/orders/1"),
      getPrevLocation: () => undefined,
    } as unknown as CsrLocationState;
    const broadcastSyncNavigation = (_kind: string, href: string) => {
      announced.push(href);
    };
    const router = {} as RouterInstance;
    const Screen = ({ pathname }: { pathname: string }) => {
      useSyncNavigation({ refs, nav, resolvedLocation: orderAt(pathname), broadcastSyncNavigation, router });
      return null;
    };
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<Screen pathname="/en/orders/1" />));
    await act(async () => root.render(<Screen pathname="/en/orders/2" />));
    await act(async () => root.unmount());

    expect(announced).toEqual(["/orders/2"]);
  });
});
