import { appendFileSync } from "node:fs";
import path from "node:path";
import { Any, ByteStream, Int } from "akanjs/base";
import { bearerTokenOf } from "akanjs/common";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Exception } from "../signal/exception";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { type InternalArg, Req } from "../signal/internalArg";
import { middleware } from "../signal/middleware";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the servers of `enclosedCall.integration.test.ts`, which reads what they note from this folder.
const dir = process.env.AKAN_TEST_ENCLOSED_CALL_DIR ?? "";
process.chdir(dir);
const note = (line: string) => appendFileSync(path.join(dir, "noted"), `${line}\n`);
//? A server says it opens writes ten minutes after it started.
process.uptime = () => 3_600;

class Session extends middleware("session") {
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const { req } = context.getHttpContext<{ account?: { id: string } }>();
      const cookie = /session=(\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
      const id = bearerTokenOf(req.headers.get("authorization")) ?? cookie;
      if (id) req.account = { id };
      return await next();
    };
  }
}
class SignedIn implements Guard {
  static name = "SignedIn";
  static scope: GuardScope = "account";
  canPass(context: SignalContext) {
    return !!context.get("account");
  }
}
class Caller implements InternalArg<object> {
  getArg(context: SignalContext) {
    const { req } = context.getHttpContext<{ account?: { id: string } }>();
    const { pathname, search } = new URL(req.url);
    return {
      method: req.method,
      address: `${pathname}${search}`,
      account: (req as { account?: { id: string } }).account?.id ?? null,
      ip: context.getClientIp(),
      cookies: [req.headers.get("cookie"), ...req.cookies.keys()].filter(Boolean),
      headers: Object.fromEntries(
        ["accept", "content-type", "x-akan-session-tokens", "origin", "user-agent"].map((name) => [
          name,
          req.headers.get(name),
        ]),
      ),
    };
  }
}

class EnclosedService extends serve("enclosed" as const, () => ({})) {}
const enclosedService = ServiceModel.from(EnclosedService);
const middlewares = [Session];
let runs = 0;
const parts = (count: number, signal?: AbortSignal) => {
  let sent = 0;
  signal?.addEventListener("abort", () => note("the reader left"));
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        if (sent === count) return signal ? await new Promise(() => undefined) : controller.close();
        sent += 1;
        controller.enqueue(new TextEncoder().encode(`part ${sent};`));
      },
      cancel: () => note("the reader left"),
    },
    { highWaterMark: 0 },
  );
};
class EnclosedEndpoint extends endpoint(enclosedService, ({ query, mutation }) => ({
  awake: query(String, { guards: [Public] }).exec(() => "awake"),
  caller: query(Any, { guards: [Public], middlewares })
    .param("roomId", String)
    .search("page", Int)
    .with(Caller)
    .exec((roomId, page, caller) => ({ roomId, page, caller })),
  mine: query(Any, { guards: [SignedIn], middlewares })
    .with(Caller)
    .exec((caller) => caller),
  say: mutation(Any, { guards: [SignedIn], middlewares })
    .param("roomId", String)
    .body("text", String)
    .with(Caller)
    .exec((roomId, text, caller) => {
      runs += 1;
      note(`said ${text}`);
      return { roomId, text, run: runs, caller };
    }),
  twice: query(String, { guards: [Public], rateLimit: { calls: 2, windowMs: 600_000 } }).exec(() => "in"),
  fails: query(String, { guards: [Public] }).exec(() => {
    throw new Exception.NotFound("Nothing here");
  }),
  long: query(Any, { guards: [Public] }).exec(() => Array.from({ length: 400 }, (_, idx) => `row ${idx}`)),
  bytes: query(ByteStream, { guards: [Public] }).exec(() =>
    ByteStream.of(parts(3), { contentType: "text/plain", fileName: "parts.txt" }),
  ),
  endless: query(ByteStream, { guards: [Public] })
    .with(Req)
    .exec((req) => parts(1, req.signal)),
  moved: query(Any, { guards: [Public] }).exec(() => Response.redirect("/api/awake", 302)),
  movedWrite: mutation(Any, { guards: [Public] }).exec(
    () => new Response(null, { status: 307, headers: { location: "https://elsewhere.example/" } }),
  ),
  sayThenShow: mutation(Any, { guards: [SignedIn], middlewares }).exec(() => Response.redirect("/api/mine", 303)),
  sayMoved: mutation(Any, { guards: [SignedIn], middlewares })
    .body("text", String)
    .exec(() => new Response(null, { status: 307, headers: { location: "/api/say/7" } })),
  room: query(String, { guards: [Public], path: "rooms/:roomId", mcp: false })
    .param("roomId", String)
    .exec((roomId) => `read ${roomId}`),
  joinRoom: mutation(String, { guards: [Public], path: "rooms/:id" })
    .param("id", String)
    .exec((id) => `joined ${id}`),
  hook: mutation(String, { guards: [Public], path: "hooks/:name" })
    .param("name", String)
    .exec((name) => `took ${name}`),
  hookState: query(String, { guards: [Public], path: "hooks/github", mcp: false }).exec(() => "up"),
  picture: query(Any, { guards: [Public] }).exec(
    () => new Response("picture", { headers: { etag: '"1"', "cache-control": "private, max-age=60" } }),
  ),
})) {}
class EnclosedInternal extends internal(enclosedService, () => ({})) {}
class EnclosedSignal extends serverSignal(EnclosedEndpoint, EnclosedInternal) {}

const option = new AkanOption();
option.setCrossSite({ allowedOrigins: ["https://admin.example.com"], enclosedCalls: true });
export const server = new AkanServer(
  "enclosedCallTest",
  makeSqliteEnv(path.join(dir, String(process.env.AKAN_REPLICA_IDX ?? 0))),
  "all",
  new AkanLib("enclosedCallTest", {
    databases: [],
    services: [
      { service: enclosedService, signal: new ServiceSignal(EnclosedInternal, EnclosedEndpoint, EnclosedSignal) },
    ],
    scalars: [],
    option,
  }),
  { openapi: true },
);
