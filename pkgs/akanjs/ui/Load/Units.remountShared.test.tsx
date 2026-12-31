import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act, type ReactNode } from "react";
import { type CsrFrame, csrFrameOf } from "../../webkit/csrFrame.fixture";
import { lab, listOf, rowsOf, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();
let { client, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});
let CSR: typeof import("../System/CSR").CSR;
beforeAll(async () => {
  await loadFrame();
  ({ CSR } = await import("../System/CSR"));
});

/** Rooms that all show one list, such as that of the rooms beside the one that is open, under `layouts`. */
const openRoom = async (config: PageConfig, options: Parameters<typeof listOf>[2] = {}, layouts: object[] = []) => {
  mountFrame(
    "/en/room/a",
    [
      {
        ...{ segment: "room", param: "id", config, layouts },
        draw: async ({ id }: { id: string }) => {
          const list = listOf(id, "p1", options);
          await Bun.sleep(100);
          return <main>{layouts.length ? id : list}</main>;
        },
      },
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
    const list = listOf("beside", "p1");
    const beside = {
      ...{ kind: "layout", keep: true, paramNames: [], isDrawn: true },
      render: ({ children }: { children: ReactNode }) => (
        <section>
          {list}
          {children}
        </section>
      ),
    };
    const { go, rows } = await openRoom(config, {}, [beside]);
    expect(rows()).toEqual(["One", "Shared"]);
    await act(async () => void lab.slice.do.setQueryArgsOfKeptItem("p2"));
    expect(rows()).toEqual(["Two", "Shared"]);
    await go(() => client.router.push("/room/b"));
    expect(rows()).toEqual(["Two", "Shared"]);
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
