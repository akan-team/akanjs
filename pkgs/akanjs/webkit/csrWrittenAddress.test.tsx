import "../test/registerDom";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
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

for (const name of ["tag", "한글", "a b", "100%", "50% 할인", "한글/"])
  for (const [spelling, address] of Object.entries(writes))
    test(`a page at /${name} that writes its address ${spelling} while a guard thinks loses no press`, async () => {
      history.open("/en/list");
      const frame = mountFrame("/en/list", [{ segment: "list" }, { segment: name }, { segment: "other" }]);
      await pass(100);
      await press(() => client.router.push(`/${name}`));
      await pass(1000);
      const thinks = Promise.withResolvers<boolean>();
      const stop = client.router.addNavigationGuard(({ to }) => (to?.includes("/other") ? thinks.promise : true));
      await press(() => client.router.push("/other"));
      await go(() => client.router.replace(`${address(name)}?tab=1`, { shallow: true }));
      await pass(50);
      await go(() => thinks.resolve(true));
      await pass(1000);
      stop();
      expect([frame.text(), window.location.pathname]).toEqual(["other", "/en/other"]);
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
