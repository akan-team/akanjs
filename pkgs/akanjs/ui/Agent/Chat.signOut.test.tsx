import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { AgentRunner, ChatMessage } from "use-agentic";
import { noteSignedIn } from "../../client/pagePeople";
import { l, mount as mountNode, setTestEnv } from "../testHelpers.fixture";
import type { ChatProps } from "./Chat";
import type { VoiceHandlers } from "./voice";

const appName = "chatsignouttest";
let DefaultChat: typeof import("./Chat").DefaultChat;
let Zone: typeof import("./Zone").Zone;

beforeAll(async () => {
  setTestEnv(appName);
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} });
  ({ DefaultChat } = await import("./Chat"));
  await (await import("./chatCode")).chatCode.preload();
  ({ Zone } = await import("./Zone"));
});

const unmounts: (() => void)[] = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  signIn(null);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
const mount = (node: ReactNode) => unmounts.push(mountNode(node).unmount);

const signIn = (claims: Record<string, unknown> | null) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const jwt = claims && `${part({ alg: "none" })}.${part({ appName, environment: "testing", ...claims })}.sig`;
  Object.defineProperty(document, "cookie", {
    get: () => (jwt ? `__Host-jwt:${appName}=${jwt}` : ""),
    configurable: true,
  });
};
const clerk = { iat: 1, self: { id: "clerk", nickname: "Kim", roles: ["user"] } };
const owner = { iat: 9, self: { id: "owner", nickname: "Lee", roles: ["user", "business"] } };

const change = (claims: Record<string, unknown> | null) =>
  act(async () => {
    signIn(claims);
    noteSignedIn(claims ? JSON.stringify(claims.self) : "");
    window.dispatchEvent(new Event("akan:auth"));
    await Bun.sleep(0);
  });

/** Answers "seen" at once; a text with "slow" in it is answered only once `finish` is called. */
const model = () => {
  const asked: string[] = [];
  const finish = Promise.withResolvers<void>();
  const runner: AgentRunner = {
    async *run({ messages, signal }) {
      const text = messages.findLast((message: ChatMessage) => message.role === "user")?.text ?? "";
      asked.push(text);
      yield { type: "text", delta: "seen" };
      if (text.includes("slow"))
        await Promise.race([finish.promise, new Promise((_, reject) => signal.addEventListener("abort", reject))]);
      yield { type: "done", stop: "end" };
    },
  };
  return { asked, runner, finish: finish.resolve };
};

const field = () => document.querySelector<HTMLTextAreaElement>("textarea");
const props = () => {
  const input = field() as unknown as Record<string, Record<string, (event: unknown) => void>>;
  return input[Object.keys(input).find((name) => name.startsWith("__reactProps$")) ?? ""];
};
const type = (value: string) => act(async () => props().onChange({ target: { value } }));
const press = (key: string) =>
  act(async () => {
    const value = field()?.value ?? "";
    props().onKeyDown({
      key,
      shiftKey: false,
      preventDefault: () => undefined,
      nativeEvent: {},
      currentTarget: { value, selectionStart: value.length, selectionEnd: value.length },
    });
    await Bun.sleep(0);
  });
const say = async (text: string) => {
  await type(text);
  await press("Enter");
};
const paste = (name: string) =>
  act(async () => {
    const files = [new File(["the owed sum"], name, { type: "text/plain" })];
    props().onPaste({ clipboardData: { files, getData: () => "" }, preventDefault: () => undefined });
    await Bun.sleep(5);
  });
const page = () => document.body.textContent ?? "";
const chat = (more: ChatProps) => mount(<DefaultChat defaultOpen {...more} />);

describe("a chat on a page that stays through a change of person", () => {
  test("a sign-out leaves the next person nothing that was typed, attached, sent or waiting to be sent", async () => {
    signIn(clerk);
    const { asked, runner } = model();
    chat({ runner });
    await say("Kim Mina owes 30000");
    await say("a slow one");
    await say("parked behind it");
    await paste("debts.txt");
    await type("half written");
    expect(page()).toContain("parked behind it");
    expect(page()).toContain("debts.txt");
    await change(null);
    expect(field()?.value).toBe("");
    for (const left of ["Kim Mina", "slow", "parked", "debts.txt", "half", "seen"]) expect(page()).not.toContain(left);
    await press("ArrowUp");
    expect(field()?.value).toBe("");
    await change(owner);
    await press("ArrowUp");
    expect(field()?.value).toBe("");
    expect(asked).toEqual(["Kim Mina owes 30000", "a slow one"]);
  });

  test("a parked message whose turn ends once another tab signed somebody else in is not sent as theirs", async () => {
    signIn(clerk);
    const { asked, runner, finish } = model();
    mount(
      <Zone id="desk" runner={runner}>
        <DefaultChat defaultOpen inline />
      </Zone>,
    );
    await say("a slow one");
    await say("parked behind it");
    signIn(owner);
    await act(async () => {
      finish();
      await Bun.sleep(5);
    });
    expect(asked).toEqual(["a slow one"]);
    expect(page()).not.toContain("parked behind it");
  });

  test("a refreshed token, a new nickname and a role added lose nothing", async () => {
    signIn(clerk);
    const { asked, runner, finish } = model();
    chat({ runner });
    await say("Kim Mina owes 30000");
    await say("a slow one");
    await say("parked behind it");
    await paste("debts.txt");
    await type("half written");
    await change({ ...clerk, iat: 2, self: { ...clerk.self, nickname: "Kim M.", roles: ["user", "business"] } });
    for (const kept of ["Kim Mina owes 30000", "parked behind it", "debts.txt", "seen"]) expect(page()).toContain(kept);
    expect(field()?.value).toBe("half written");
    await act(async () => {
      finish();
      await Bun.sleep(5);
    });
    expect(asked).toEqual(["Kim Mina owes 30000", "a slow one", "parked behind it"]);
  });

  test("what somebody wrote before signing in is still there after it", async () => {
    chat({ runner: model().runner });
    await type("When is my toaster ready?");
    await change(clerk);
    expect(field()?.value).toBe("When is my toaster ready?");
  });

  test("words said before a sign-out and understood after it reach no draft", async () => {
    signIn(clerk);
    const heard: VoiceHandlers[] = [];
    const stops: string[] = [];
    const voice = {
      listen: (handlers: VoiceHandlers) => {
        heard.push(handlers);
        return { stop: () => void stops.push("stopped") };
      },
      speak: () => ({ cancel: () => undefined, done: Promise.resolve() }),
    };
    chat({ runner: model().runner, voice });
    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="base.agentListen"]')?.click());
    expect(heard).toHaveLength(1);
    await change(null);
    expect(stops).toEqual(["stopped"]);
    act(() => {
      heard[0].onInterim?.("Kim Mina");
      heard[0].onFinal("Kim Mina owes 30000");
    });
    expect(field()?.value).toBe("");
  });
});
