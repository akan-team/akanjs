import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act, type ReactNode, useContext, useState } from "react";
import { type CsrFrame, csrFrameOf } from "../../webkit/csrFrame.fixture";
import { pageLeavingContext } from "../pageLeavingContext";
import { l } from "../testHelpers.fixture";
import { lab, listOf, rowsOf, setUpKeptUnits, tooSlow } from "./keptUnits.fixture";

setUpKeptUnits();
let { client, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});
let CSR: typeof import("../System/CSR").CSR;
let Stream: typeof import("./Stream").default;
beforeAll(async () => {
  await loadFrame();
  const fetch = {
    sortKeyMap: new Map([["keptItem", ["latest"]]]),
    filterQueryMap: new Map([["keptItem", {}]]),
    instance: lab.session,
    setJwt: (jwt: string | null) => void (lab.session.jwt = jwt),
    setOrigin: () => undefined,
  };
  client.registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch } as never);
  ({ CSR } = await import("../System/CSR"));
  ({ default: Stream } = await import("./Stream"));
});

/** A layout around every room, whose `render` runs once for all of them where it reads nothing of the address. */
const layoutOf = (what: () => ReactNode | Promise<ReactNode>, options: object = { keep: true }) => ({
  ...{ kind: "layout", paramNames: [], isAsync: true, ...options },
  render: async ({ children }: { children: ReactNode }) => (
    <section>
      {await what()}
      {children}
    </section>
  ),
});

interface RoomList extends NonNullable<Parameters<typeof listOf>[2]> {
  /** Drawn by a part of the page that goes on with the list it was given first. */
  isHeld?: boolean;
}
const Held = ({ children }: { children: ReactNode }) => useState(children)[0];

/** Rooms that all show one list, such as that of the rooms beside the one that is open, under `layouts`. */
const openRoom = async (config: PageConfig, options: RoomList = {}, layouts: object[] = []) => {
  mountFrame(
    "/en/room/a",
    [
      {
        ...{ segment: "room", param: "id", config, layouts },
        draw: async ({ id }: { id: string }) => {
          const list = options.isHeld ? <Held>{listOf(id, "p1", options)}</Held> : listOf(id, "p1", options);
          await Bun.sleep(100);
          return <main>{layouts.length ? id : list}</main>;
        },
      },
      { segment: "lobby", config: { transition: "none" }, layouts },
    ],
    {
      draws: (values) => (
        <client.csrContext.Provider value={values}>
          <CSR.Wrapper appName="kepttest" lang="en">
            {null}
          </CSR.Wrapper>
        </client.csrContext.Provider>
      ),
    },
  );
  await drawnWithin(500);
  const go = async (move: () => unknown, meanwhile?: () => unknown) => {
    await act(async () => void move());
    if (meanwhile) {
      await drawnWithin(25);
      await act(async () => void meanwhile());
    }
    await drawnWithin(1000);
  };
  const rows = () =>
    [...document.querySelectorAll('#pageContainers [data-page-type="current"] p')].map((row) => row.textContent);
  return { go, rows };
};

const listLayoutOf = (options?: object) => layoutOf(() => listOf("beside", "p1", { limit: 1 }), options);
/** The second page of a list, once chosen, stays from room to room and as the app is refreshed. */
const expectSecondPage = async (
  config: PageConfig,
  options: RoomList,
  layouts: object[],
  next: "/lobby" | "/room/b" = "/room/b",
) => {
  lab.db.p1 = rowsOf("one", "two", "three");
  const { go, rows } = await openRoom(config, options, layouts);
  const second = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "2");
  await go(() => second?.click());
  const seen = [rows()];
  const { push, refresh, back } = client.router;
  const moves = [
    () => push(next),
    () => refresh(),
    () => refresh({ scope: "page" }),
    () => push("/room/c"),
    () => refresh(),
    () => back(),
  ];
  for (const move of moves) {
    await go(move);
    seen.push(rows());
  }
  expect(seen).toEqual(Array(moves.length + 1).fill(["two"]));
};

const staysMounted: PageConfig = { transition: "none", remount: false };
describe.each<[string, PageConfig]>([
  ["mounted anew", { transition: "none" }],
  ["that stays mounted", staysMounted],
])("a list that every room shows, on a room %s", (_, config) => {
  test("shows what the server holds as the next room is opened", async () => {
    lab.db.p1 = rowsOf("general");
    const { go, rows } = await openRoom(config);
    expect(rows()).toEqual(["general"]);
    lab.db.p1 = rowsOf("general", "new room");
    await go(() => client.router.push("/room/b"));
    expect(rows()).toEqual(["general", "new room"]);
  });

  test("is read once more as the next room opens where its rows are older than `staleTime` by then", async () => {
    lab.db.p1 = rowsOf("general");
    const { go, rows } = await openRoom(config, { staleTime: 50 });
    await go(
      () => client.router.push("/room/b"),
      () => {
        lab.db.p1 = rowsOf("general", "new room");
      },
    );
    expect(rows()).toEqual(["general", "new room"]);
  });

  test("keeps rows that were read after those of the next room", async () => {
    lab.db.p1 = rowsOf("general");
    const { go, rows } = await openRoom(config);
    await go(
      () => client.router.push("/room/b"),
      () => {
        lab.db.p1 = rowsOf("general", "new room");
        return lab.slice.do.refreshKeptItem();
      },
    );
    expect(rows()).toEqual(["general", "new room"]);
  });

  test("has the server tell it, where it is live, what came after the read of the next room", async () => {
    lab.makeLiveStore();
    const options = { cursor: "read for a" };
    const { go } = await openRoom(config, options);
    options.cursor = "read for b";
    await go(() => client.router.push("/room/b"));
    expect(lab.rooms.filter(({ isOpen }) => isOpen).map(({ cursors }) => cursors)).toEqual([["read for b"]]);
  });

  test("keeps the filter chosen in the browser where a layout that stays draws it", async () => {
    const { go, rows } = await openRoom(config, {}, [layoutOf(() => listOf("beside", "p1"))]);
    expect(rows()).toEqual(["One", "Shared"]);
    await act(async () => void lab.slice.do.setQueryArgsOfKeptItem("p2"));
    expect(rows()).toEqual(["Two", "Shared"]);
    await go(() => client.router.push("/room/b"));
    expect(rows()).toEqual(["Two", "Shared"]);
    await go(() => client.router.refresh());
    expect(rows()).toEqual(["Two", "Shared"]);
  });

  test("keeps its page number from room to room where a layout that stays draws it", async () => {
    await expectSecondPage(config, {}, [listLayoutOf()]);
  });

  test("leaves the words of a layout that stays as they are while they are read again in the next room", async () => {
    let isDown = false;
    const words = () => {
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      setTimeout(() => (isDown ? reject(tooSlow()) : resolve("words")), 60);
      return (
        <Stream of={promise} fallback={<p>reading</p>} error={<p>failed</p>}>
          {(shown) => <p>{shown}</p>}
        </Stream>
      );
    };
    const { go, rows } = await openRoom(config, {}, [layoutOf(words)]);
    const seen: string[] = [];
    const refresh = async () => {
      await go(
        () => client.router.refresh(),
        () => void seen.push(...rows().map(String)),
      );
      seen.push(...rows().map(String));
    };
    await go(() => client.router.push("/room/b"));
    await refresh();
    isDown = true;
    await refresh();
    expect(seen).toEqual(Array(4).fill("words"));
  });
});

test("a list that every room shows is read again as a room that stays mounted is gone back to", async () => {
  lab.db.p1 = rowsOf("general");
  const { go, rows } = await openRoom(staysMounted);
  await go(() => client.router.push("/room/b"));
  lab.db.p1 = rowsOf("general", "new room");
  await go(() => client.router.back());
  expect(rows()).toEqual(["general", "new room"]);
});

test("a list keeps its page number in a layout that does not read which room is open, though it does not keep", async () => {
  await expectSecondPage(staysMounted, {}, [listLayoutOf({})]);
});

test("a list in a part of the page that goes on with what it was given keeps its filter in the next room", async () => {
  const { go, rows } = await openRoom(staysMounted, { isHeld: true });
  await go(() => lab.slice.do.setQueryArgsOfKeptItem("p2"));
  await go(() => client.router.push("/room/b"));
  expect(rows()).toEqual(["Two", "Shared"]);
});

test("a list keeps its page in a layout that keeps, from a room to a page that does not stay mounted and back", async () => {
  await expectSecondPage(staysMounted, {}, [listLayoutOf()], "/lobby");
});

describe("whether a page counts as leaving", () => {
  const told = new Set<boolean>();
  const Told = () => {
    told.add(useContext(pageLeavingContext));
    return null;
  };
  const openTold = async (config: PageConfig) => {
    told.clear();
    return await openRoom(config, {}, [layoutOf(() => <Told />, {})]);
  };

  test("one that turns in place to its next address, and back, never does", async () => {
    const { go } = await openTold(staysMounted);
    await go(() => client.router.push("/room/b"));
    await go(() => client.router.back());
    expect([...told]).toEqual([false]);
  });

  test("one that slides away to its next address, as on a phone, does", async () => {
    const { go } = await openTold({ transition: "stack", remount: false });
    await go(() => client.router.push("/room/b"));
    expect(told.has(true)).toBe(true);
  });
});

test("a list follows the room in a layout that reads which one is open", async () => {
  const layout = {
    ...{ kind: "layout", paramNames: ["id"], isDrawn: true },
    render: ({ params, children }: { params: { id: string }; children: ReactNode }) => (
      <section>
        {listOf(params.id, "p1", { limit: 1 })}
        {children}
      </section>
    ),
  };
  lab.db.p1 = rowsOf("general");
  const { go, rows } = await openRoom(staysMounted, {}, [layout]);
  lab.db.p1 = rowsOf("new room");
  await go(() => client.router.push("/room/b"));
  expect(rows()).toEqual(["new room"]);
});
