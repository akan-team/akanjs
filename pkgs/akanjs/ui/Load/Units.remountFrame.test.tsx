import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act } from "react";
import { type CsrFrame, csrFrameOf } from "../../webkit/csrFrame.fixture";
import { lab, listOf, setUpKeptUnits } from "./keptUnits.fixture";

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

const projectOf = { a: "p1", b: "p2" } as const;
/** The rooms of a chat under the app's own frame, each with its list, and a home page without one. */
const openRoom = async (id: string, config: PageConfig) => {
  const frame = mountFrame(
    `/en/room/${id}`,
    [
      {
        ...{ segment: "room", param: "id", config },
        draw: async (params: { id: string }) => {
          await Bun.sleep(20);
          return <main>{listOf(params.id, projectOf[params.id as "a" | "b"])}</main>;
        },
      },
      { segment: "home", config: { transition: "none" } },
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
  const go = async (move: () => unknown) => {
    await act(async () => void move());
    await drawnWithin(1000);
  };
  const rows = () =>
    [...document.querySelectorAll('#pageContainers [data-page-type="current"] p')].map((row) => row.textContent);
  return { ...frame, go, rows };
};

describe.each<[string, PageConfig]>([
  ["mounted anew", { transition: "none" }],
  ["that stays mounted", { transition: "none", remount: false }],
])("the list of a room %s", (_, config) => {
  test("is that of the room, opened from the one before it", async () => {
    const { go, rows } = await openRoom("a", config);
    expect(rows()).toEqual(["One", "Shared"]);
    await go(() => client.router.push("/room/b"));
    expect(rows()).toEqual(["Two", "Shared"]);
    await go(() => client.router.back());
    expect(rows()).toEqual(["One", "Shared"]);
  });

  test("is that of the room, opened from another page", async () => {
    const { go, rows } = await openRoom("a", config);
    await go(() => client.router.push("/home"));
    await go(() => client.router.push("/room/b"));
    expect(rows()).toEqual(["Two", "Shared"]);
    expect(lab.slice.get().queryArgsOfKeptItem).toEqual(["p2"]);
  });

  test("is that of the room, gone back to over another page", async () => {
    const { go, rows } = await openRoom("a", config);
    await go(() => client.router.push("/home"));
    await go(() => client.router.push("/room/b"));
    await go(() => client.router.back());
    await go(() => client.router.back());
    expect(rows()).toEqual(["One", "Shared"]);
  });
});
