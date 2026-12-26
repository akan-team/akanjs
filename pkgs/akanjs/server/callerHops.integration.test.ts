import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";
import { ROUTE_SEED_INDEX_JSON } from "./artifact";
import { outletClientManifest, outletSsrModuleMap } from "./browser/rscOutletManifest.fixture";
import { defaultAkanImageConfig } from "./imageConfig";

const probeId = "callerhops/probe";
const probeName = "CallerHopsProbe";
const probeModule = path.join(import.meta.dir, "callerHopsProbe.fixture.tsx");
const clientManifest = {
  ...outletClientManifest,
  [`${probeId}#${probeName}`]: { id: probeId, chunks: [], name: probeName },
};
const ssrManifest = {
  moduleLoading: null,
  moduleMap: {
    ...outletSsrModuleMap,
    [probeId]: { [probeName]: { id: probeModule, chunks: [probeModule, probeModule], name: probeName } },
  },
};

const writeArtifact = async (dir: string) => {
  const artifactDir = path.join(dir, ".akan", "artifact");
  await mkdir(artifactDir, { recursive: true });
  const files = {
    "base-artifact.json": {
      rscClientUrl: "/_akan/rsc-client.js",
      vendorMap: {},
      pagesBundlePath: path.join(import.meta.dir, "callerHopsPages.fixture.tsx"),
      pagesBundleBuildId: 1,
      rscRuntimeClientManifest: clientManifest,
      rscRuntimeSsrManifest: ssrManifest,
      cssAssets: {},
      domains: [],
      subRoutes: {},
      basePaths: [],
      branches: [],
      imageConfig: defaultAkanImageConfig,
    },
    "routes-manifest.json": { routeIds: ["/:lang/who/:label"], clientManifest, ssrManifest },
    [ROUTE_SEED_INDEX_JSON]: { entries: [{ routeId: "/:lang/who/:label" }] },
  };
  for (const [name, content] of Object.entries(files))
    await Bun.write(path.join(artifactDir, name), JSON.stringify(content));
};

/** A POST whose body arrives in two parts, the second well after the first. */
const sendSlowly = async (port: number, headers: Record<string, string>, framing: "chunked" | "declared") => {
  const body = JSON.stringify({ note: "x".repeat(200) });
  const parts = [body.slice(0, 50), body.slice(50)];
  const framed = (part: string) => (framing === "chunked" ? `${part.length.toString(16)}\r\n${part}\r\n` : part);
  const head = {
    host: `127.0.0.1:${port}`,
    connection: "close",
    "content-type": "application/json",
    ...(framing === "chunked" ? { "transfer-encoding": "chunked" } : { "content-length": String(body.length) }),
    ...headers,
  };
  const lines = Object.entries(head).map(([name, value]) => `${name}: ${value}`);
  const socket = connect(port, "127.0.0.1");
  const answered = new Promise<string>((resolve, reject) => {
    let answer = "";
    socket.on("data", (part) => (answer += String(part)));
    socket.on("end", () => resolve(answer));
    socket.on("error", reject);
  });
  socket.write(`POST /api/sendCallerAddresses HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n${framed(parts[0] ?? "")}`);
  await Bun.sleep(300);
  socket.write(`${framed(parts[1] ?? "")}${framing === "chunked" ? "0\r\n\r\n" : ""}`);
  return await answered;
};

//? The one way to be a peer other than loopback here; a machine with no network has none.
const ownAddress = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find(({ family, internal }) => family === "IPv4" && !internal)?.address;

const modes = [
  { name: "one process", options: { solo: true } },
  { name: "a gateway with two replicas", options: { replica: 2 } },
];

describe.each(modes)("a caller's address by another proxy list, with $name", ({ options }) => {
  let dir = "";
  let port = 0;
  let app: AkanApp;
  let running: Promise<void>;
  let saved: Record<string, string | undefined> = {};
  const cwd = process.cwd();

  interface Addresses {
    general: string | null;
    narrow: string | null;
    wide: string | null;
    none: string | null;
  }
  const addressesIn = (text: string): Addresses => {
    const found = /\{\\*"general.*?\}/.exec(text)?.[0];
    if (!found) throw new Error(`no addresses in ${text.slice(0, 2_000)}`);
    return JSON.parse(found.replaceAll("\\", "")) as Addresses;
  };
  //* What a page's own calls are asked by here: the lists alone, and not the server's own answer.
  const listsOf = ({ narrow, wide, none }: Addresses) => ({ narrow, wide, none });
  const query = async (headers: Record<string, string>) =>
    addressesIn(await (await fetch(`http://127.0.0.1:${port}/api/callerAddresses`, { headers })).text());
  const office = async (headers: Record<string, string>) =>
    (await fetch(`http://127.0.0.1:${port}/api/officeOnly`, { headers })).status;
  const say = async (headers: Record<string, string>) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers } as unknown as string[]);
    const said = new Promise<string>((resolve, reject) => {
      socket.addEventListener("message", ({ data }) => String(data).includes("general") && resolve(String(data)));
      socket.addEventListener("error", () => reject(new Error("the socket failed")));
    });
    socket.addEventListener("open", () => socket.send(JSON.stringify({ key: "sayCallerAddresses", data: [] })));
    try {
      return addressesIn(await said);
    } finally {
      socket.close();
    }
  };
  const visit = async (label: string, headers: Record<string, string>, host = "127.0.0.1") => {
    const answer = await fetch(`http://${host}:${port}/en/who/${label}`, { headers });
    const html = await answer.text();
    const by = (who: "page" | "client") => {
      const told = new RegExp(`${who}:([\\w-]+);`).exec(html)?.[1];
      if (!told) throw new Error(`${answer.status}, and nothing of the ${who}: ${html.slice(0, 2_000)}`);
      return listsOf(addressesIn(Buffer.from(told, "base64url").toString()));
    };
    return { page: by("page"), client: by("client") };
  };
  const rpc = async (method: string, params: object, headers: Record<string, string>) => {
    const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return await answer.text();
  };
  const askedBy = async (who: string) => {
    const told = await Bun.file(path.join(dir, `asked-${who}`)).text();
    return listsOf(addressesIn(Buffer.from(told, "base64url").toString()));
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-ch-"));
    await writeArtifact(dir);
    port = TestPort.next();
    saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_TEST_CALLER_HOPS_DIR: dir,
      AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "worker/rscWorker.tsx"),
      AKAN_PUBLIC_APP_NAME: "callerHopsTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_CSR: "0",
      NODE_ENV: "production",
      PORT: String(port),
    });
    app = new AkanApp(path.join(import.meta.dir, "callerHops.fixture.ts"), {
      runtimeDir: path.join(dir, "run"),
      port,
      ...options,
    });
    running = app.start();
    await until(
      async () => (await fetch(`http://127.0.0.1:${port}/api/callerAddresses`).catch(() => null))?.ok,
      30_000,
    );
  }, 40_000);
  afterAll(async () => {
    await app.stop();
    await running;
    //? In one process the server is this one's: `AkanApp` ends it with the process, and Windows keeps its open files.
    if ("solo" in options) await (await import("./callerHops.fixture")).server.stop();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    process.chdir(cwd);
    await TestFolders.remove(dir);
  }, 20_000);

  //* The nearest hop is a proxy the server trusts by default and the guard's own list does not name.
  const viaAnotherProxy = { "x-forwarded-for": "203.0.113.9, 10.0.0.3" };
  const viaOffice = { "x-forwarded-for": "203.0.113.9, 10.0.0.2" };
  const judged = { general: "203.0.113.9", narrow: "10.0.0.3", wide: "203.0.113.9", none: "10.0.0.3" };
  const passed = { general: "203.0.113.9", narrow: "203.0.113.9", wide: "203.0.113.9", none: "10.0.0.2" };

  test("is judged again for a query, a guard and a socket's message", async () => {
    expect(await query(viaAnotherProxy)).toEqual(judged);
    expect(await query(viaOffice)).toEqual(passed);
    expect(await office(viaAnotherProxy)).toBe(403);
    expect(await office(viaOffice)).toBe(200);
    expect(await say(viaAnotherProxy)).toEqual(judged);
    expect(await say(viaOffice)).toEqual(passed);
  }, 20_000);

  test("is judged again for a request whose body is still arriving", async () => {
    expect(addressesIn(await sendSlowly(port, viaAnotherProxy, "chunked"))).toEqual(judged);
    expect(addressesIn(await sendSlowly(port, viaAnotherProxy, "declared"))).toEqual(judged);
    expect(addressesIn(await sendSlowly(port, viaOffice, "chunked"))).toEqual(passed);
  }, 20_000);

  test("is the visitor's, judged alike, where a page asks its own server", async () => {
    expect(await visit("another", viaAnotherProxy)).toEqual({ page: listsOf(judged), client: listsOf(judged) });
    expect(await visit("office", viaOffice)).toEqual({ page: listsOf(passed), client: listsOf(passed) });
  }, 30_000);

  test.if(!!ownAddress)(
    "is the peer's for a visitor no list names",
    async () => {
      const claims = { "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" };
      const peer = { narrow: ownAddress, none: ownAddress };
      expect(await visit("stranger", claims, ownAddress)).toMatchObject({ page: peer, client: peer });
    },
    20_000,
  );

  test("is the MCP client's, judged alike, where a page asks its own server for a prompt or a list of them", async () => {
    const params = { name: "askWho", arguments: { label: "prompted" } };
    expect(await rpc("prompts/get", params, viaAnotherProxy)).toContain("messages");
    expect(await askedBy("prompted")).toEqual(listsOf(judged));
    for (const [headers, asked] of [
      [viaOffice, passed],
      [viaAnotherProxy, judged],
    ] as const) {
      expect(await rpc("prompts/list", {}, headers)).toContain("askWho");
      await until(async () => Bun.deepEquals(await askedBy("guard"), listsOf(asked)));
      expect(await askedBy("guard")).toEqual(listsOf(asked));
    }
  }, 20_000);

  test("takes no hops a caller made up", async () => {
    const made = { ...viaAnotherProxy, "x-akan-caller-hops": `${"A".repeat(43)};10.0.0.2;203.0.113.9;203.0.113.9` };
    expect(await query(made)).toEqual(judged);
    expect(await say(made)).toEqual(judged);
    expect(await visit("made", made)).toEqual({ page: listsOf(judged), client: listsOf(judged) });
  }, 20_000);
});
