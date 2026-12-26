import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { Logger, RestClient } from "akanjs/common";
import { outsideCall } from "akanjs/server";
import { runTraced, setTraceEnabled, SignalTrace, type SpanRecord, traceSpan } from "../../signal/trace";
import { MAX_LABEL_VALUES, metricRegistry, OVERFLOW_LABEL_VALUE } from "./metricRegistry";

afterEach(() => setTraceEnabled(false));

const familyOf = (name: string) => metricRegistry.snapshot().find((family) => family.name === name);

const outcomesOf = (service: string) => {
  const family = familyOf("akan_outside_calls_total");
  if (family?.type !== "counter") return {};
  return Object.fromEntries(
    family.samples
      .filter(({ labels }) => labels.service === service)
      .map(({ labels, value }) => [labels.outcome, value]),
  );
};
const timedOf = (service: string) => {
  const family = familyOf("akan_outside_call_duration_seconds");
  return family?.type === "histogram" ? family.samples.find(({ labels }) => labels.service === service) : undefined;
};

const failing = async (service: string, error: unknown) =>
  await outsideCall(service, async () => await Promise.reject(error)).catch((caught: unknown) => caught);

const serving = async (answer: () => Response | Promise<Response>, run: (address: string) => Promise<void>) => {
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer });
  await run(`http://127.0.0.1:${server.port}`);
};

describe("outsideCall", () => {
  test("gives back what the call does and counts it with its time", async () => {
    const answer = { ok: true };
    expect(
      await outsideCall("test-ok", async () => {
        await Bun.sleep(12);
        return answer;
      }),
    ).toBe(answer);
    expect(outcomesOf("test-ok")).toEqual({ ok: 1 });
    expect(timedOf("test-ok")?.count).toBe(1);
    expect(timedOf("test-ok")?.sum).toBeGreaterThanOrEqual(0.01);
  });

  test("throws the very error of the call, and tells a limit reached and a call given up from a failure", async () => {
    const refused = new AkanError("refused", "Refused for the test.", { statusCode: 503 });
    const mail = Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" });
    const named = Object.assign(new Error("util.error.storageUnanswered"), {
      cause: new DOMException("The operation timed out.", "TimeoutError"),
    });
    for (const [error, outcome] of [
      [refused, "failed"],
      ["a string", "failed"],
      [undefined, "failed"],
      [mail, "timeout"],
      [named, "timeout"],
      [new DOMException("The operation was aborted.", "AbortError"), "cancelled"],
    ] as const) {
      const before: Record<string, number> = outcomesOf("test-throws");
      expect(await failing("test-throws", error)).toBe(error);
      const after: Record<string, number> = outcomesOf("test-throws");
      expect((after[outcome] ?? 0) - (before[outcome] ?? 0)).toBe(1);
    }
    const thrownAtOnce = () => {
      throw refused;
    };
    expect(await outsideCall("test-throws", thrownAtOnce).catch((caught: unknown) => caught)).toBe(refused);
    expect(timedOf("test-throws")?.count).toBe(7);
  });

  test("takes the outcome from the caller where an answer is a failure or an error is an answer", async () => {
    const push = { status: 503 };
    const pushed = await outsideCall("test-told", async () => push, {
      outcomeOfAnswer: ({ status }) => (status === 200 ? "ok" : "failed"),
    });
    expect(pushed).toBe(push);
    expect(outcomesOf("test-told")).toEqual({ failed: 1 });
    const missing = new AkanError("missing", "No such file.", { statusCode: 404 });
    const outcomeOfError = (error: unknown) => (error === missing ? ("ok" as const) : undefined);
    const read = async (error: Error) =>
      await outsideCall("test-told", async () => await Promise.reject(error), { outcomeOfError });
    await expect(read(missing)).rejects.toBe(missing);
    await expect(read(new DOMException("Too late.", "TimeoutError"))).rejects.toThrow("Too late.");
    expect(outcomesOf("test-told")).toEqual({ failed: 1, ok: 1, timeout: 1 });
  });

  test("keeps the answer and the error of a call whose outcome function fails, and counts the default", async () => {
    const warned = spyOn(Logger, "warn").mockImplementation(() => undefined);
    const fails = () => {
      throw new TypeError("undefined is not an object");
    };
    const paid = { id: 1 };
    expect(await outsideCall("test-mistake", async () => paid, { outcomeOfAnswer: fails })).toBe(paid);
    const refused = new Error("Refused.");
    const call = outsideCall("test-mistake", async () => await Promise.reject(refused), { outcomeOfError: fails });
    await expect(call).rejects.toBe(refused);
    expect(outcomesOf("test-mistake")).toEqual({ ok: 1, failed: 1 });
    expect(warned.mock.calls.map(([line]) => String(line).includes("test-mistake"))).toEqual([true, true]);
    warned.mockRestore();
  });

  test("tells a call ended by a reason of the caller's own from a failure once outcomeOfError names it", async () => {
    const left = new Error("the visitor left");
    const signal = AbortSignal.abort(left);
    const call = async () => await fetch("http://127.0.0.1:9", { signal });
    await expect(outsideCall("test-left", call)).rejects.toBe(left);
    const outcomeOfError = (error: unknown) => (error === left ? ("cancelled" as const) : undefined);
    await expect(outsideCall("test-left", call, { outcomeOfError })).rejects.toBe(left);
    expect(outcomesOf("test-left")).toEqual({ failed: 1, cancelled: 1 });
  });

  test("counts a fetch that ran into its limit as a timeout", async () => {
    const { promise: never, resolve } = Promise.withResolvers<Response>();
    await serving(
      () => never,
      async (address) => {
        const signal = AbortSignal.timeout(30);
        await expect(outsideCall("test-silent", async () => await fetch(address, { signal }))).rejects.toThrow();
        resolve(new Response());
      },
    );
    expect(outcomesOf("test-silent")).toEqual({ timeout: 1 });
  });

  test("is a span under the step that made it, only while the trace is recorded in full", async () => {
    const spansOf = async (mode: "full" | "context") => {
      const trace = new SignalTrace("payOrder", "mutation", { mode });
      await runTraced(trace, async () => {
        await traceSpan("handler", async () => await outsideCall("test-span", async () => await Bun.sleep(5)));
      });
      return trace.spans;
    };
    const spans = await spansOf("full");
    const named = (name: string) => spans.find((span) => span.name === name) as SpanRecord;
    expect(named("outside:test-span").parentId).toBe(named("handler").id);
    expect(named("outside:test-span").durationMs).toBeGreaterThanOrEqual(4);
    expect(await spansOf("context")).toEqual([]);
    expect(outcomesOf("test-span")).toEqual({ ok: 2 });
  });
});

describe("a RestClient with a name", () => {
  test("is counted as an outside call, and one without is not", async () => {
    const before = JSON.stringify(familyOf("akan_outside_calls_total"));
    await serving(
      () => Response.json({ id: 1 }),
      async (baseUrl) => expect(await new RestClient({ baseUrl }).get<{ id: number }>("/users/1")).toEqual({ id: 1 }),
    );
    expect(JSON.stringify(familyOf("akan_outside_calls_total"))).toBe(before);
    let status = 200;
    await serving(
      () => Response.json({ id: 1 }, { status }),
      async (baseUrl) => {
        const billing = new RestClient({ baseUrl, name: "test-billing" });
        expect(await billing.get<{ id: number }>("/users/1")).toEqual({ id: 1 });
        status = 503;
        await expect(billing.get("/users/1")).rejects.toMatchObject({ code: "requestFailed", statusCode: 503 });
      },
    );
    expect(outcomesOf("test-billing")).toEqual({ ok: 1, failed: 1 });
  });

  test("counts its own limit as a timeout, and the caller's signal as given up", async () => {
    const { promise: never, resolve } = Promise.withResolvers<Response>();
    await serving(
      () => never,
      async (baseUrl) => {
        const slow = new RestClient({ baseUrl, name: "test-slow", timeout: 30 });
        const other = new AbortController();
        await expect(slow.get("/", { signal: other.signal })).rejects.toThrow();
        const left = slow.get("/", { signal: other.signal, timeout: 10_000 });
        other.abort();
        await expect(left).rejects.toThrow();
        resolve(new Response());
      },
    );
    expect(outcomesOf("test-slow")).toEqual({ timeout: 1, cancelled: 1 });
  });
});

test("names past the cap share one label", async () => {
  for (let idx = 0; idx < MAX_LABEL_VALUES + 5; idx++) await outsideCall(`test-many-${idx}`, async () => undefined);
  expect(Object.values(outcomesOf(OVERFLOW_LABEL_VALUE))[0]).toBeGreaterThanOrEqual(5);
  expect(timedOf(OVERFLOW_LABEL_VALUE)?.count).toBeGreaterThanOrEqual(5);
});
