import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Any } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import { serve, ServiceModel } from "akanjs/service";
import { FetchTarget } from "../fetch/client/fetchTarget";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { CallerApp } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import { ServiceSignal } from "../signal/signalRegistry";
import { setCanonicalLineMode } from "../signal/trace";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

setTestEnv("installedAppTest");
const { AkanServer } = await import("./akanServer");

class PlanService extends serve("installedAppPlan" as const, () => ({})) {}
const planService = ServiceModel.from(PlanService);
class PlanEndpoint extends endpoint(planService, ({ query, mutation, message }) => ({
  callerBuild: query(Any, { guards: [Public], nullable: true })
    .with(CallerApp, { nullable: true })
    .exec((app) => app),
  savePlan: mutation(Any, { guards: [Public] })
    .body("name", String)
    .with(CallerApp)
    .exec((name, app) => ({ name, app })),
  sayBuild: message(Any, { guards: [Public] })
    .msg("text", String)
    .with(CallerApp, { nullable: true })
    .exec((text, app) => ({ text, app })),
})) {}
class PlanInternal extends internal(planService, () => ({})) {}
class PlanSignal extends serverSignal(PlanEndpoint, PlanInternal) {}

const shell = globalThis as { __AKAN_NATIVE__?: unknown };
const requestLines: LogRecord[] = [];
let removeSink: () => void;
let dir: string;
let server: InstanceType<typeof AkanServer>;
let api: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-installed-app-"));
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  api = `http://localhost:${probe.port}/api`;
  process.env.PORT = String(probe.port);
  await probe.stop(true);
  const service = { service: planService, signal: new ServiceSignal(PlanInternal, PlanEndpoint, PlanSignal) };
  const option = new AkanOption();
  const lib = new AkanLib("installedAppTest", { databases: [], services: [service], scalars: [], option });
  server = new AkanServer("installedAppTest", makeSqliteEnv(dir), "all", lib);
  await server.start({ listen: true, web: false });
  setCanonicalLineMode("all");
  removeSink = Logger.addSink(({ record }) => {
    if (record.name === "Signal") requestLines.push(record);
  });
});
afterEach(() => {
  delete shell.__AKAN_NATIVE__;
  requestLines.length = 0;
});
afterAll(async () => {
  removeSink();
  setCanonicalLineMode("off");
  await server.stop();
  await TestFolders.remove(dir);
});

const runIn = (platform: string, env: Record<string, string> = {}) => {
  shell.__AKAN_NATIVE__ = { platform, app: { id: "com.acme.shop", name: "Acme", version: "1.4.2", build: 57 }, env };
};
const linesOf = () => requestLines.map(({ endpoint: name, attrs }) => [name, attrs?.appBuild ?? null]);

describe("a call of an installed app", () => {
  test("names its platform, version and build to the endpoint and the request line, and a browser's names none", async () => {
    const browser = new FetchTarget(api);
    expect(await browser.http.get("/callerBuild")).toBeNull();
    runIn("ios");
    const phone = new FetchTarget(api);
    const build = { platform: "ios", version: "1.4.2", build: 57 };
    expect(await phone.http.get("/callerBuild")).toEqual(build);
    expect(await phone.http.post("/savePlan", { name: "pro" })).toEqual({ name: "pro", app: build });
    expect(linesOf()).toEqual([
      ["query:callerBuild", null],
      ["query:callerBuild", "ios-1.4.2+57"],
      ["mutation:savePlan", "ios-1.4.2+57"],
    ]);
  });

  test("names the build a downloaded update was packed as, not the binary's", async () => {
    runIn("android", { PUBLIC_AKAN_APP_BUILD: "1.5.0+60" });
    expect(await new FetchTarget(api).http.get("/callerBuild")).toEqual({
      platform: "android",
      version: "1.5.0",
      build: 60,
    });
  });

  test("tells another server it calls nothing", async () => {
    const accepts: (string | null)[] = [];
    const partner = Bun.serve({
      port: 0,
      fetch: (req) => {
        accepts.push(req.headers.get("accept"));
        return Response.json(null);
      },
    });
    try {
      runIn("ios");
      await new FetchTarget(api).http.get("/callerBuild", { baseUrl: `http://localhost:${partner.port}/api` });
      expect(accepts).toEqual(["application/json"]);
    } finally {
      await partner.stop(true);
    }
  });

  test("names it for the messages of its socket too", async () => {
    runIn("macos");
    const { ws } = new FetchTarget(api);
    try {
      const answer = new Promise((resolve) => ws.on("sayBuild", resolve));
      ws.connect();
      ws.emit("sayBuild", ["hi"]);
      expect(await answer).toEqual({ text: "hi", app: { platform: "macos", version: "1.4.2", build: 57 } });
      expect(linesOf()).toEqual([["message:sayBuild", "macos-1.4.2+57"]]);
    } finally {
      ws.destroy();
    }
  });
});
