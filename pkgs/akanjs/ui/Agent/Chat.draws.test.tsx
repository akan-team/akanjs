import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { AgentRunner, AgentSession, RunnerEvent } from "use-agentic";
import { until } from "../../test/until";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let lib: typeof import("use-agentic");
let DefaultChat: typeof import("./Chat").DefaultChat;
let DefaultMarkdown: typeof import("./Markdown").DefaultMarkdown;
let UiOverrideProvider: typeof import("../UiOverride").UiOverrideProvider;

beforeAll(async () => {
  setTestEnv("chatdrawstest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  lib = await import("use-agentic");
  ({ DefaultChat } = await import("./Chat"));
  await (await import("./chatCode")).chatCode.preload();
  ({ DefaultMarkdown } = await import("./Markdown"));
  ({ UiOverrideProvider } = await import("../UiOverride"));
});

const drawn = { answers: 0, code: [] as string[], rows: [] as string[] };
beforeEach(() => void Object.assign(drawn, { answers: 0, code: [], rows: [] }));

const counting = {
  AgentMarkdown: ({ children }: { children: string }) => {
    drawn.answers += 1;
    return <DefaultMarkdown>{children}</DefaultMarkdown>;
  },
  AgentCode: ({ text }: { text: string }) => {
    drawn.code.push(text);
    return <pre>{text}</pre>;
  },
  AgentToolRow: ({ name }: { name: string }) => {
    drawn.rows.push(name);
    return <div>{name}</div>;
  },
};

const text = (delta: string): RunnerEvent => ({ type: "text", delta });
//? `act` draws once for all that happened inside it, and the draws are what is counted here.
const batching = (on: boolean) => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: on });
let close = () => {};
afterEach(() => {
  batching(true);
  close();
});

const answering = (turn: (at: number) => AsyncIterable<RunnerEvent> | Iterable<RunnerEvent>): AgentRunner => {
  let at = 0;
  return {
    async *run() {
      yield* turn(at++);
    },
  };
};

const chatOf = (runner: AgentRunner) => {
  const surface = new lib.AgenticSurface();
  surface.registerTool([], { name: "readOrders", run: () => "3 orders" });
  const session = new lib.AgentSession(surface, runner, {});
  const chat: ReactNode = (
    <UiOverrideProvider value={counting}>
      <lib.AgentProvider session={session}>
        <DefaultChat defaultOpen />
      </lib.AgentProvider>
    </UiOverrideProvider>
  );
  close = mount(chat).unmount;
  batching(false);
  return session;
};
const log = () => document.querySelector('[role="log"]')?.textContent ?? "";
const say = async (session: AgentSession, message: string, end: string) => {
  await session.send(message);
  await until(() => log().endsWith(end));
};

describe("what a chat draws while an answer comes in", () => {
  test("a burst of pieces is drawn a few times, not once for each", async () => {
    const pieces = Array.from({ length: 400 }, (_, at) => `word${at} `);
    const session = chatOf(answering(() => [...pieces.map(text), { type: "done", stop: "end" }]));
    await say(session, "tell me", "word399");
    expect(drawn.answers).toBeLessThan(10);
  });

  test("an earlier answer and its call are not drawn again by a later turn", async () => {
    const session = chatOf(
      answering((at) =>
        at % 2
          ? [text(`Turn ${at}\n\n\`\`\`\ncode ${at}\n\`\`\``), { type: "done", stop: "end" }]
          : [
              { type: "toolCall", id: `c${at}`, name: "readOrders", args: {} },
              { type: "done", stop: "toolUse" },
            ],
      ),
    );
    await say(session, "first", "code 1");
    await say(session, "second", "code 3");
    expect(drawn.code).toEqual(["code 1", "code 3"]);
    //? Each call twice: as it runs, and with its result.
    expect(drawn.rows).toHaveLength(4);
  });

  test("what an answer has finished is not drawn again as its end is written", async () => {
    const written = Promise.withResolvers<void>();
    const session = chatOf(
      answering(async function* () {
        yield text("```\nfirst\n```\n\nThen ");
        for (let at = 0; at < 5; at += 1) {
          await Bun.sleep(30);
          yield text(`word${at} `);
        }
        written.resolve();
        yield { type: "done", stop: "end" };
      }),
    );
    void session.send("tell me");
    await written.promise;
    await until(() => log().endsWith("word4"));
    expect(drawn.answers).toBeGreaterThan(3);
    expect(drawn.code).toEqual(["first"]);
  });
});
