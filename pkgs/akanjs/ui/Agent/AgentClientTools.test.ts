import "../../test/registerDom";
import { beforeAll, expect, test } from "bun:test";
import { Translator } from "akanjs/client/translator";
import { Err } from "akanjs/common";
import { AgenticSurface, AgentSession } from "use-agentic";
import { setTestEnv } from "../../store/store.fixture";

let AgentClientTools: typeof import("./AgentClientTools").AgentClientTools;
let AgentContext: typeof import("../../store/agent/AgentContext").AgentContext;

beforeAll(async () => {
  setTestEnv("lenttoolstest");
  Translator.seed("en", { repairOrder: { error: { badDays: { t: "By 1 to 60 days, not {days}" } } } });
  Translator.setActiveLocale("en");
  ({ AgentClientTools } = await import("./AgentClientTools"));
  ({ AgentContext } = await import("../../store/agent/AgentContext"));
});

test("a lent tool the server refused is answered in the dictionary's sentence, as the page's chat is", async () => {
  const surface = new AgenticSurface();
  surface.registerTool([], {
    name: "postpone",
    run: () => Promise.reject(new Err("repairOrder.error.badDays", { days: 900 })),
  });
  const lent = new AgentClientTools(surface);
  expect(lent.list().map(({ name }) => name)).toEqual(["postpone"]);
  expect(await lent.run({ id: "c1", name: "postpone", args: {} })).toMatchObject({
    error: "By 1 to 60 days, not 900",
    code: "repairOrder.error.badDays",
  });
});

test("a lent tool's answer names what it changed in full", async () => {
  const surface = new AgenticSurface();
  let memo = "nothing yet";
  surface.registerResource([], { name: "memo", read: () => memo });
  surface.registerTool([], { name: "note", run: () => void (memo = "Called the customer twice") });
  expect(await new AgentClientTools(surface).run({ id: "c1", name: "note", args: {} })).toMatchObject({
    changes: [{ name: "memo", value: "Called the customer twice" }],
  });
});

test("a chat's own surface, whose failures are worded already, is lent with the same words", async () => {
  Translator.seed("en", { base: { error: { forbidden: { t: "You do not have permission to do this." } } } });
  const surface = new AgenticSurface();
  const refusal = new Err.Forbidden("Access denied by guard: Owner");
  surface.registerTool([], { name: "postpone", run: () => Promise.reject(refusal) });
  const { surface: chats } = new AgentSession(AgentContext.reported(surface), { run: async function* () {} });
  for (const view of [surface, chats])
    expect(await new AgentClientTools(view).run({ id: "c1", name: "postpone", args: {} })).toMatchObject({
      error: "You do not have permission to do this.",
      code: "forbidden",
    });
});
