import { afterAll, beforeAll, expect, test } from "bun:test";
import { AkanError, Any } from "akanjs/base";
import { Logger, type LogRecord, RestClient, RestRequestError } from "akanjs/common";
import { AkanOption } from "akanjs/server";
import { Public } from "akanjs/signal";
import { JobTrace } from "../server/resolver/jobTrace";
import { ErrorReporting } from "./errorReporting";
import { SignalFailure } from "./SignalFailure";
import { setCanonicalLineMode } from "./trace";
import { wireServerOf } from "./wireServer.fixture";

const outside = Bun.serve({
  port: 0,
  fetch: (req) => {
    const { pathname } = new URL(req.url);
    return Response.json({ reason: `nothing at ${pathname}` }, { status: Number(pathname.split("/").at(-1)) });
  },
});
const api = new RestClient(`http://user:pass@${outside.url.host}/key-1`);
const askOutside = async (status: string) => await api.get(`/${status}?key=key-2`);
const lineOf = (status: number) => `GET ${outside.url.host} answered ${status}`;
const reported: unknown[] = [];
const { server, open } = wireServerOf("testOutsideRefusal", {
  endpoints: ({ query }) => ({
    uncaught: query(Any, { guards: [Public] })
      .param("status", String)
      .exec(askOutside),
    caught: query(Any, { guards: [Public], nullable: true })
      .param("status", String)
      .exec(async (status) => {
        try {
          return await askOutside(status);
        } catch (error) {
          if (!RestRequestError.is(error)) throw error;
          if (error.statusCode === 404) return null;
          return { ...(JSON.parse(error.message) as object), host: error.data?.host, status: error.data?.status };
        }
      }),
  }),
  option: new AkanOption().setErrorReporter((error) => void reported.push(error)),
});

const recordsOf = async (run: () => Promise<unknown>) => {
  const records: LogRecord[] = [];
  const removeSink = Logger.addSink((entry) => void records.push(entry.record), { minLevel: "warn" });
  reported.length = 0;
  try {
    await run();
    await ErrorReporting.flush();
  } finally {
    removeSink();
  }
  return records;
};

beforeAll(async () => await server.init());
afterAll(async () => {
  setCanonicalLineMode("off");
  await server.terminate();
  await outside.stop(true);
});

test("an app that catches a refusal reads the outside status and body off it", async () => {
  expect(await open().caught?.("404")).toBeNull();
  expect(await open().caught?.("409")).toEqual({
    reason: "nothing at /key-1/409",
    host: outside.url.host,
    status: 409,
  });
});

test("a refusal nobody caught is this server's 502, and its log line and report name the method, the host and the status", async () => {
  for (const mode of ["off", "all"] as const) {
    setCanonicalLineMode(mode);
    for (const status of [401, 403, 404, 429, 503]) {
      const records = await recordsOf(async () => {
        await expect(open().uncaught?.(String(status))).rejects.toMatchObject({
          statusCode: 502,
          code: "requestFailed",
        });
      });
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ level: "error", attrs: { status: 502, code: "requestFailed" } });
      expect(JSON.stringify(records)).toContain(lineOf(status));
      expect(JSON.stringify(records)).not.toMatch(/key-[12]|nothing at|user:pass/);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toBeInstanceOf(AkanError);
      expect(reported[0]).toMatchObject({
        code: "requestFailed",
        message: lineOf(status),
        statusCode: 502,
        data: { method: "GET", host: outside.url.host, status },
      });
      expect((reported[0] as Error).stack).toContain(`Error: ${lineOf(status)}\n`);
      expect(Bun.inspect(reported[0], { depth: 10 })).not.toMatch(/key-[12]|nothing at|user:pass/);
    }
  }
});

test("a visitor in production is told the server's own words for a 502", async () => {
  const { NODE_ENV } = process.env;
  process.env.NODE_ENV = "production";
  SignalFailure.reset();
  try {
    await expect(open().uncaught?.("404")).rejects.toMatchObject({ error: "Bad Gateway", statusCode: 502 });
  } finally {
    process.env.NODE_ENV = NODE_ENV;
    SignalFailure.reset();
  }
});

test("a job that an outside service refuses is logged by the method, the host and the status", async () => {
  setCanonicalLineMode("all");
  const records = await recordsOf(async () => {
    await expect(JobTrace.run("charge", undefined, async () => await askOutside("404"))).rejects.toMatchObject({
      statusCode: 404,
    });
  });
  expect(records.map(({ attrs }) => attrs)).toMatchObject([{ status: 502, err: lineOf(404) }]);
  expect(JSON.stringify(records)).not.toMatch(/key-[12]|nothing at|user:pass/);
});
