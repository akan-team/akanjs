import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { Translator } from "akanjs/client/translator";
import { Err } from "akanjs/common";
import { AgenticSurface, ToolRunner } from "use-agentic";
import { setTestEnv } from "../store.fixture";

let AgentContext: typeof import("./AgentContext").AgentContext;

beforeAll(async () => {
  setTestEnv("wordedfailuretest");
  Translator.seed("en", {
    base: {
      error: {
        forbidden: { t: "You do not have permission to do this." },
        requestFailed: { t: "That did not work. Please try again." },
      },
    },
    repairOrder: {
      error: {
        badDays: { t: "An order can be postponed by 1 to 60 days, not {days}" },
        closed: { t: "The order is closed" },
      },
    },
  });
  Translator.setActiveLocale("en");
  ({ AgentContext } = await import("./AgentContext"));
});

const refused = async (failure: unknown) => {
  const surface = new AgenticSurface();
  surface.registerTool([], { name: "postpone", run: () => Promise.reject(failure) });
  const runner = new ToolRunner(AgentContext.reported(surface));
  return await runner.run({ id: "c1", name: "postpone", args: {} }, new AbortController().signal);
};

describe("a tool the server refused", () => {
  test("is told in the dictionary's sentence with its values, its key left as the code", async () => {
    expect(await refused(new Err("repairOrder.error.badDays", { days: 900 }))).toMatchObject({
      error: "An order can be postponed by 1 to 60 days, not 900",
      code: "repairOrder.error.badDays",
    });
  });

  test("is told of an error whose class keeps its code in a private field", async () => {
    class OrderError extends Error {
      readonly #code = "orderClosed";
      get code() {
        return this.#code;
      }
    }
    expect(await refused(new OrderError("repairOrder.error.closed"))).toMatchObject({
      error: "The order is closed",
      code: "orderClosed",
    });
  });

  test("reads a guard's refusal as the page's message does", async () => {
    const guard = new Err.Forbidden("Access denied by guard: Owner");
    expect(await refused(guard)).toMatchObject({
      error: "You do not have permission to do this.",
      code: "forbidden",
    });
  });

  test("keeps the words of any other failure, and asks for no second try of a write that may have gone through", async () => {
    expect((await refused(new Error("The printer is out of paper."))).error).toBe("The printer is out of paper.");
    expect((await refused(new Err("repairOrder.error.unwritten"))).error).toBe("repairOrder.error.unwritten");
    const hidden = new Err("Internal Server Error", {}, { statusCode: 500 });
    expect((await refused(hidden)).error).toBe("Internal Server Error");
  });
});
