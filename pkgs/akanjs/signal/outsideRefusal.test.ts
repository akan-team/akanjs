import { afterAll, beforeAll, expect, test } from "bun:test";
import { Any } from "akanjs/base";
import { RestClient } from "akanjs/common";
import { AkanOption } from "akanjs/server";
import { Public } from "akanjs/signal";
import { ErrorReporting } from "./errorReporting";
import { wireServerOf } from "./wireServer.fixture";

const outside = Bun.serve({
  port: 0,
  fetch: (req) => new Response("their own words", { status: Number(new URL(req.url).pathname.slice(1)) }),
});
const api = new RestClient(outside.url.origin);
const reported: unknown[] = [];
const { server, open } = wireServerOf("testOutsideRefusal", {
  endpoints: ({ query }) => ({
    chargeAnswering: query(Any, { guards: [Public] })
      .param("status", String)
      .exec(async (status) => await api.get(`/${status}?key=sk_live`)),
  }),
  option: new AkanOption().setErrorReporter((error) => void reported.push(error)),
});

beforeAll(async () => await server.init());
afterAll(async () => {
  await server.terminate();
  await outside.stop(true);
});

test("an outside service that refuses the app is this server's 502, and is reported", async () => {
  for (const status of [401, 403, 404, 429, 503]) {
    reported.length = 0;
    await expect(open().chargeAnswering?.(String(status))).rejects.toMatchObject({
      statusCode: 502,
      code: "requestFailed",
    });
    await ErrorReporting.flush();
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({
      message: `GET ${outside.url.host}/${status} answered ${status}: their own words`,
      data: { status, body: "their own words" },
    });
  }
});
