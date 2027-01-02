import { describe, expect, mock, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import { restoreRemoteError, StreamedRead } from "akanjs/fetch";
import { OutsideRefusal } from "../../common/outsideRefusal";
import { RequestTrace } from "../../signal/requestTrace";
import { runTraced, SignalTrace } from "../../signal/trace";
import { ForwardedError, type SerializedError } from "../shared/forwardedError";

interface FlightOptions {
  onError: (error: unknown) => string | undefined;
}

const thrown: unknown[] = [];
mock.module("react-server-dom-webpack/server.node", () => ({
  renderToReadableStream: async (_element: unknown, _manifest: unknown, options: FlightOptions) => {
    for (const error of thrown) options.onError(error);
    return {
      getReader: () => ({
        read: async () => ({ done: true, value: undefined }),
        cancel: async () => undefined,
        releaseLock: () => undefined,
      }),
    };
  },
}));
const { RscFlightRenderer } = await import("./rscFlightRenderer");

interface RenderErrorMessage {
  type: "render-error";
  error: SerializedError;
  digest: string;
  routeId: string | null;
  traceId: string | null;
}

const renderErrorsOf = async (...errors: unknown[]) => {
  thrown.splice(0, thrown.length, ...errors);
  const messages: { type: string }[] = [];
  const logger = new Logger("RscFlightRendererTest");
  const logged: string[] = [];
  logger.error = (message) => void logged.push(`error ${message}`);
  logger.warn = (message) => void logged.push(`warn ${message}`);
  const renderer = new RscFlightRenderer(logger, (message) => void messages.push(message as { type: string }));
  const request = RequestTrace.fresh();
  const trace = SignalTrace.create("/:lang/orders/:orderId", "page", "page", request);
  await runTraced(trace, () =>
    renderer.renderFlightElement(
      null,
      {},
      { requestId: "render-1", trace: { pathname: "/en/orders/7", routeId: "/:lang/orders/:orderId", cache: "miss" } },
    ),
  );
  const sent = messages.filter((message) => message.type === "render-error") as RenderErrorMessage[];
  return { request, sent, logged };
};

describe("RscFlightRenderer render errors", () => {
  test("sends the host each failed render's error, digest, route pattern and request id, once", async () => {
    const failure = new TypeError("price was undefined", { cause: new Error("row 42 had no price") });
    const { request, sent } = await renderErrorsOf(failure, failure);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      type: "render-error",
      error: expect.any(Object),
      digest: "price was undefined",
      routeId: "/:lang/orders/:orderId",
      traceId: request.traceId,
    });
    const rebuilt = new ForwardedError(structuredClone(sent[0]?.error) as SerializedError);
    expect(rebuilt).toMatchObject({ name: "TypeError", message: "price was undefined", stack: failure.stack });
    expect(rebuilt.cause).toBeInstanceOf(ForwardedError);
    expect(rebuilt.cause).toMatchObject({ name: "Error", message: "row 42 had no price" });
  });

  test("sends nothing for a render the request aborted", async () => {
    const aborted = Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    expect((await renderErrorsOf(aborted)).sent).toEqual([]);
  });

  test("warns of a field the server refused under 500, which its Load.* shows, and sends the host nothing", async () => {
    const missing = new AkanError("documentNotFound", "base.error.documentNotFound", { statusCode: 404 });
    StreamedRead.mark(missing);
    const { sent, logged } = await renderErrorsOf(missing);
    expect(sent).toEqual([]);
    expect(logged).toEqual([expect.stringContaining("warn [rsc] read refused path=/en/orders/7: ")]);
  });

  test.each([
    ["ran out of time", "base.error.gatewayTimeout", 408],
    ["got a proxy's page for an answer", "base.error.unexpectedResponse", 404],
  ])("still sends a field whose read %s, which the app never refused", async (_what, error, status) => {
    const unanswered = restoreRemoteError({ error, data: { status } }, status) as Error;
    StreamedRead.mark(unanswered);
    const { sent, logged } = await renderErrorsOf(unanswered);
    expect(sent.map(({ error }) => error.message)).toEqual([unanswered.message]);
    expect(logged.map((line) => line.split(" ")[0])).toEqual(["error"]);
  });

  test("still sends a field's failure, and a refusal the page itself threw", async () => {
    const broken = new Error("row 42 had no price");
    StreamedRead.mark(broken);
    const thrownByPage = new AkanError("documentNotFound", "base.error.documentNotFound", { statusCode: 404 });
    const { sent, logged } = await renderErrorsOf(broken, thrownByPage);
    expect(sent.map(({ error }) => error.message)).toEqual([broken.message, thrownByPage.message]);
    expect(logged.map((line) => line.split(" ")[0])).toEqual(["error", "error"]);
  });
});

describe("ForwardedError", () => {
  test("names the call an outside service refused, as a cause too", () => {
    const refusal = OutsideRefusal.of({ method: "GET", host: "api.example.com", status: 404, body: "at /plans/7" });
    const told = { message: "GET api.example.com answered 404", code: "requestFailed" };
    expect(ForwardedError.serialize(refusal)).toMatchObject(told);
    const wrapped = ForwardedError.serialize(new Error("no plan", { cause: refusal }));
    expect(wrapped.cause).toMatchObject(told);
    expect(JSON.stringify(wrapped)).not.toContain("/plans/7");
  });

  test("keeps a cause chain to five levels and a thrown value that is no Error as text", () => {
    let deep: Error = new Error("level 7");
    for (let level = 6; level >= 0; level -= 1) deep = new Error(`level ${level}`, { cause: deep });
    let rebuilt: unknown = new ForwardedError(ForwardedError.serialize(deep));
    const messages: string[] = [];
    while (rebuilt instanceof ForwardedError) {
      messages.push(rebuilt.message);
      rebuilt = rebuilt.cause;
    }
    expect(messages).toEqual(["level 0", "level 1", "level 2", "level 3", "level 4", "level 5"]);
    expect(ForwardedError.serialize({ toString: () => "lost connection" })).toMatchObject({
      name: "NonError",
      message: "lost connection",
    });
  });
});
