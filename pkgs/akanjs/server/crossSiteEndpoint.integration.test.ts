import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Any } from "akanjs/base";
import { bearerTokenOf } from "akanjs/common";
import { serve, ServiceModel } from "akanjs/service";
import { CrossSiteGuard } from "../signal/CrossSiteGuard";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { Req } from "../signal/internalArg";
import { middleware } from "../signal/middleware";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

setTestEnv("crossSiteTest");
const { AkanServer } = await import("./akanServer");

class Session extends middleware("session") {
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const { req } = context.getHttpContext<{ account?: { id: string } }>();
      const id =
        bearerTokenOf(req.headers.get("authorization")) ?? /session=(\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
      if (id) req.account = { id };
      return await next();
    };
  }
}
class SignedIn {
  static name = "SignedIn";
  static scope = "account" as const;
  canPass(context: SignalContext) {
    return !!context.get("account");
  }
}

class PayService extends serve("crossSitePay" as const, () => ({})) {}
const payService = ServiceModel.from(PayService);
const seen = async (req: Bun.BunRequest & { account?: { id: string } }) => ({
  form: Object.fromEntries((await req.formData()) as unknown as Iterable<[string, string]>),
  account: req.account?.id ?? null,
  cookies: [req.headers.get("cookie"), ...req.cookies.keys()].filter(Boolean),
});
class PayEndpoint extends endpoint(payService, ({ mutation }) => ({
  paymentReturn: mutation(Any, { guards: [Public], crossSite: true, middlewares: [Session] })
    .with(Req)
    .exec(async (req) => await seen(req as Bun.BunRequest)),
  paymentRefund: mutation(Any, { guards: [SignedIn], crossSite: true, middlewares: [Session] })
    .with(Req)
    .exec(async (req) => await seen(req as Bun.BunRequest)),
  paymentCancel: mutation(Any, { guards: [Public], middlewares: [Session] })
    .with(Req)
    .exec(async (req) => await seen(req as Bun.BunRequest)),
  paymentNote: mutation(Any, { guards: [Public], crossSite: true })
    .body("note", String)
    .exec((note) => note),
})) {}
class PayInternal extends internal(payService, () => ({})) {}
class PaySignal extends serverSignal(PayEndpoint, PayInternal) {}

let dir: string;
let server: InstanceType<typeof AkanServer>;
let origin: string;
const warn = spyOn(CrossSiteGuard.logger, "warn").mockImplementation(() => undefined);

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-cross-site-"));
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  origin = `http://localhost:${probe.port}`;
  process.env.PORT = String(probe.port);
  await probe.stop(true);
  const service = { service: payService, signal: new ServiceSignal(PayInternal, PayEndpoint, PaySignal) };
  const lib = new AkanLib("crossSiteTest", {
    databases: [],
    services: [service],
    scalars: [],
    option: new AkanOption(),
  });
  server = new AkanServer("crossSiteTest", makeSqliteEnv(dir), "all", lib);
  await server.start({ listen: true, web: false });
});
afterAll(async () => {
  warn.mockRestore();
  await server.stop();
  await TestFolders.remove(dir);
});

const post = async (key: string, headers: Record<string, string>, body = "orderId=7&signature=abc") => {
  const answer = await fetch(`${origin}/api/${key}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body,
  });
  return { status: answer.status, setCookie: answer.headers.get("set-cookie"), body: (await answer.json()) as unknown };
};

describe("a mutation declared crossSite", () => {
  test("takes the form of a page that names no origin, or another one, and no other mutation does", async () => {
    for (const from of ["null", "https://pay.example"]) {
      expect(await post("paymentReturn", { origin: from })).toMatchObject({
        status: 200,
        body: { form: { orderId: "7", signature: "abc" } },
      });
      expect(await post("paymentCancel", { origin: from })).toMatchObject({ status: 403 });
    }
  });

  test("sees no session a browser attached, whichever page sent it, and expires none", async () => {
    for (const from of [{ origin: "null" }, { origin: "https://pay.example" }, { origin }, {}] as Record<
      string,
      string
    >[]) {
      expect(await post("paymentReturn", { ...from, cookie: "session=ann" })).toMatchObject({
        status: 200,
        setCookie: null,
        body: { account: null, cookies: [] },
      });
      expect(await post("paymentRefund", { ...from, cookie: "session=ann" })).toMatchObject({ status: 403 });
    }
    expect(await post("paymentCancel", { origin, cookie: "session=ann" })).toMatchObject({
      status: 200,
      body: { account: "ann", cookies: ["session=ann", "session"] },
    });
  });

  test("still knows a caller that names itself, which no other site's page can do", async () => {
    expect(await post("paymentRefund", { authorization: "Bearer ann" })).toMatchObject({
      status: 200,
      body: { account: "ann" },
    });
    const preflight = await fetch(`${origin}/api/paymentRefund`, {
      method: "OPTIONS",
      headers: { origin: "https://pay.example", "access-control-request-headers": "authorization" },
    });
    expect(preflight.status).toBe(403);
  });

  test("still reads declared body arguments from JSON alone, which a page of another site cannot send", async () => {
    expect(await post("paymentNote", { origin: "https://pay.example" }, "note=hi")).toMatchObject({ status: 415 });
  });
});
