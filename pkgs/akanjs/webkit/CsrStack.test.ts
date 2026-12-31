import "../test/registerDom";
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { CsrNavigationPhase, History, Location, PathRoute } from "akanjs/client";
import { ServerOrigin } from "../base/serverOrigin";
import * as identity from "../client/sessionIdentity";
import { CsrGuards } from "./CsrGuards";
import { CsrInstances } from "./CsrInstances";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrServer } from "./CsrServer";
import { CsrStack } from "./CsrStack";

const route = (path: string, cache = false) =>
  ({ path, pageState: { cache }, renderRootLayouts: [], renderLayouts: [], renderPage: {} }) as unknown as PathRoute;
const tab = route("/tab", true);
const item = route("/item");
const at = (pathRoute: PathRoute, entryId: string) =>
  ({ href: `${pathRoute.path}?at=${entryId}`, pathRoute, entryId }) as unknown as Location;

const stackOf = (
  locations: Location[],
  {
    idx = locations.length - 1,
    pending = null,
    phase = "idle",
  }: { idx?: number; pending?: Location | null; phase?: CsrNavigationPhase } = {},
) => {
  const history: History = {
    type: "forward",
    locations,
    idx,
    scrollMap: new Map(),
    idxMap: new Map(),
    cachedLocationMap: new Map(
      locations
        .slice(0, idx + 1)
        .flatMap((location) => (location.pathRoute.pageState.cache ? [[location.pathRoute.path, location]] : [])),
    ),
  };
  return CsrStack.entriesOf({
    history,
    location: locations[idx],
    prevLocation: locations[idx - 1] ?? null,
    pendingLocation: pending,
    phase,
  }).map(({ key, pageType, zIndex }) => ({ key, pageType, zIndex }));
};

describe("CsrStack", () => {
  test("a push to the same route is a page of its own, and a cache route is one page however often it is visited", () => {
    expect(stackOf([at(tab, "t1"), at(item, "i1"), at(item, "i2")])).toEqual([
      { key: "/tab", pageType: "cached", zIndex: 0 },
      { key: "i1", pageType: "prev", zIndex: 1 },
      { key: "i2", pageType: "current", zIndex: 2 },
    ]);
    expect(stackOf([at(tab, "t1"), at(item, "i1"), at(tab, "t2")])).toEqual([
      { key: "/tab", pageType: "current", zIndex: 2 },
      { key: "i1", pageType: "prev", zIndex: 1 },
    ]);
  });

  test("the nearest three stack entries under the previous one stay mounted, and older ones are released", () => {
    const entries = stackOf([at(tab, "t1"), ...["i1", "i2", "i3", "i4", "i5", "i6"].map((id) => at(item, id))]);
    expect(entries.map(({ key, pageType }) => `${key}:${pageType}`)).toEqual([
      "/tab:cached",
      "i2:cached",
      "i3:cached",
      "i4:cached",
      "i5:prev",
      "i6:current",
    ]);
  });

  test("an entry the user went back from is released", () => {
    expect(stackOf([at(tab, "t1"), at(item, "i1"), at(item, "i2")], { idx: 1 }).map(({ key }) => key)).toEqual([
      "/tab",
      "i1",
    ]);
  });

  test("the pending entry is mounted only while it is being prepared", () => {
    const locations = [at(tab, "t1"), at(item, "i1")];
    const pending = at(item, "i2");
    expect(stackOf(locations, { pending, phase: "preparing" })).toContainEqual({
      key: "i2",
      pageType: "pending",
      zIndex: 2,
    });
    expect(stackOf(locations, { pending, phase: "transitioning" }).map(({ key }) => key)).not.toContain("i2");
  });

  test("a cache route's page passed over before it was shown stays mounted, and is drawn ahead again until shown", () => {
    const history: History = {
      type: "forward",
      locations: [at(item, "i1")],
      idx: 0,
      scrollMap: new Map(),
      idxMap: new Map(),
      cachedLocationMap: new Map(),
    };
    const passed = at(tab, "t-ahead");
    CsrStack.keepAhead(history, passed);
    CsrStack.keepAhead(history, at(item, "i-ahead"));
    CsrStack.keepAhead(history, at(tab, "t-later"));
    expect([...history.cachedLocationMap.values()]).toEqual([passed]);
    const state = {
      history,
      location: at(item, "i1"),
      prevLocation: null,
      pendingLocation: null,
      phase: "idle" as const,
    };
    expect(CsrStack.holds(state, passed)).toBe(true);
    expect(CsrStack.wasShown(passed)).toBe(false);
    CsrStack.shown(passed);
    expect(CsrStack.wasShown(passed)).toBe(true);
    expect(CsrStack.wasShown(at(tab, "t-visited"))).toBe(true);
  });

  describe("a page that stays mounted from one address to the next (`remount: false`)", () => {
    const roomAt = (entryId: string, pageState: object = { transition: "none" }) => {
      const room = route("/room/:id");
      Object.assign(room.pageState, { remount: false, ...pageState });
      return at(room, entryId);
    };

    const inPlace = { isInPlace: true, isDrawn: true };
    /** The stack once the frame has drawn it, as the next move meets it. */
    const drawnOf = (...asked: Parameters<typeof stackOf>) => {
      const entries = stackOf(...asked);
      CsrInstances.drew(asked[0].map((location) => ({ location })));
      return entries;
    };

    test("goes on in the instance of the address before, which is mounted for no other then", () => {
      const [a, b] = [roomAt("a"), roomAt("b")];
      expect(drawnOf([a])).toEqual([{ key: "a", pageType: "current", zIndex: 0 }]);
      CsrInstances.land(a, b, inPlace);
      expect(stackOf([a, b])).toEqual([{ key: "a", pageType: "current", zIndex: 1 }]);
    });

    test("has the next address made ready out of sight, for the instance on screen and no other", () => {
      const [a, b] = [roomAt("a1"), roomAt("b1")];
      drawnOf([a]);
      expect(stackOf([a], { pending: b, phase: "preparing" })).toEqual([
        { key: "a1", pageType: "current", zIndex: 0 },
        { key: "b1 ahead of a1", pageType: "pending", zIndex: 0 },
      ]);
    });

    test("shows the address gone back from until the one gone back to is drawn, and holds that one", () => {
      const [a, b] = [roomAt("a2"), roomAt("b2")];
      drawnOf([a]);
      CsrInstances.land(a, b, inPlace);
      CsrInstances.land(b, a, { isInPlace: true, isDrawn: false });
      expect(stackOf([a, b], { idx: 0 }).map(({ key, pageType }) => [key.replace(/\+\d+/, "+"), pageType])).toEqual([
        ["a2", "current"],
        ["a2+ ahead of a2", "pending"],
      ]);
      const history = { locations: [a, b], idx: 0, cachedLocationMap: new Map() } as unknown as History;
      const state = { history, location: a, prevLocation: null, pendingLocation: null, phase: "idle" as const };
      expect([a, b].map((location) => CsrStack.holds(state, location))).toEqual([true, true]);
      CsrInstances.finishTurn();
      expect(stackOf([a, b], { idx: 0 })).toEqual([{ key: "a2", pageType: "current", zIndex: 0 }]);
    });

    test("has an instance for each address where it slides in", () => {
      const [a, b] = ["s1", "s2"].map((id) => roomAt(id, { transition: "stack" })) as [Location, Location];
      drawnOf([a]);
      expect(stackOf([a], { pending: b, phase: "preparing" })).toEqual([
        { key: "s1", pageType: "current", zIndex: 0 },
        { key: "s2", pageType: "pending", zIndex: 1 },
      ]);
      expect(stackOf([a, b])).toEqual([
        { key: "s1", pageType: "prev", zIndex: 0 },
        { key: "s2", pageType: "current", zIndex: 1 },
      ]);
    });

    test("is mounted anew under the instance it was handed on to, once that one slides off as the window turned narrow", () => {
      const [a, b] = ["n1", "n2"].map((id) => roomAt(id, { transition: "stack" })) as [Location, Location];
      drawnOf([a]);
      CsrInstances.land(a, b, inPlace);
      expect(stackOf([a, b]).map(({ key, pageType }) => [key.replace(/\+\d+/, "+"), pageType])).toEqual([
        ["n1", "current"],
        ["n1+", "prev"],
      ]);
    });

    test("has an instance for each address with another page between", () => {
      const [a, b] = [roomAt("a3"), roomAt("b3")];
      drawnOf([a, at(item, "i3")]);
      expect(stackOf([a, at(item, "i3"), b])).toEqual([
        { key: "a3", pageType: "cached", zIndex: 0 },
        { key: "b3", pageType: "current", zIndex: 2 },
        { key: "i3", pageType: "prev", zIndex: 1 },
      ]);
    });

    test("is a `cache` page like any other where it is one", () => {
      const cached = (entryId: string) => roomAt(entryId, { transition: "none", cache: true });
      expect(stackOf([cached("c1")], { pending: cached("c2"), phase: "preparing" })).toEqual([
        { key: "/room/:id", pageType: "current", zIndex: 0 },
      ]);
    });
  });

  test("a location without an entry id falls back to its href", () => {
    const loose = { href: "/item?id=9", pathRoute: item } as unknown as Location;
    expect(CsrStack.keyOf(loose)).toBe("/item?id=9");
    expect(CsrStack.keyOf(at(tab, "t9"))).toBe("/tab");
    expect(CsrStack.nextEntryId()).not.toBe(CsrStack.nextEntryId());
  });
});

describe("CsrStack across a reload", () => {
  afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "");
  });

  const historyOf = (locations: Location[], idx = locations.length - 1): History => ({
    type: "forward",
    locations,
    idx,
    scrollMap: new Map(),
    idxMap: new Map(),
    cachedLocationMap: new Map(),
  });
  const locate = (href: string) =>
    ({ href, pathRoute: href.startsWith("/tab") ? tab : item, entryId: "fresh" }) as unknown as Location;

  test("the tab gets its stack back, with only the current and previous entries mounted", () => {
    const saved = [at(tab, "t1"), at(item, "i1"), at(item, "i2"), at(item, "i3")];
    CsrStack.save(historyOf(saved));
    window.history.replaceState({ akanEntryId: "i3" }, "");

    const restored = CsrStack.restore({ ...at(item, "i3"), entryId: "booted" }, locate);
    expect(restored?.idx).toBe(3);
    expect(restored?.locations.map((location) => location.entryId)).toEqual(["t1", "i1", "i2", "i3"]);
    expect([...(restored?.dormant ?? [])]).toEqual(["t1", "i1"]);

    const history: History = {
      ...historyOf(restored?.locations ?? []),
      cachedLocationMap: new Map([["/tab", restored?.locations[0] as Location]]),
      dormant: restored?.dormant,
    };
    const entries = CsrStack.entriesOf({
      history,
      location: history.locations[3],
      prevLocation: history.locations[2],
      pendingLocation: null,
      phase: "idle",
    });
    expect(entries.map(({ key, pageType }) => `${key}:${pageType}`)).toEqual(["i2:prev", "i3:current"]);
  });

  test("an entry comes back with the account its guards last let in, and one never let in comes back with none", () => {
    CsrGuards.restoreAdmitted(at(item, "g1"), "account");
    CsrStack.save(historyOf([at(item, "g1"), at(item, "g2")]));
    expect(JSON.parse(sessionStorage.getItem("akan.csr.stack") ?? "{}").entries).toEqual([
      { href: "/item?at=g1", entryId: "g1", admitted: "account" },
      { href: "/item?at=g2", entryId: "g2" },
    ]);
    CsrGuards.restoreAdmitted(at(item, "g1"), "someone since");
    window.history.replaceState({ akanEntryId: "g2" }, "");
    expect(CsrStack.restore(at(item, "g2"), locate)?.idx).toBe(1);
    expect(CsrGuards.admittedAccount(at(item, "g1"))).toBe("account");
    expect(CsrGuards.admittedAccount(at(item, "g2"))).toBeUndefined();
  });

  test("a page a deep link laid under the one it opened comes back still not made", () => {
    CsrLaidPages.lay(at(item, "l1"));
    CsrStack.save(historyOf([at(item, "l1"), at(item, "l2")]));
    CsrLaidPages.reveal(historyOf([]), at(item, "l1"));
    window.history.replaceState({ akanEntryId: "l2" }, "");

    const restored = CsrStack.restore(at(item, "l2"), locate);
    const history = historyOf(restored?.locations ?? []);
    const keys = () =>
      CsrStack.entriesOf({
        history,
        location: history.locations[1],
        prevLocation: history.locations[0],
        pendingLocation: null,
        phase: "idle",
      }).map(({ key, pageType }) => `${key}:${pageType}`);
    expect(keys()).toEqual(["l2:current"]);
    CsrLaidPages.reveal(history, history.locations[0]);
    expect(keys()).toEqual(["l1:prev", "l2:current"]);
  });

  test("a stack the tab was not on is not restored", () => {
    CsrStack.save(historyOf([at(item, "i1"), at(item, "i2")]));
    expect(CsrStack.restore(at(item, "i2"), locate)).toBeNull();
    window.history.replaceState({ akanEntryId: "i1" }, "");
    expect(CsrStack.restore(at(item, "i2"), locate)).toBeNull();
    window.history.replaceState({ akanEntryId: "i2" }, "");
    expect(CsrStack.restore(at(item, "i1"), locate)).toBeNull();
    sessionStorage.setItem("akan.csr.stack", "{not json");
    expect(CsrStack.restore(at(item, "i2"), locate)).toBeNull();
  });
});

describe("CsrStack across the app's end", () => {
  const historyOf = (locations: Location[], idx = locations.length - 1): History => ({
    type: "forward",
    locations,
    idx,
    scrollMap: new Map(),
    idxMap: new Map(),
    cachedLocationMap: new Map(),
  });
  const locate = (href: string) =>
    ({ href, pathRoute: href.startsWith("/en/tab") ? tab : item, entryId: "fresh" }) as unknown as Location;
  const signIn = (account: string) => spyOn(identity, "sessionAccount").mockReturnValue(account);
  const page = (path: string, entryId: string) =>
    ({ ...at(item, entryId), href: `/en/${path}` }) as unknown as Location;
  const opened = historyOf([page("tab", "t1"), page("item?at=i1", "i1"), page("item?at=i2", "i2")], 1);
  const leave = (history = opened) => {
    window.__AKAN_MOBILE_TARGET__ = { name: "app" };
    signIn("u1");
    CsrStack.save(history);
    CsrStack.keep(history);
    sessionStorage.clear();
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("app://localhost/en/home");
  };

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    delete window.__AKAN_MOBILE_TARGET__;
    mock.restore();
  });

  test("started again within the limit by the same account, the app opens on the entry it was left on", () => {
    leave();
    expect(CsrStack.resume("en")).toBe(true);
    expect(`${window.location.pathname}${window.location.search}`).toBe("/en/item?at=i1");
    const restored = CsrStack.restore({ ...page("item?at=i1", "i1"), entryId: "booted" }, locate);
    expect(restored?.idx).toBe(1);
    expect(restored?.locations.map((location) => location.entryId)).toEqual(["t1", "i1"]);
  });

  test("past the limit, for another account, signed out or in another app, it starts on its index page", () => {
    const starts = [
      () => spyOn(Date, "now").mockReturnValue(Date.now() + CsrStack.resumeLimitMs),
      () => signIn("u2"),
      () => signIn("anon"),
      () => {
        window.__AKAN_MOBILE_TARGET__ = { name: "other" };
      },
    ];
    for (const start of starts) {
      leave();
      start();
      expect(CsrStack.resume("en")).toBe(false);
      expect(window.location.pathname).toBe("/en/home");
      mock.restore();
    }
  });

  test("a stack is taken up once: a screen that ends the app while it is shown is not opened again", () => {
    leave();
    expect(CsrStack.resume("en")).toBe(true);
    CsrStack.save(opened);
    sessionStorage.clear();
    expect(CsrStack.resume("en")).toBe(false);
  });

  test("an app started in another language opens on its index page", () => {
    leave();
    expect(CsrStack.resume("ko")).toBe(false);
    expect(window.location.pathname).toBe("/en/home");
    expect(CsrStack.resume("en")).toBe(false);
  });

  test("a deep stack comes back as its nearest entries, few enough for the browser to take", () => {
    leave(historyOf(Array.from({ length: 120 }, (_, idx) => page(`item?at=d${idx}`, `d${idx}`))));
    const pushed = spyOn(window.history, "pushState");
    expect(CsrStack.resume("en")).toBe(true);
    expect(pushed.mock.calls.length).toBe(49);
    const restored = CsrStack.restore(page("item?at=d119", "d119"), locate);
    expect(restored?.locations.length).toBe(50);
    expect(restored?.locations[0]?.entryId).toBe("d70");
  });

  test("a tab that comes back on its own entry without sessionStorage takes up the kept stack", () => {
    leave();
    window.history.replaceState({ akanEntryId: "i1" }, "");
    expect(CsrStack.restore(page("item?at=i1", "i1"), locate)?.idx).toBe(1);
  });

  test("a web page keeps its stack for the tab alone", () => {
    signIn("u1");
    CsrStack.save(historyOf([at(item, "i1")]));
    CsrStack.keep(historyOf([at(item, "i1")]));
    expect(sessionStorage.getItem("akan.csr.stack")).not.toBeNull();
    expect(localStorage.length).toBe(0);
    expect(CsrStack.resume("en")).toBe(false);
  });
});

describe("CsrStack across an account change", () => {
  const historyOf = (locations: Location[]): History => ({
    type: "forward",
    locations,
    idx: locations.length - 1,
    scrollMap: new Map(),
    idxMap: new Map(),
    cachedLocationMap: new Map(
      locations.flatMap((location) =>
        location.pathRoute.pageState.cache ? [[location.pathRoute.path, location]] : [],
      ),
    ),
  });
  const keysOf = (
    history: History,
    { pending = null, phase = "idle" }: { pending?: Location | null; phase?: CsrNavigationPhase } = {},
  ) =>
    CsrStack.entriesOf({
      history,
      location: history.locations[history.idx],
      prevLocation: history.locations[history.idx - 1] ?? null,
      pendingLocation: pending,
      phase,
    }).map(({ key, pageType }) => `${key}:${pageType}`);

  test("the same token changes nothing, and another lets go of every page but the ones on and under the screen", () => {
    const history = historyOf([at(tab, "t1"), at(item, "i1"), at(item, "i2"), at(item, "i3")]);
    expect(CsrStack.redrawFor(history, history.locations[3], "someone")).toBe(false);
    expect(CsrStack.redrawFor(history, history.locations[3], "someone")).toBe(false);
    expect(keysOf(history)).toEqual(["/tab:cached", "i1:cached", "i2:prev", "i3:current"]);

    expect(CsrStack.redrawFor(history, history.locations[3], null)).toBe(true);
    expect(keysOf(history)).toEqual(["1:i2:prev", "i3:current"]);
  });

  test("a token refreshed for the same account keeps every page, and one for another account draws them again", () => {
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const jwtOf = (claims: object) => `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.sig`;
    const account = { appName: "app", environment: "local", sid: "s1", self: { id: "u1", roles: ["user"] } };
    const history = historyOf([at(tab, "t1"), at(item, "i1"), at(item, "i2"), at(item, "i3")]);
    expect(CsrStack.redrawFor(history, history.locations[3], jwtOf({ ...account, iat: 1, exp: 2, jti: "a" }))).toBe(
      false,
    );
    expect(CsrStack.redrawFor(history, history.locations[3], jwtOf({ jti: "b", exp: 4, iat: 3, ...account }))).toBe(
      false,
    );
    expect(keysOf(history)).toEqual(["/tab:cached", "i1:cached", "i2:prev", "i3:current"]);

    const other = { ...account, sid: "s2", self: { id: "u2", roles: ["user"] } };
    expect(CsrStack.redrawFor(history, history.locations[3], jwtOf({ ...other, iat: 5, exp: 6, jti: "c" }))).toBe(true);
    expect(keysOf(history)).toEqual(["1:i2:prev", "i3:current"]);
  });

  test("the page on screen keeps its key through the transition that takes it off, and is drawn again after", () => {
    const history = historyOf([at(item, "i1"), at(item, "i2")]);
    CsrStack.redrawFor(history, history.locations[1], "someone");
    CsrStack.redrawFor(history, history.locations[1], "someone else");
    const next = at(item, "i3");
    expect(keysOf(history, { pending: next, phase: "preparing" })).toEqual(["1:i1:prev", "i2:current", "1:i3:pending"]);

    history.locations.push(next);
    history.idx = 2;
    expect(keysOf(history, { phase: "transitioning" })).toEqual(["i2:prev", "1:i3:current"]);
    expect(keysOf(history)).toEqual(["1:i2:prev", "1:i3:current"]);

    CsrStack.leave(history, history.locations[1]);
    expect(history.account?.leaving).toBeDefined();
    CsrStack.leave(history, next);
    expect(history.account?.leaving).toBeUndefined();
  });

  test("a page that stays on screen through two changes keeps the key it was drawn under", () => {
    const history = historyOf([at(item, "i1")]);
    CsrStack.redrawFor(history, history.locations[0], "someone");
    CsrStack.redrawFor(history, history.locations[0], "someone else");
    CsrStack.redrawFor(history, history.locations[0], null);
    expect(history.account?.generation).toBe(2);
    expect(keysOf(history)).toEqual(["i1:current"]);
  });

  test("another server draws every page again, and the page on screen gives its place up for the same address", () => {
    const history = historyOf([at(item, "i1"), at(tab, "t1")]);
    CsrStack.redrawFor(history, history.locations[1], "someone");
    ServerOrigin.active = "https://acme.example";
    try {
      expect(CsrStack.redrawFor(history, history.locations[1], "someone")).toBe(true);
      expect(CsrServer.isElsewhere("t1")).toBe(true);
      const next = at(tab, "t2");
      expect(keysOf(history, { pending: next, phase: "preparing" })).toEqual([
        "/tab:current",
        "1:/tab:pending",
        "1:i1:prev",
      ]);
      expect(CsrStack.redrawFor(history, history.locations[1], "someone")).toBe(false);
    } finally {
      ServerOrigin.active = null;
    }
  });

  test("a `cache` page that is on and under the screen is mounted once through a change of account", () => {
    const entry = at(tab, "t1");
    const history = historyOf([entry, entry]);
    CsrStack.redrawFor(history, entry, "someone");
    CsrStack.redrawFor(history, entry, "someone else");
    expect(keysOf(history)).toEqual(["/tab:current"]);
  });
});
