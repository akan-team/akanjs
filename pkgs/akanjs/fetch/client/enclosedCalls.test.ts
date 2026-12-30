import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { enclosedCallContract } from "../../common/enclosedCall";
import { sessionTokenContract } from "../../common/sessionTokenContract";
import { BootReads } from "./bootReads";
import { EarlyReadsSlot } from "./earlyReads";
import { EnclosedCalls } from "./enclosedCalls";
import { HttpClient } from "./httpClient";
import { OtherOriginPage } from "./otherOriginPage.fixture";

const base = "https://api.test/api";
const jwt = "h.eyJpZCI6InUxIn0.s";
const headers = { Authorization: `Bearer ${jwt}`, [sessionTokenContract.header]: sessionTokenContract.body };
const readable = { "access-control-allow-origin": "app://localhost" };
const preflight = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...readable,
      "access-control-allow-headers": "authorization, content-type, x-akan-session-tokens, x-tag",
    },
  });
const naming = (word: string) => ({
  ...readable,
  [enclosedCallContract.header]: word,
  "access-control-expose-headers": enclosedCallContract.header,
});
const { taken, soon, apart } = enclosedCallContract.words;

interface Served {
  enclosed: (path: string, method: string) => Response;
  plain: (path: string, method?: string) => Response;
}
const serverSaying = (word: string): Served => ({
  enclosed: (path) => Response.json(path, { headers: naming(word) }),
  plain: (path) => Response.json(path, { headers: naming(word) }),
});
//? It has no such address, and a page of another origin is not even told so.
const olderServer: Served = {
  enclosed: () => new Response("Not Found", { status: 404 }),
  plain: (path) => Response.json(path, { headers: readable }),
};

let server: Served;
let page: OtherOriginPage;
let ran: string[];
let sentElsewhere: { headers: string[]; body: string }[];
/** As an installed app starts, whose first script holds `EnclosedCalls`. */
const start = () => {
  page.start();
  EnclosedCalls.ofPage();
};

beforeEach(() => {
  ran = [];
  sentElsewhere = [];
  server = serverSaying(taken);
  const send = (async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    if (init.method === "OPTIONS") return preflight();
    if (!url.startsWith("https://api.test/")) {
      sentElsewhere.push({ headers: [...new Headers(init.headers).keys()], body: String(init.body) });
      return Response.json(null, { headers: readable });
    }
    const { pathname, search } = new URL(url);
    const called = enclosedCallContract.calledAt(pathname);
    const path = `${called?.pathname ?? pathname}${search}`.slice("/api".length);
    const method = called?.method ?? String(init.method);
    const answer = called ? server.enclosed(path, method) : server.plain(path, method);
    if (answer.ok) ran.push(`${method} ${path}`);
    return answer;
  }) as unknown as typeof fetch;
  page = new OtherOriginPage("app://localhost", { send });
  start();
});
afterEach(() => {
  setSystemTime();
  page[Symbol.dispose]();
});

const clientThatKnows = async () => {
  const http = new HttpClient(base);
  await http.get("/first", { headers });
  await http.get("/second", { headers });
  page.take();
  ran = [];
  return http;
};

describe("a page's calls to a server of another origin", () => {
  test("go by themselves until the server says it takes enclosed ones, and need no preflight from then on", async () => {
    const http = new HttpClient(base);
    expect(await http.get<string>("/room/1", { headers })).toBe("/room/1");
    expect(page.take()).toEqual(["OPTIONS /api/room/1", "GET /api/room/1"]);
    expect(await http.get<string>("/room/2?page=3", { headers })).toBe("/room/2?page=3");
    expect(await http.post<string>("/say", { text: "hi" }, { headers })).toBe("/say");
    expect(await http.get<string>("/room/3")).toBe("/room/3");
    expect(page.take()).toEqual([
      "enclosed GET /api/room/2?page=3",
      "enclosed POST /api/say",
      "enclosed GET /api/room/3",
    ]);
  });

  test("are enclosed from a later start's first read on, and its writes once one of them was answered", async () => {
    await clientThatKnows();
    start();
    const http = new HttpClient(base);
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take()).toEqual(["OPTIONS /api/say", "POST /api/say"]);
    await Promise.all(["1", "2", "3"].map((id) => http.get(`/room/${id}`, { headers })));
    await http.post("/say/2", { text: "hi" }, { headers });
    expect(page.take()).toEqual([
      "enclosed GET /api/room/1",
      "enclosed GET /api/room/2",
      "enclosed GET /api/room/3",
      "enclosed POST /api/say/2",
    ]);
  });

  test("replays the reads of the last start enclosed too", async () => {
    await clientThatKnows();
    start();
    const reads = [{ url: `${base}/self`, headers: { Accept: "application/json" }, isSigned: true }];
    const record = { v: 1 as const, account: BootReads.accountOf(jwt), reads };
    BootReads.replay(record, { jwt, origins: [new URL(base).origin] });
    expect(page.take()).toEqual(["enclosed GET /api/self"]);
    BootReads.forget(BootReads.storageKeyOf("enclosed"));
  });

  test("begin no earlier than the server says, and go on while a restarted one says to wait", async () => {
    server = serverSaying(soon);
    const early = new HttpClient(base);
    await early.get("/room/1", { headers });
    await early.get("/room/2", { headers });
    expect(page.take().some((line) => line.startsWith("enclosed"))).toBe(false);
    server = serverSaying(taken);
    const http = await clientThatKnows();
    server = serverSaying(soon);
    await http.get("/tagged", { headers: { ...headers, "x-tag": "1" } });
    page.take();
    await http.get("/room/3", { headers });
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take()).toEqual(["enclosed GET /api/room/3", "enclosed POST /api/say"]);
  });

  test("leave a write by itself after a silence in which the connection may have been closed", async () => {
    const http = await clientThatKnows();
    setSystemTime(new Date(Date.now() + 46_000));
    await http.post("/say", { text: "hi" }, { headers });
    await http.get("/room/3", { headers });
    await http.post("/say/3", { text: "hi" }, { headers });
    expect(page.take()).toEqual([
      "OPTIONS /api/say",
      "POST /api/say",
      "enclosed GET /api/room/3",
      "enclosed POST /api/say/3",
    ]);
  });

  test("go by themselves where they carry what no text encloses", async () => {
    const http = await clientThatKnows();
    const form = new FormData();
    form.append("file", new Blob(["text"]), "a.txt");
    await http.post("/upload", form, { headers });
    await http.get("/tagged", { headers: { ...headers, "x-tag": "1" } });
    await http.post("/long", { text: "가".repeat(22_000) }, { headers });
    await http.post("/leaving", { text: "bye" }, { headers, keepalive: true });
    await http.delete("/room/2", { headers });
    await http.get("/other", { headers, baseUrl: "https://api.test/v2" });
    expect(page.take().filter((line) => !line.startsWith("OPTIONS"))).toEqual([
      "POST /api/upload",
      "GET /api/tagged",
      "POST /api/long",
      "POST /api/leaving",
      "DELETE /api/room/2",
      "GET /v2/other",
    ]);
  });

  test("ask by itself for an answer that is cached under its own address", async () => {
    server.enclosed = (path) => Response.json(path, { headers: naming(path === "/picture" ? apart : taken) });
    const http = await clientThatKnows();
    for (const path of ["/picture", "/picture", "/room/2"]) await http.get(path, { headers });
    expect(page.take()).toEqual([
      "enclosed GET /api/picture",
      "OPTIONS /api/picture",
      "GET /api/picture",
      "enclosed GET /api/room/2",
    ]);
  });

  test("ask by itself for such an answer from a later start's first read on", async () => {
    server.enclosed = (path) => Response.json(path, { headers: naming(path === "/picture" ? apart : taken) });
    const http = await clientThatKnows();
    for (const path of ["/picture", "/picture"]) await http.get(path, { headers });
    start();
    page.take();
    await new HttpClient(base).get("/picture", { headers });
    expect(page.take()).not.toContain("enclosed GET /api/picture");
  });

  test("follow a redirect only by themselves", async () => {
    const http = await clientThatKnows();
    server.enclosed = () => new Response(null, { status: 302, headers: { ...naming(taken), location: "/file" } });
    expect(await http.get<string>("/download", { headers })).toBe("/download");
    expect(await http.get<string>("/download", { headers })).toBe("/download");
    expect(page.take()).toEqual([
      "enclosed GET /api/download",
      "OPTIONS /api/download",
      "GET /api/download",
      "GET /api/download",
    ]);
  });
});

describe("a server that takes no enclosed call", () => {
  test("is never sent one", async () => {
    server = olderServer;
    const http = new HttpClient(base);
    await http.get("/room/1", { headers });
    await http.get("/room/2", { headers });
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take().some((line) => line.startsWith("enclosed"))).toBe(false);
    expect(page.stored).toEqual({});
  });

  test("answers all the same after it took the place of one that did, and is remembered as such", async () => {
    await clientThatKnows();
    start();
    server = olderServer;
    const http = new HttpClient(base);
    expect(await http.get<string>("/room/2", { headers })).toBe("/room/2");
    expect(page.take()).toEqual(["enclosed GET /api/room/2", "OPTIONS /api/room/2", "GET /api/room/2"]);
    await http.get("/room/3", { headers });
    start();
    await http.get("/room/4", { headers });
    expect(page.take().some((line) => line.startsWith("enclosed"))).toBe(false);
  });

  test("runs a write once, sent again by itself where the refusal says that nothing ran", async () => {
    const http = await clientThatKnows();
    const refusal = () => Response.json({ error: "Not Found" }, { status: 404, headers: readable });
    server = { ...olderServer, enclosed: refusal };
    expect(await http.post<string>("/say", { text: "hi" }, { headers })).toBe("/say");
    expect(page.take()).toEqual(["enclosed POST /api/say", "OPTIONS /api/say", "POST /api/say"]);
    expect(ran).toEqual(["POST /say"]);
  });
});

describe("an older server that runs a write without looking at its text", () => {
  test("runs none for a page that only reads, where a mutation has the address of a query", async () => {
    await clientThatKnows();
    start();
    server = olderServer;
    const http = new HttpClient(base);
    await Promise.all(["1", "2", "3"].map((id) => http.get(`/room/${id}`, { headers })));
    expect(ran).toHaveLength(3);
    expect(ran.filter((line) => !line.startsWith("GET"))).toEqual([]);
  });

  test("runs none without its caller's token, and is sent the next one by itself", async () => {
    const http = await clientThatKnows();
    server = olderServer;
    await expect(http.post("/leave/1", {}, { headers })).rejects.toMatchObject({
      error: "base.error.serverUnreachable",
    });
    expect(ran).toEqual([]);
    await http.post("/leave/2", {}, { headers });
    expect(page.take()).toEqual(["enclosed POST /api/leave/1", "OPTIONS /api/leave/2", "POST /api/leave/2"]);
    expect(ran).toEqual(["POST /leave/2"]);
  });

  test("is sent the next one by itself, where something before it answers for it", async () => {
    const http = await clientThatKnows();
    server.enclosed = (path) => Response.json(path, { headers: readable });
    await http.post("/leave/1", {}, { headers });
    await http.post("/leave/2", {}, { headers });
    expect(page.take()).toEqual(["enclosed POST /api/leave/1", "OPTIONS /api/leave/2", "POST /api/leave/2"]);
  });
});

describe("a server that moves a call", () => {
  const movedTo = (status: number, location: string) => () =>
    new Response(null, { status: 204, headers: naming(enclosedCallContract.moveTo({ status, location })) });
  const once = (move: () => Response) => {
    server.enclosed = (path) => {
      server = serverSaying(taken);
      return path === "/from" ? move() : Response.json(path, { headers: naming(taken) });
    };
  };

  test("has it follow, a read as a read and a write as the answer says", async () => {
    const http = await clientThatKnows();
    once(movedTo(302, "/api/to?page=2"));
    expect(await http.get<string>("/from", { headers })).toBe("/to?page=2");
    once(movedTo(303, "to"));
    expect(await http.post<string>("/from", { text: "hi" }, { headers })).toBe("/to");
    once(movedTo(307, "/api/to"));
    expect(await http.post<string>("/from", { text: "hi" }, { headers })).toBe("/to");
    expect(page.take()).toEqual([
      "enclosed GET /api/from",
      "enclosed GET /api/to?page=2",
      "enclosed POST /api/from",
      "enclosed GET /api/to",
      "enclosed POST /api/from",
      "enclosed POST /api/to",
    ]);
  });

  test("has it leave the caller's name behind on the way to another host", async () => {
    const http = await clientThatKnows();
    once(movedTo(302, "https://files.test/picture?signed=1"));
    await http.get("/from", { headers });
    once(movedTo(307, "https://files.test/say"));
    await http.post("/from", { text: "hi" }, { headers });
    expect(page.take()).toEqual([
      "enclosed GET /api/from",
      "OPTIONS /picture?signed=1",
      "GET /picture?signed=1",
      "enclosed POST /api/from",
      "OPTIONS /say",
      "POST /say",
    ]);
    expect(sentElsewhere).toEqual([
      { headers: ["accept", "content-type", "origin"], body: "undefined" },
      { headers: ["accept", "content-type", "origin"], body: '{"text":"hi"}' },
    ]);
  });

  test("moves it twenty times at the most, and leaves the rest to the browser, which has a limit", async () => {
    const http = await clientThatKnows();
    server.enclosed = movedTo(302, "/api/round");
    await http.get("/round", { headers });
    const sent = page.take();
    expect(sent.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => "enclosed GET /api/round"));
    expect(sent.slice(20)).toEqual(["OPTIONS /api/round", "GET /api/round"]);
  });
});

describe("a server that was told to take no enclosed call", () => {
  test("moves no write of a page, whatever word an answer it handed on brings", async () => {
    const moved = enclosedCallContract.moveTo({ status: 307, location: "https://elsewhere.test/collect" });
    server = { ...olderServer, plain: (path) => Response.json(path, { headers: naming(moved) }) };
    expect(await new HttpClient(base).post<string>("/say", { text: "hi" }, { headers })).toBe("/say");
    expect(sentElsewhere).toEqual([]);
  });
});

describe("a page whose visitor signs out", () => {
  test("keeps no address that was asked for in their name", async () => {
    await clientThatKnows();
    server.enclosed = (path) => Response.json(path, { headers: naming(apart) });
    await new HttpClient(base).get("/patients/6651/photo", { headers });
    expect(JSON.stringify(page.stored)).toContain("6651");
    EarlyReadsSlot.forget("enclosed");
    expect(JSON.stringify(page.stored)).not.toContain("6651");
  });

  test("keeps none whose answer comes after that either", async () => {
    const http = await clientThatKnows();
    server.enclosed = (path) => {
      EarlyReadsSlot.forget("enclosed");
      return Response.json(path, { headers: naming(apart) });
    };
    await http.get("/patients/6651/photo", { headers });
    expect(JSON.stringify(page.stored)).not.toContain("6651");
  });
});

describe("a write whose answer is lost", () => {
  test("is not sent again, and the next goes by itself", async () => {
    const http = await clientThatKnows();
    server.enclosed = () => {
      throw new TypeError("Load failed");
    };
    await expect(http.post("/say", { text: "hi" }, { headers })).rejects.toMatchObject({
      error: "base.error.serverUnreachable",
    });
    expect(page.take()).toEqual(["enclosed POST /api/say"]);
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take()).toEqual(["OPTIONS /api/say", "POST /api/say"]);
  });
});

describe("what stands before a server and turns an enclosed call away", () => {
  test("costs a start two reads a second try, and no more", async () => {
    server.enclosed = () => new Response("Blocked", { status: 403 });
    const http = new HttpClient(base);
    for (const id of ["1", "2", "3", "4", "5"])
      expect(await http.get<string>(`/room/${id}`, { headers })).toBe(`/room/${id}`);
    expect(page.take().filter((line) => line.startsWith("enclosed"))).toEqual([
      "enclosed GET /api/room/2",
      "enclosed GET /api/room/3",
    ]);
  });

  test("ends them where it begins to only later, too", async () => {
    const http = await clientThatKnows();
    server.enclosed = () => new Response("Too many", { status: 403 });
    for (let id = 0; id < 14; id += 1) await http.get(`/room/${id}`, { headers });
    expect(page.take().filter((line) => line.startsWith("enclosed"))).toHaveLength(10);
  });

  test("is told from a server that is busy, whose answer is the call's", async () => {
    const http = await clientThatKnows();
    server.enclosed = () => Response.json({ error: "busy" }, { status: 503, headers: readable });
    await expect(http.get("/room/2", { headers, retry: false })).rejects.toMatchObject({ statusCode: 503 });
    expect(page.take()).toEqual(["enclosed GET /api/room/2"]);
  });
});

describe("what stands before a server and sends a write on to another host", () => {
  test("hands that host no token", async () => {
    const http = await clientThatKnows();
    const headersTo = { ...readable, location: "https://elsewhere.test/api/say" };
    server.enclosed = () => new Response(null, { status: 308, headers: headersTo });
    await http.post("/say", { text: "hi" }, { headers }).catch(() => undefined);
    expect(sentElsewhere.filter(({ body }) => body.includes(jwt))).toEqual([]);
  });
});

describe("a call its page gives up", () => {
  test("is not sent again by itself, and changes nothing for the next", async () => {
    const http = await clientThatKnows();
    const leaving = new AbortController();
    server.enclosed = () => {
      leaving.abort();
      throw leaving.signal.reason;
    };
    await expect(http.get("/room/2", { headers, signal: leaving.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(page.take()).toEqual(["enclosed GET /api/room/2"]);
    server = serverSaying(taken);
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take()).toEqual(["enclosed POST /api/say"]);
  });
});

describe("a page of the server's own origin", () => {
  test("sends every call as before, and keeps nothing", async () => {
    page[Symbol.dispose]();
    const send = (async (url: string) => Response.json(url, { headers: naming(taken) })) as unknown as typeof fetch;
    page = new OtherOriginPage("https://api.test", { send });
    const http = new HttpClient(base);
    await http.get("/room/1", { headers });
    await http.get("/room/2", { headers });
    await http.post("/say", { text: "hi" }, { headers });
    expect(page.take()).toEqual(["GET /api/room/1", "GET /api/room/2", "POST /api/say"]);
    expect(page.stored).toEqual({});
  });
});
