import { getEnv } from "akanjs/base";

//? As the bundle that holds an app's pages has it: with it a deployed page calls its own server on localhost.
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";

const text = new TextEncoder();
const held = () =>
  new Response(new ReadableStream({ start: (controller) => controller.enqueue(text.encode("begun\n")) }), {
    headers: { "content-type": "text/event-stream" },
  });

const part = new Uint8Array(64 * 1024);
//? More than the buffers of a caller's machine and this one take in, so that it stands still when nobody reads.
const download = (parts = 1024) => {
  const pull = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (parts-- > 0) controller.enqueue(part);
    else controller.close();
  };
  return new Response(new ReadableStream({ pull }), { headers: { "content-type": "application/octet-stream" } });
};

const answers: Record<string, (req: Request, url: URL) => Response | Promise<Response>> = {
  "/hold": held,
  "/download": () => download(),
  "/late": async (_req, url) => {
    await Bun.sleep(Number(url.searchParams.get("ms")));
    return new Response("late");
  },
  "/page": async (_req, url) => {
    await Bun.sleep(Number(url.searchParams.get("ms")));
    await import("../signal/trace");
    const { HttpClient } = await import("../fetch/client/httpClient");
    const headers = HttpClient.callerHeaders(true, getEnv().serverHttpUri);
    const own = await fetch(`http://localhost:${url.searchParams.get("port")}/data`, { headers }).catch(
      (error: Error & { code?: string }) => new Response(`${error.code} ${error.message}`, { status: 502 }),
    );
    return new Response(`page with ${own.status} ${await own.text()}`);
  },
  "/block": (_req, url) => {
    const until = performance.now() + Number(url.searchParams.get("ms"));
    while (performance.now() < until);
    return new Response("blocked");
  },
  "/cut": () => {
    setTimeout(() => process.kill(process.pid, "SIGKILL"), 300);
    return held();
  },
  "/echo": async (req) => new Response(await req.text()),
};

/** What a gateway starts as its replica: the real wrappers of a request, over answers a test asks for. */
export const server = {
  start: async () => {
    const { RequestTrace } = await import("../signal/requestTrace");
    const http = Bun.serve({
      unix: process.env.AKAN_CHILD_SOCKET,
      idleTimeout: 0,
      fetch: (req) => {
        const url = new URL(req.url);
        const answer = answers[url.pathname] ?? (() => new Response(url.pathname.slice(1)));
        return RequestTrace.serve(RequestTrace.accept(req.headers, null), req, null, () => answer(req, url));
      },
    } as Bun.Serve.Options<undefined>);
    process.on("message", (message: { type?: string; nonce?: string; sentAt?: number }) => {
      if (message.type === "health.ping") process.send?.({ ...message, type: "health.pong", pid: process.pid });
      if (message.type !== "shutdown") return;
      http.stop(true);
      process.exit(0);
    });
    process.on("disconnect", () => process.exit(0));
    if (process.env.HANG_IDX === process.env.AKAN_REPLICA_IDX) return;
    process.send?.({
      type: "ready",
      pid: process.pid,
      replicaIdx: Number(process.env.AKAN_REPLICA_IDX),
      role: process.env.SERVER_MODE,
      upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },
      rscWorker: null,
    });
  },
};
