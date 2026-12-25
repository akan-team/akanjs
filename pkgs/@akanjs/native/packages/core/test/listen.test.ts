import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { definePlugin } from "../src/index.ts";
import { type BridgeRequest, type BridgeResponse, errorResponse } from "../src/protocol.ts";
import { runtime } from "../src/runtime.ts";
import { installMockHost, type MockHost } from "../src/testing.ts";

interface Api {
  turn(args: { to: string }): Promise<{ to: string }>;
}
const microtasks = async () => {
  for (let i = 0; i < 20; i++) await null;
};

/** The mock host, which counts as the shells do; its answers to $listen and $unlisten wait until the test lets them go. */
const slowHost = (refuseFirst = false) => {
  const screen = definePlugin<Api, { change: string }>("screen", { methods: ["turn"], events: ["change"] });
  const host = installMockHost({
    plugins: { screen: { events: ["change"], methods: { turn: (args) => args } } },
  });
  const held: (() => void)[] = [];
  const rt = runtime();
  const transport = rt.transport;
  if (!transport) throw new Error("the mock host has no transport");
  let refused = !refuseFirst;
  rt.transport = {
    async send(req: BridgeRequest): Promise<BridgeResponse> {
      const refuse = !refused && req.method === "$listen";
      refused ||= refuse;
      const answer = refuse ? errorResponse(req.id, "INTERNAL", "still starting") : transport.send(req);
      if (req.method.startsWith("$")) await new Promise<void>((resolve) => held.push(resolve));
      return await answer;
    },
  };
  const answer = async () => {
    for (const release of held.splice(0)) release();
    await microtasks();
  };
  return { host, screen, answer, sent: () => host.requests.map(({ method }) => method) };
};

let host: MockHost | null = null;
let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  host?.uninstall();
  host = null;
  warn.mockRestore();
});

describe("listen, then the call that causes the event", () => {
  test("the next page's $listen does not wait for the last page's $unlisten", async () => {
    const slow = slowHost();
    const { screen } = slow;
    host = slow.host;
    const leave = screen.listen("change", () => undefined);
    await slow.answer();
    leave();
    await microtasks();
    const stop = screen.listen("change", () => undefined);
    await screen.turn({ to: "landscape" });
    expect(slow.sent()).toEqual(["$listen", "$unlisten", "$listen", "turn"]);
    await slow.answer();
    expect(host.subscriptions("screen", "change")).toBe(1);
    stop();
    await microtasks();
    expect(host.subscriptions("screen", "change")).toBe(0);
  });

  test("two listeners for one event each, one after the other, hear one each", async () => {
    const slow = slowHost();
    const { screen } = slow;
    host = slow.host;
    const heard: string[] = [];
    for (const to of ["landscape", "portrait"]) {
      screen.listen("change", (type) => heard.push(type), { once: true });
      await screen.turn({ to });
      expect(host.emit("screen", "change", to)).toBe(true);
      if (to === "landscape") await slow.answer();
      await microtasks();
    }
    expect(heard).toEqual(["landscape", "portrait"]);
    expect(slow.sent()).toEqual(["$listen", "turn", "$unlisten", "$listen", "turn"]);
  });

  test("one stopped before the host answered it leaves the one after it listening", async () => {
    const slow = slowHost();
    const { screen } = slow;
    host = slow.host;
    screen.listen("change", () => undefined)();
    await microtasks();
    screen.listen("change", () => undefined);
    await screen.turn({ to: "landscape" });
    expect(slow.sent()).toEqual(["$listen", "$listen", "turn"]);
    await slow.answer();
    await slow.answer();
    expect(slow.sent()).toEqual(["$listen", "$listen", "turn", "$unlisten"]);
    expect(host.subscriptions("screen", "change")).toBe(1);
  });

  test("one the host refused, and so never counted, takes no other's place", async () => {
    const slow = slowHost(true);
    const { screen } = slow;
    host = slow.host;
    screen.listen("change", () => undefined)();
    await microtasks();
    screen.listen("change", () => undefined);
    await microtasks();
    await slow.answer();
    await slow.answer();
    expect(host.subscriptions("screen", "change")).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
