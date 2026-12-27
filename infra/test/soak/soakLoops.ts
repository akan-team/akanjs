import { SoakClient } from "./SoakClient";

export interface SoakLoop {
  name: string;
  /** At once. */
  width: number;
  /** One visitor, `n` a number no other has. */
  visit: (n: number) => Promise<unknown>;
}

/** What a visitor names himself, and no other visitor does. */
const ownHeaders = (n: number) => ({
  "accept-language": `x-${n},en;q=0.5`,
  cookie: `soak=${n}; theme=${n}`,
  origin: `https://soak-${n}.example.com`,
  referer: `https://soak-${n}.example.com/`,
  "user-agent": `Soak/${n}`,
  "x-forwarded-for": `203.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`,
  "x-forwarded-host": `soak-${n}.example.com`,
  traceparent: `00-${n.toString(16).padStart(32, "a")}-${n.toString(16).padStart(16, "b")}-01`,
});

const flight = { accept: "text/x-component" };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const maskedFrame = (text: string) =>
  Buffer.concat([Buffer.from([0x81, 0x80 | text.length, 0, 0, 0, 0]), Buffer.from(text)]);

/** What the visitors of `apps/minimal`, built and served behind its gateway, do. */
export const pageLoops = async (origin: string): Promise<SoakLoop[]> => {
  const client = new SoakClient(origin);
  const made = await client.post("/api/memo/createMemo", { data: { name: "Soak" } });
  const { id: memoId } = JSON.parse(made) as { id: string };
  const staying = new WebSocket(new URL("/api/ws", origin.replace(/^http/, "ws")));
  await new Promise((resolve) => (staying.onopen = resolve));
  return [
    { name: "nothing", width: 8, visit: async () => await client.read("/_akan/bench/ping") },
    { name: "page, one path", width: 4, visit: async () => await client.page("/en/explore") },
    { name: "page, a query of its own", width: 4, visit: async (n) => await client.page(`/en/explore?utm=${n}`) },
    { name: "page of a record", width: 4, visit: async () => await client.page(`/en/memo/${memoId}`) },
    {
      name: "page of no record",
      width: 4,
      visit: async (n) => await client.page(`/en/memo/${n.toString(16).padStart(24, "0")}`, [404, 200, 500]),
    },
    { name: "no page", width: 4, visit: async (n) => await client.page(`/en/none/${n}`, [404]) },
    {
      name: "redirect by a page",
      width: 4,
      visit: async (n) => await client.page(`/en?n=${n}`, [302, 303, 307, 308]),
    },
    {
      name: "redirect to a locale",
      width: 4,
      visit: async (n) => await client.page(`/explore?n=${n}`, [302, 303, 307, 308]),
    },
    {
      name: "navigation",
      width: 4,
      visit: async (n) =>
        await client.read(`/__rsc?url=${encodeURIComponent(`/en/explore?n=${n}`)}`, { headers: flight }),
    },
    {
      name: "page cut at its first bytes",
      width: 4,
      visit: async (n) => await client.cut(`/en/lab/essentials?n=${n}`, { after: "first-bytes" }),
    },
    {
      name: "page cut before it answers",
      width: 4,
      visit: async (n) => await client.cut(`/en/lab/essentials?n=${n}`, { after: n % 8 }),
    },
    {
      name: "navigation cut before it answers",
      width: 4,
      visit: async (n) =>
        await client.cut(`/__rsc?url=${encodeURIComponent(`/en/lab/essentials?n=${n}`)}`, {
          after: n % 8,
          headers: flight,
        }),
    },
    {
      name: "page, headers of its own",
      width: 4,
      visit: async (n) => await client.page("/en/explore", [200], ownHeaders(n)),
    },
    {
      name: "page, a host of its own",
      width: 4,
      visit: async (n) =>
        await client.cut(`/en/explore?n=${n}`, { after: "first-bytes", host: `soak-${n}.example.com` }),
    },
    {
      name: "script that is not there",
      width: 8,
      visit: async (n) => await client.read(`/_akan/client/chunk-${n}.js`, { expect: [400, 404] }),
    },
    { name: "call", width: 8, visit: async (n) => await client.read(`/api/benchEcho/${n}`) },
    {
      name: "call refused",
      width: 8,
      visit: async (n) => await client.read(`/api/memo/memo/${n}`, { expect: [400, 404, 500] }),
    },
    {
      name: "call, headers of its own",
      width: 8,
      visit: async (n) => await client.read("/api/benchEcho/1", { headers: ownHeaders(n), expect: [200, 403] }),
    },
    { name: "call of nothing", width: 8, visit: async (n) => await client.read(`/api/none${n}`, { expect: [404] }) },
    {
      name: "list of its own",
      width: 8,
      visit: async (n) => await client.read(`/api/memo/memoListInPublic?skip=${n}&limit=${1 + (n % 400)}`),
    },
    {
      name: "write",
      width: 4,
      visit: async (n) => await client.post(`/api/memo/updateMemo/${memoId}`, { data: { name: `Soak ${n}` } }),
    },
    {
      name: "upload",
      width: 4,
      visit: async (n) => {
        const form = new FormData();
        form.append("files", new File([png], `soak-${n}.png`, { type: "image/png" }));
        form.append("memoId", memoId);
        return await client.read("/api/memo/attachMemoImage", { method: "POST", body: form });
      },
    },
    {
      name: "upload that stops",
      width: 4,
      visit: async (n) =>
        await client.cut("/api/memo/attachMemoImage", {
          method: "POST",
          after: 5 + (n % 20),
          headers: { "content-type": "multipart/form-data; boundary=soak", "content-length": "1000000" },
          body: `--soak\r\nContent-Disposition: form-data; name="files"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n${"x".repeat(100_000)}`,
        }),
    },
    { name: "socket", width: 8, visit: async () => await client.socket("/api/ws", [], 0) },
    {
      name: "socket in a room of its own",
      width: 8,
      visit: async (n) =>
        await client.socket("/api/ws", [{ key: "benchFanout", data: [`room-${n}`], subscribe: true }], 1),
    },
    {
      name: "socket that goes from room to room",
      width: 1,
      visit: async (n) => {
        const room = { key: "benchFanout", data: [`stay-${n}`] };
        await client.talk(staying, [{ ...room, subscribe: true }], 1);
        await client.talk(staying, [{ ...room, subscribe: false }], 1);
      },
    },
    {
      name: "socket that talks nonsense",
      width: 8,
      visit: async (n) =>
        await client.cut("/api/ws", {
          after: 20,
          headers: {
            connection: "Upgrade",
            upgrade: "websocket",
            "sec-websocket-version": "13",
            "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
          body: maskedFrame(`{"key":"none-${n}","data":[${n}]}`),
        }),
    },
    {
      name: "socket on a live list",
      width: 8,
      visit: async () => await client.socket("/api/ws", [{ key: "memoLiveInPublic", data: [], subscribe: true }], 1),
    },
    {
      name: "message to a room of its own",
      width: 8,
      visit: async (n) =>
        await client.socket("/api/ws", [{ key: "benchPublish", data: [`room-${n}`, n, Date.now()] }], 1),
    },
    {
      name: "image of a size of its own",
      width: 2,
      visit: async (n) =>
        await client.read(`/_akan/image?url=${encodeURIComponent("/stays/lake.webp")}&w=${n}&q=75`, {
          expect: [200, 400],
        }),
    },
    {
      name: "file with a query of its own",
      width: 8,
      visit: async (n) => await client.read(`/favicon.ico?n=${n}`),
    },
  ];
};
