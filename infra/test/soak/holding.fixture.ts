const forGood = new Map<string, { at: number }>();
const forTenMinutes = new Map<string, { at: number }>();

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req) => {
    const { pathname, searchParams } = new URL(req.url);
    const visitor = searchParams.get("visitor") ?? "";
    if (pathname === "/keeps") forGood.set(visitor, { at: Date.now() });
    if (pathname === "/lets-go") {
      forTenMinutes.set(visitor, { at: Date.now() });
      setTimeout(() => forTenMinutes.delete(visitor), 10 * 60_000);
    }
    return new Response("ok");
  },
});
console.info(server.url.origin);
