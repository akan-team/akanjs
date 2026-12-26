import { appendFileSync } from "node:fs";
import type { AkanIpcMessage } from "akanjs/service";
import { CallerHops } from "../../signal/callerHops";
import { HostContext } from "../../signal/hostContext";

const socketPath = process.env.AKAN_CHILD_SOCKET ?? "";
if (process.env.HOSTED_FIXTURE_FAIL) process.exit(2);
const heldUntil = Date.now() + Number(process.env.HOSTED_FIXTURE_HOLD_MS ?? 0);
let wakeInMs = Number(process.env.HOSTED_FIXTURE_WAKE_IN_MS ?? 0);
if (process.env.HOSTED_FIXTURE_BOOT_FILE) appendFileSync(process.env.HOSTED_FIXTURE_BOOT_FILE, `${process.pid}\n`);

const byOffice = (headers: Headers) => CallerHops.from(headers, null)?.addressBy("10.0.0.2") ?? null;

const server = Bun.serve<{ path: string; host: unknown; by: string | null }>({
  unix: socketPath,
  async fetch(req, self) {
    const url = new URL(req.url);
    if (req.headers.get("upgrade") === "websocket")
      return self.upgrade(req, {
        data: {
          path: `${url.pathname}${url.search}`,
          host: HostContext.read(req.headers),
          by: url.searchParams.has("by") ? byOffice(req.headers) : null,
        },
      })
        ? undefined
        : new Response("no", { status: 500 });
    if (url.pathname === "/redirect") return new Response(null, { status: 302, headers: { location: "/next?a=1" } });
    if (url.pathname === "/redirect-own" || url.pathname === "/redirect-out") {
      const to = url.pathname === "/redirect-own" ? req.headers.get("x-forwarded-host") : "other.example";
      return new Response(null, { status: 307, headers: { location: `http://${to}/en/?a=1` } });
    }
    if (url.pathname === "/cookie") {
      const headers = new Headers();
      headers.append("set-cookie", "rooted=1; Path=/; HttpOnly");
      headers.append("set-cookie", "nested=1; Path=/api");
      headers.append("set-cookie", "bare=1");
      headers.append("set-cookie", "__Host-jwt:ticket=t; Path=/; Domain=evil.example; Secure; HttpOnly");
      headers.append("set-cookie", "twice=1; Path=/; Path=/x; HttpOnly");
      headers.append("set-cookie", "glued=1; Path=min");
      headers.append("set-cookie", "dotted=1; Path=/x/../../other");
      headers.append("set-cookie", "valueless=1; Path; HttpOnly");
      headers.set("service-worker-allowed", "/");
      headers.append("set-cookie", `long=1; Path=/${"x".repeat(1100)}`);
      return new Response("ok", { headers });
    }
    if (url.pathname === "/page")
      return new Response("<p>page</p>", {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "x-frame-options": "SAMEORIGIN",
          "content-security-policy": "frame-ancestors 'self'; base-uri 'self'; script-src 'self' 'nonce-n1'",
        },
      });
    if (url.pathname === "/slow") {
      const parts = ["a", "b", "c", "d"];
      return new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            const part = parts.shift();
            if (!part) return controller.close();
            await Bun.sleep(120);
            controller.enqueue(new TextEncoder().encode(part));
          },
        }),
      );
    }
    if (url.pathname === "/work") {
      wakeInMs = Number(url.searchParams.get("in"));
      return new Response("booked");
    }
    if (url.pathname === "/late") {
      await Bun.sleep(Number(url.searchParams.get("ms")));
      return new Response("late");
    }
    if (url.pathname === "/exit") {
      setTimeout(() => process.exit(3), 10);
      return new Response("bye");
    }
    return Response.json({
      pid: process.pid,
      method: req.method,
      path: `${url.pathname}${url.search}`,
      body: await req.text(),
      host: req.headers.get("host"),
      forwardedHost: req.headers.get("x-forwarded-host"),
      prefix: req.headers.get("x-forwarded-prefix"),
      added: req.headers.get("x-added"),
      cookie: req.headers.get("cookie"),
      hostHeaders: [...req.headers.keys()].filter((name) => name.startsWith("x-akan-host-")),
      hostContext: HostContext.read(req.headers),
      byOffice: byOffice(req.headers),
      secret: process.env.HOST_ONLY_SECRET ?? null,
      given: process.env.HOSTED_FIXTURE_GIVEN ?? null,
    });
  },
  websocket: {
    open(ws) {
      ws.send(`open:${ws.data.path}${ws.data.host ? `:${JSON.stringify(ws.data.host)}` : ""}${ws.data.by ?? ""}`);
    },
    message(ws, message) {
      ws.send(`echo:${String(message)}`);
    },
  },
});

process.on("message", (message: AkanIpcMessage) => {
  if (message.type === "health.ping")
    process.send?.({
      type: "health.pong",
      nonce: message.nonce,
      sentAt: message.sentAt,
      holds: Date.now() < heldUntil ? 1 : 0,
      ...(message.idle ? { wakeAt: wakeInMs ? Date.now() + wakeInMs : null } : {}),
    } satisfies AkanIpcMessage);
  else if (message.type === "shutdown") {
    void server.stop(true);
    process.exit(0);
  }
});
await Bun.sleep(Number(process.env.HOSTED_FIXTURE_READY_DELAY_MS ?? 0));
process.send?.({
  type: "ready",
  pid: process.pid,
  replicaIdx: 0,
  role: "all",
  upstream: { type: "unix", socketPath },
  ...(process.env.HOSTED_FIXTURE_MCP_TOOLS
    ? { unsignedMcp: { path: "/mcp", tools: Number(process.env.HOSTED_FIXTURE_MCP_TOOLS) } }
    : {}),
} satisfies AkanIpcMessage);
