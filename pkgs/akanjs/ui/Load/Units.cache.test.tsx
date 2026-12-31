import "../../test/registerDom";
import { beforeAll, expect, test } from "bun:test";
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
  //? happy-dom rejects the animation a slide cancels, so the spring alone moves the pages.
  Object.defineProperty(document.documentElement, "animate", { value: undefined, configurable: true });
  ({ CSR } = await import("../System/CSR"));
});

const projectOf = { a: "p1", b: "p2" } as const;
test.each<[string, PageConfig]>([
  ["slides in", { transition: "stack", cache: true }],
  ["turns in place", { transition: "none", cache: true }],
])(
  "the list of a page its route keeps is that of the address it is opened at again, where it %s",
  async (_, config) => {
    const draw = async ({ id }: { id: "a" | "b" }) => {
      await Bun.sleep(20);
      return <main>{listOf(id, projectOf[id])}</main>;
    };
    mountFrame(
      "/en/room?id=a",
      [
        { segment: "room", search: "id", config, draw: draw as never },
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
    const rows = () =>
      [...document.querySelectorAll('#pageContainers [data-page-type="current"] p')].map((row) => row.textContent);
    expect(rows()).toEqual(["One", "Shared"]);
    for (const href of ["/home", "/room?id=b"]) {
      await act(async () => void client.router.push(href));
      await drawnWithin(1000);
    }
    expect(rows()).toEqual(["Two", "Shared"]);
    expect(lab.slice.get().queryArgsOfKeptItem).toEqual(["p2"]);
  },
);
