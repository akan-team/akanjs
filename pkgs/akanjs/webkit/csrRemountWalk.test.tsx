import "../test/registerDom";
import { beforeAll, expect, spyOn, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";
import { CsrStack } from "./CsrStack";
import { usePageActivity } from "./usePageActivity";

let { client, close, drawnWithin, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, close, drawnWithin, mountFrame } = frame);
  }),
);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Mulberry32: the same seed plays the same moves. */
const dice = (seed: number) => {
  let at = seed;
  return <Item,>(...items: Item[]) => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * items.length)] as Item;
  };
};
const { happyDOM } = window as unknown as { happyDOM: { setWindowSize: (size: { width: number }) => void } };
const jwtOf = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
const settings: PageConfig[] = [
  { transition: "none" },
  { transition: "none", previousPageStays: 100 },
  { transition: "none", previousPageStays: "untilDrawn" },
  { transition: { base: "stack", lg: "none" } },
];

/** The rooms the one instance drew under the address of another, as it does only while one gone back to is read. */
let strayed: string[] = [];
const Room = ({ id, asker }: { id: string; asker: string }) => {
  const { location } = client.usePathCtx();
  const { pathname } = location;
  const isOnScreen = usePageActivity() === "current";
  if (isOnScreen && CsrStack.sharesInstance(location) && !pathname.endsWith(`/${id}`))
    strayed.push(`${id} under ${pathname}`);
  return <main data-asker={asker}>{id}</main>;
};

const walk = async (seed: number) => {
  strayed = [];
  const pick = dice(seed);
  let account = 0;
  const draw = async ({ id }: { id: string }) => {
    const asker = client.getAuthToken() ?? "";
    await wait(pick(0, 5, 40, 150, 150, 600));
    if (pick(...Array(12).keys()) === 0) throw new Error("the room is down");
    if (id === "moved") return client.router.redirect("/room/a") as never;
    return <Room id={id} asker={asker} />;
  };
  const guard = async () => void (await wait(pick(0, 0, 60)));
  const config = { ...pick(...settings), remount: false };
  const room = { segment: "room", param: "id", config, draw, ...(pick(true, false) ? { guard } : {}) };
  const home = { segment: "home", config: { transition: "none" } as const };
  const frame = mountFrame("/en/room/a", [room, home]);
  await drawnWithin(1000);
  const did: string[] = [];
  //? The page on screen as somebody signs in stays theirs who were there before, until it is left.
  let kept: string | undefined;
  const pathOf = () => pick("/room/a", "/room/b", "/room/c", "/room/d", "/room/moved", "/home");
  for (let turn = pick(2, 4, 7); turn > 0; turn -= 1) {
    const [does, to] = [
      pick("push", "push", "push", "replace", "back", "forward", "refresh", "account", "turn"),
      pathOf(),
    ];
    did.push(does === "push" || does === "replace" ? `${does} ${to}` : does);
    window.dispatchEvent(new Event("pointerdown"));
    if (does === "turn") frame.turnTo(pick(400, 1200));
    else if (does === "account") {
      kept = frame.seen.latest?.location.params.id;
      act(() => client.setAuth({ jwt: jwtOf(`somebody ${(account += 1)}`) }));
    } else
      await act(async () =>
        VisitorMove.make(() => {
          if (does === "forward") window.history.forward();
          else if (does === "push" || does === "replace") void client.router[does](to);
          else if (does === "back") void client.router.back();
          else void client.router.refresh();
        }),
      );
    await drawnWithin(pick(0, 25, 75, 200, 900));
  }
  await drawnWithin(4000);
  const { location, stackEntries } = frame.seen.latest ?? {};
  const front = frame.container.querySelector('[data-page-type="current"]');
  const isRoom = location?.pathname.includes("/room/");
  const at = isRoom ? location?.params.id : "home";
  const asker = front?.querySelector("main")?.getAttribute("data-asker");
  const hasGoneBack = did.includes("back") || did.includes("forward");
  const wrong = [
    ...(hasGoneBack ? [] : strayed),
    frame.isErrorShown() || frame.text() === at ? null : `${at} shows "${frame.text()}"`,
    frame.isErrorShown() || !isRoom || at === kept || asker === (client.getAuthToken() ?? "")
      ? null
      : `${at} is ${asker}'s`,
    stackEntries?.some(({ isAhead }) => isAhead) ? "a page is still on its way" : null,
  ].filter((fault) => fault !== null);
  await act(async () => client.resetAuth());
  await close();
  return wrong.length ? `${seed}: ${wrong.join(", ")} after ${did.join(", ")}` : null;
};

test("wherever a walk between rooms that stay mounted comes to rest, the room drawn is the one of the address", async () => {
  const quiet = [spyOn(Logger, "error"), spyOn(Logger, "warn"), spyOn(Logger, "info")].map((spy) =>
    spy.mockImplementation(() => undefined),
  );
  const width = window.innerWidth;
  happyDOM.setWindowSize({ width: 1200 });
  const faults: string[] = [];
  for (let seed = 1; seed <= 150; seed += 1) {
    const fault = await walk(seed);
    if (fault) faults.push(fault);
  }
  happyDOM.setWindowSize({ width });
  for (const spy of quiet) spy.mockRestore();
  expect(faults).toEqual([]);
});
