import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { AgentRunner } from "use-agentic";
import { byRole, l, mount, pressKey, setTestEnv, waitFor } from "../testHelpers.fixture";

let lib: typeof import("use-agentic");
let DefaultChat: typeof import("./Chat").DefaultChat;

beforeAll(async () => {
  setTestEnv("chatfocustest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  lib = await import("use-agentic");
  ({ DefaultChat } = await import("./Chat"));
});

let close = () => {};
afterEach(() => close());

describe("a chat's button that goes with what it ends", () => {
  test("Stop and Clear leave the focus in the composer", async () => {
    const held = Promise.withResolvers<void>();
    const runner: AgentRunner = {
      async *run() {
        yield { type: "text", delta: "Looking" };
        await held.promise;
      },
    };
    const session = new lib.AgentSession(new lib.AgenticSurface(), runner, {});
    ({ unmount: close } = mount(
      <lib.AgentProvider session={session}>
        <DefaultChat defaultOpen />
      </lib.AgentProvider>,
    ));
    const composer = () => document.querySelector("textarea");
    act(() => void session.send("look"));
    await waitFor(() => session.isRunning && !!document.body.textContent?.includes("base.stop"));
    pressKey(byRole("button", "base.stop"), "Enter");
    held.resolve();
    await waitFor(() => !document.body.textContent?.includes("base.stop"));
    expect(document.activeElement).toBe(composer());
    pressKey(byRole("button", "base.agentClear"), "Enter");
    await waitFor(() => !session.messages.length);
    expect(document.activeElement).toBe(composer());
  });
});
