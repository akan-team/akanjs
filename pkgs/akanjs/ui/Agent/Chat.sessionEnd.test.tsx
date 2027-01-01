import { afterAll, afterEach, beforeAll, expect, jest, test } from "bun:test";
import { act } from "react";
import type { AgentRunner } from "use-agentic";
import { jwtOf, type StackedUnits, stackedUnits } from "../Load/stackedUnits.fixture";
import { mount } from "../testHelpers.fixture";

let { screenOf, open, elapse, close, setAuth, resetAuth } = {} as StackedUnits;
let DefaultChat: typeof import("./Chat").DefaultChat;
let unmount = () => {};

beforeAll(async () => {
  ({ screenOf, open, elapse, close, setAuth, resetAuth } = await stackedUnits());
  ({ DefaultChat } = await import("./Chat"));
  await (await import("./chatCode")).chatCode.preload();
});
afterEach(async () => {
  unmount();
  await close();
});
afterAll(() => void jest.useRealTimers());

const tokenOf = (sub: string) => jwtOf(sub, { self: { id: sub, nickname: sub } });
const runner: AgentRunner = {
  async *run() {
    yield { type: "done", stop: "end" };
  },
};
const field = () => document.querySelector<HTMLTextAreaElement>("textarea");
const type = (value: string) =>
  act(async () => {
    const input = field() as unknown as Record<string, { onChange: (event: unknown) => void }>;
    input[Object.keys(input).find((name) => name.startsWith("__reactProps$")) ?? ""].onChange({ target: { value } });
  });
const openChat = async () => {
  setAuth({ jwt: tokenOf("mina") });
  open("/start", [screenOf("start", [])]);
  ({ unmount } = mount(<DefaultChat defaultOpen inline runner={runner} />));
  await elapse(100);
  await type("half written");
};

test("a session that ends by itself leaves its person the message half written", async () => {
  await openChat();
  await act(async () => resetAuth({ sessionEnded: true }));
  await elapse(100);
  await act(async () => setAuth({ jwt: tokenOf("mina") }));
  await elapse(100);
  expect(field()?.value).toBe("half written");
});

test("somebody else who signs in after a session that ended by itself finds nothing of it", async () => {
  await openChat();
  await act(async () => resetAuth({ sessionEnded: true }));
  await elapse(100);
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  await elapse(100);
  expect(field()?.value).toBe("");
});
