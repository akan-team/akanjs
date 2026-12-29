import "../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";
import { WalkHistory } from "./walkHistory.fixture";

let { client, elapse, mountFrame } = {} as CsrFrame;
let history: WalkHistory;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, elapse, mountFrame } = frame);
    history = new WalkHistory();
  }),
);
afterAll(() => history.restore());
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));
const pass = async (ms: number) => {
  for (let waited = 0; waited < ms; waited += 10) await elapse(10);
};
const writes: Record<string, (name: string) => string> = {
  "as `router.getPath()` gives it": () => client.router.getPath(),
  "as the browser gives it": () => window.location.pathname,
  "as it was pushed": (name) => `/${name}`,
};

const names = ["tag", "한글", "a b", "100%", "50% 할인", "한글/"];
const cases = names.flatMap((name) =>
  Object.entries(writes).map(([spelling, addressOf]) => ({ name, spelling, addressOf })),
);
const openOn = async (name: string) => {
  history.open("/en/list");
  const screens = [{ segment: "list" }, { segment: name }, { segment: "other", drawsAfterMs: 100 }];
  const frame = mountFrame("/en/list", screens);
  await pass(100);
  await press(() => client.router.push(`/${name}`));
  await pass(1000);
  return frame;
};

describe("a page that writes its address loses no press", () => {
  test.each(cases)("at /$name, $spelling, while a guard thinks", async ({ name, addressOf }) => {
    const frame = await openOn(name);
    const thinks = Promise.withResolvers<boolean>();
    const stop = client.router.addNavigationGuard(({ to }) => (to?.includes("/other") ? thinks.promise : true));
    await press(() => client.router.push("/other"));
    await go(() => client.router.replace(`${addressOf(name)}?tab=1`, { shallow: true }));
    await pass(50);
    await go(() => thinks.resolve(true));
    await pass(1000);
    stop();
    expect([frame.text(), window.location.pathname]).toEqual(["other", "/en/other"]);
  });

  test.each(cases)("at /$name, $spelling, while the page pressed is drawn", async ({ name, addressOf }) => {
    const frame = await openOn(name);
    await press(() => client.router.push("/other"));
    await pass(30);
    await go(() => client.router.replace(`${addressOf(name)}?tab=1`, { shallow: true }));
    await pass(1000);
    expect([frame.text(), window.location.pathname, frame.stack().length]).toEqual(["other", "/en/other", 3]);
  });
});

test.each(cases)("a filter opened on /$name, $spelling, is no page of its own", async ({ name, addressOf }) => {
  const frame = await openOn(name);
  await press(() => client.router.push(`${addressOf(name)}?tab=1`));
  await pass(1000);
  expect([frame.stack().length, window.location.search]).toEqual([2, "?tab=1"]);
});

test("an address written while a guard thinks stays though a page left before asks to redirect", async () => {
  history.open("/en/list");
  const isKnown = Promise.withResolvers<void>();
  const guard = async () => {
    await isKnown.promise;
    client.router.redirect("/login");
  };
  const screens = [{ segment: "list" }, { segment: "orders" }, { segment: "login" }, { segment: "mine", guard }];
  const frame = mountFrame("/en/list", screens);
  await pass(100);
  await press(() => client.router.push("/mine"));
  await pass(50);
  await press(() => client.router.back());
  await pass(100);
  const thinks = Promise.withResolvers<boolean>();
  const stop = client.router.addNavigationGuard(({ to }) => (to === "/orders" ? thinks.promise : true));
  await press(() => client.router.push("/orders"));
  await go(() => client.router.replace("/list?tab=2", { shallow: true }));
  await go(() => isKnown.resolve());
  await pass(100);
  await go(() => thinks.resolve(false));
  await pass(1000);
  stop();
  expect([frame.text(), window.location.pathname + window.location.search]).toEqual(["list", "/en/list?tab=2"]);
});
