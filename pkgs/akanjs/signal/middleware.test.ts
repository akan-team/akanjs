import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Logger, type LogRecord } from "akanjs/common";
import { until } from "../test/until";
import { buildEndpoint } from "./endpointInfo";
import { type ErrorReportContext, ErrorReporting } from "./errorReporting";
import { Exception } from "./exception";
import { Public } from "./guards";
import { Timeout } from "./middleware";
import { SignalContext } from "./signalContext";

const adaptor = { logger: new Logger("Shop") } as never;
const endpointOf = (timeout: number) => buildEndpoint.mutation(Boolean, { guards: [Public], timeout }).exec(() => true);
const contextOf = (timeout: number) =>
  ({
    key: "charge",
    endpointInfo: endpointOf(timeout),
    adaptor,
    bodyReadTime: { ms: 0, pending: null },
  }) as unknown as SignalContext;

const lateCall = async (handler: () => unknown) => {
  const isAnswered = Promise.withResolvers<void>();
  const records: LogRecord[] = [];
  const reports: [string, ErrorReportContext][] = [];
  const removeSink = Logger.addSink((entry) => void records.push(entry.record));
  ErrorReporting.use((error, context) => void reports.push([error.message, context]));
  try {
    const deadline = await new Timeout().use();
    const answered = await SignalContext.run(
      adaptor,
      endpointOf(10),
      "charge",
      "http",
      async () =>
        await deadline(contextOf(10), async () => {
          await isAnswered.promise;
          return await handler();
        }),
    ).catch((error: unknown) => error);
    isAnswered.resolve();
    const [answer] = records;
    await until(() => records.length > 1, 5_000, 5).catch(() => undefined);
    await ErrorReporting.flush();
    return { answered, answer, late: records.slice(1), reports };
  } finally {
    removeSink();
  }
};

afterEach(() => ErrorReporting.use(null));

describe("Timeout", () => {
  test("waits for a deadline longer than a timer holds with one timer, not one a millisecond", async () => {
    const deadline = await new Timeout().use();
    const timers = spyOn(globalThis, "setTimeout");
    try {
      expect(await deadline(contextOf(30 * 24 * 60 * 60 * 1000), async () => await Bun.sleep(30))).toBeUndefined();
      expect(timers).toHaveBeenCalledTimes(1);
    } finally {
      timers.mockRestore();
    }
  });

  test("logs and reports what a handler throws after its call was answered, under the call's trace id", async () => {
    const { answered, answer, late, reports } = await lateCall(() => {
      throw new TypeError("charged, and the row was not written");
    });
    expect(answered).toMatchObject({ statusCode: 504, message: "base.error.gatewayTimeout" });
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({
      level: "error",
      name: "Shop",
      traceId: answer?.traceId,
      attrs: { type: "TypeError", status: 500, stack: expect.stringContaining("middleware.test.ts") },
    });
    expect(late[0]?.message).toMatch(
      /^Error mutation-charge, \d+ms after its timeout: charged, and the row was not written$/,
    );
    expect(reports).toEqual([
      ["base.error.gatewayTimeout", expect.objectContaining({ endpoint: "mutation:charge" })],
      [
        "charged, and the row was not written",
        expect.objectContaining({ source: "server", endpoint: "mutation:charge", traceId: answer?.traceId }),
      ],
    ]);
  });

  test("warns of a late refusal without a report, and says when a late call went well", async () => {
    const refused = await lateCall(() => {
      throw new Exception(409, "order.error.taken");
    });
    expect(refused.late).toMatchObject([{ level: "warn", attrs: { status: 409 } }]);
    expect(refused.reports).toHaveLength(1);

    const done = await lateCall(() => true);
    expect(done.late).toMatchObject([{ level: "info", name: "Shop", traceId: done.answer?.traceId }]);
    expect(done.late[0]?.message).toMatch(/^mutation-charge ended well, \d+ms after its timeout$/);
    expect(done.reports).toHaveLength(1);
  });
});
