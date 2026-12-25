import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import type { SerializedEndpoint } from "akanjs/signal";
import { act } from "react";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let MessageTry: typeof import("./WebSocket").MessageTry;
let appendMessage: typeof import("./Endpoint").appendMessage;

const calls = { say: mock(), listenSay: mock(() => () => undefined) };

beforeAll(async () => {
  setTestEnv("signalwebsockettest");
  const { registerClientRuntime } = await import("akanjs/client");
  ({ MessageTry } = await import("./WebSocket"));
  ({ appendMessage } = await import("./Endpoint"));
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map(), ...calls },
  } as never);
});

const endpoint: SerializedEndpoint = {
  type: "message",
  args: [
    { type: "msg", name: "text", refName: "String", example: "hello" },
    { type: "msg", name: "times", refName: "Int", example: 3 },
  ],
  returns: { refName: "String" },
};

describe("Signal.Message.Try", () => {
  test("sends each argument the request names, in the endpoint's order", async () => {
    const { container, unmount } = mount(<MessageTry endpointKey="say" endpoint={endpoint} />);
    const [listen, send] = container.querySelectorAll("button");
    await act(async () => listen?.click());
    await act(async () => send?.click());
    expect(calls.say.mock.calls).toEqual([["hello", 3]]);
    unmount();
  });
});

describe("appendMessage", () => {
  test("a null between the texts of a nullable endpoint adds a line of its own and keeps the texts", () => {
    const shown = ["one", null, "two"].reduce(appendMessage, "");
    expect(shown).toBe("\none\nnull\ntwo");
  });

  test("objects, a flag and a number are kept as they came", () => {
    expect([{ id: 1 }, null, { id: 2 }].reduce(appendMessage, "" as never)).toEqual([
      { id: 1 },
      null,
      { id: 2 },
    ] as never);
    expect(appendMessage(true, false)).toBe(false);
    expect(appendMessage("", 3)).toBe(3 as never);
  });
});
