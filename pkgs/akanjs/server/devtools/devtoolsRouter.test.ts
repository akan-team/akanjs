import { afterEach, describe, expect, test } from "bun:test";
import type { BaseEnv } from "akanjs/base";
import { getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import type { BuildChangesPayload, BuildFrameworkPayload, BuildGraphPayload } from "../artifact";
import type { DiLifecycle } from "../di/diLifecycle";
import { BuilderRpc } from "../hmr/builderRpc";
import { DevtoolsFixture, fixtureRefName } from "./devtools.fixture";
import { DevtoolsRouter, type DevtoolsRouterContext } from "./devtoolsRouter";
import type { StudioRuntimePayload } from "./studio/studioRuntimeGraph";

const makeEnv = (environment: string): BaseEnv =>
  ({
    repoName: "akan",
    serveDomain: "example.com",
    appName: "devtools",
    environment,
    operationMode: "local",
  }) as BaseEnv;

const emptyDi = () =>
  ({
    live: getDefaultLiveRegistry(),
    registry: getDefaultInjectRegistry(),
    modules: {
      database: new Map(),
      service: new Map(),
      scalar: new Map(),
      adaptor: new Map(),
      middleware: new Map(),
    },
    hierarchy: { adaptorStages: [], serviceStages: [] },
  }) as unknown as DiLifecycle;

const makeContext = (environment: string, di: DiLifecycle = emptyDi()): DevtoolsRouterContext => ({
  di,
  env: makeEnv(environment),
  name: "AkanServer",
  serverMode: "all",
  prefix: "/api",
  websocketPrefix: "/ws",
  openapi: false,
  web: true,
  getStatus: () => "running",
});

afterEach(() => {
  process.env.AKAN_DEVTOOLS = undefined;
  delete process.env.AKAN_LOG_DEBUG_HEADER;
});

describe("DevtoolsRouter gating", () => {
  test("enables the endpoints only under the local environment", () => {
    expect(DevtoolsRouter.isEnabled(makeEnv("local"))).toBe(true);
    expect(DevtoolsRouter.isEnabled(makeEnv("debug"))).toBe(false);
    expect(DevtoolsRouter.isEnabled(makeEnv("main"))).toBe(false);
  });

  test("stays shut for a local environment built for production or run in a non-local operation mode", () => {
    const saved = { nodeEnv: process.env.NODE_ENV, command: process.env.AKAN_COMMAND_TYPE };
    try {
      delete process.env.AKAN_COMMAND_TYPE;
      process.env.NODE_ENV = "production";
      expect(DevtoolsRouter.isEnabled(makeEnv("local"))).toBe(false);
      process.env.AKAN_COMMAND_TYPE = "start";
      expect(DevtoolsRouter.isEnabled(makeEnv("local"))).toBe(true);
      expect(DevtoolsRouter.isEnabled({ ...makeEnv("local"), operationMode: "cloud" })).toBe(false);
      process.env.AKAN_DEVTOOLS = "true";
      expect(DevtoolsRouter.isEnabled({ ...makeEnv("local"), operationMode: "cloud" })).toBe(false);
      process.env.AKAN_LOG_DEBUG_HEADER = "s3cret-value-of-at-least-32-characters";
      expect(DevtoolsRouter.isEnabled({ ...makeEnv("local"), operationMode: "cloud" })).toBe(true);
    } finally {
      if (saved.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved.nodeEnv;
      if (saved.command === undefined) delete process.env.AKAN_COMMAND_TYPE;
      else process.env.AKAN_COMMAND_TYPE = saved.command;
    }
  });

  test("AKAN_DEVTOOLS opens the gate outside local only with the debug-header secret, and shuts it anywhere", () => {
    process.env.AKAN_DEVTOOLS = "true";
    expect(DevtoolsRouter.isEnabled(makeEnv("debug"))).toBe(false);
    process.env.AKAN_LOG_DEBUG_HEADER = "s3cret";
    expect(DevtoolsRouter.isEnabled(makeEnv("debug"))).toBe(false);
    process.env.AKAN_LOG_DEBUG_HEADER = "s3cret-value-of-at-least-32-characters";
    expect(DevtoolsRouter.isEnabled(makeEnv("debug"))).toBe(true);
    process.env.AKAN_DEVTOOLS = "1";
    expect(DevtoolsRouter.isEnabled(makeEnv("debug"))).toBe(true);
    process.env.AKAN_DEVTOOLS = "false";
    expect(DevtoolsRouter.isEnabled(makeEnv("local"))).toBe(false);
    process.env.AKAN_DEVTOOLS = "0";
    expect(DevtoolsRouter.isEnabled(makeEnv("local"))).toBe(false);
  });

  test("registers all seven routes in local and none otherwise", () => {
    const localRoutes = new DevtoolsRouter(makeContext("local")).createRoutes() ?? {};
    expect(Object.keys(localRoutes).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "/_akan/constant",
      "/_akan/deps",
      "/_akan/devtools",
      "/_akan/dictionary",
      "/_akan/signal",
      "/_akan/studio",
      "/_akan/studio/graph",
    ]);
    expect(new DevtoolsRouter(makeContext("debug")).createRoutes()).toEqual({});
  });

  test("the index route advertises the four payload endpoints", async () => {
    const routes = (new DevtoolsRouter(makeContext("local")).createRoutes() ?? {}) as Record<
      string,
      { GET: (req: Request) => Response }
    >;
    const response = routes["/_akan/devtools"].GET(new Request("http://localhost/_akan/devtools"));
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as { version: number; endpoints: { kind: string; path: string }[] };
    expect(body.version).toBe(1);
    expect(body.endpoints.map((endpoint) => endpoint.kind)).toEqual(["constant", "signal", "dictionary", "deps"]);
  });

  test("a serializer failure answers 500 instead of crashing the dev server", async () => {
    const brokenDi = {} as DiLifecycle;
    const routes = (new DevtoolsRouter(makeContext("local", brokenDi)).createRoutes() ?? {}) as Record<
      string,
      { GET: (req: Request) => Response }
    >;
    const response = routes["/_akan/signal"].GET(new Request("http://localhost/_akan/signal"));
    expect(response.status).toBe(500);
    expect((await response.json()) as { kind: string }).toMatchObject({ kind: "signal" });
    const deps = routes["/_akan/deps"].GET(new Request("http://localhost/_akan/deps"));
    expect(deps.status).toBe(500);
    expect(await deps.json()).toEqual({ kind: "deps", error: expect.any(String) });
  });
});

const studioPayload: BuildGraphPayload = {
  workspaceRoot: "/ws",
  graph: {
    version: 1,
    nodes: [
      {
        id: "slice:apps/devtools:memo.inPublic",
        kind: "slice",
        name: "inPublic",
        label: "memo.inPublic",
        owner: "apps/devtools",
        module: "memo",
        detail: ["Public"],
        at: { file: "apps/devtools/lib/memo/memo.signal.ts", line: 4, column: 3 },
      },
      {
        id: "method:apps/devtools:memo.list",
        kind: "method",
        name: "list",
        label: "MemoService.list",
        owner: "apps/devtools",
        module: "memo",
        detail: [],
        at: { file: "apps/devtools/lib/memo/memo.service.ts", line: 9, column: 9 },
      },
    ],
    edges: [
      {
        from: "slice:apps/devtools:memo.inPublic",
        to: "method:apps/devtools:memo.list",
        kind: "calls",
        label: "list",
        count: 1,
        at: null,
      },
    ],
  },
};

type AsyncRoutes = Record<string, { GET: (req: Request) => Promise<Response> }>;
const studioRoutes = (buildGraph?: () => Promise<BuildGraphPayload | null>) =>
  (new DevtoolsRouter({ ...makeContext("local"), buildGraph }).createRoutes() ?? {}) as AsyncRoutes;

describe("Akan Studio", () => {
  test("draws a module's signals with links that open each source in the chosen editor", async () => {
    const response = await studioRoutes(async () => studioPayload)["/_akan/studio"].GET(
      new Request("http://localhost/_akan/studio?view=signals&module=memo&editor=cursor"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const html = await response.text();
    expect(html).toContain('data-node="slice:apps/devtools:memo.inPublic"');
    expect(html).toContain('data-from="slice:apps/devtools:memo.inPublic"');
    expect(html).toContain('href="cursor://file/ws/apps/devtools/lib/memo/memo.service.ts:9:9"');
    expect(html).toContain("Public");
  });

  test("lets only an editor webview frame it, and answers the panel that does", async () => {
    const response = await studioRoutes(async () => studioPayload)["/_akan/studio"].GET(
      new Request("http://localhost/_akan/studio"),
    );
    expect(response.headers.get("X-Frame-Options")).toBeNull();
    expect(response.headers.get("Content-Security-Policy")).toStartWith(
      "frame-ancestors 'self' vscode-webview: vscode-file:; base-uri 'self'; script-src 'self' 'sha256-",
    );
    const html = await response.text();
    expect(html).toContain("akan-studio:host");
    expect(html).toContain("akan-studio:open");
  });

  test("stays on the ERD when no view, an empty one or an unknown one is asked for while the builder answers", async () => {
    const routes = studioRoutes(async () => studioPayload);
    for (const search of ["", "?view=", "?view=bogus"]) {
      const response = await routes["/_akan/studio"].GET(new Request(`http://localhost/_akan/studio${search}`));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('aria-current="page">ERD</a>');
    }
  });

  test("lands on the live view when no dev builder can draw the graph, and says where to open the others", async () => {
    const routes = studioRoutes();
    for (const search of ["", "?view=", "?view=bogus"]) {
      const landing = await routes["/_akan/studio"].GET(new Request(`http://localhost/_akan/studio${search}`));
      expect(landing.status).toBe(200);
      expect(await landing.text()).toContain('aria-current="page">Runtime (live)</a>');
    }
    const response = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=erd"));
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain("open it under `akan start`. Runtime (live) reads this running server");
    expect(html).toContain('href="/_akan/studio?view=runtime&amp;editor=vscode"');
    expect(html).toContain('aria-current="page">ERD</a>');
    expect(html).toContain("akan-studio:ready");
    const failing = await studioRoutes(async () => {
      throw new Error("[builder] build-graph failed: boom");
    })["/_akan/studio/graph"].GET(new Request("http://localhost/_akan/studio/graph"));
    expect(failing.status).toBe(503);
    expect(await failing.json()).toEqual({ error: "[builder] build-graph failed: boom" });
    const broken = await studioRoutes(async () => {
      throw new Error("[builder] build-graph failed: boom");
    })["/_akan/studio"].GET(new Request("http://localhost/_akan/studio"));
    expect(broken.status).toBe(503);
    const brokenHtml = await broken.text();
    expect(brokenHtml).toContain("[builder] build-graph failed: boom");
    expect(brokenHtml).toContain('aria-current="page">ERD</a>');
  });

  test("lands on the live view when the dev builder never answers, and says so on a view that needs it", async () => {
    const saved = { send: process.send, timeout: process.env.AKAN_BUILDER_RPC_TIMEOUT_MS };
    process.send = (() => true) as unknown as typeof process.send;
    process.env.AKAN_BUILDER_RPC_TIMEOUT_MS = "10";
    const rpc = new BuilderRpc();
    try {
      const routes = new DevtoolsRouter({
        ...makeContext("local"),
        ...DevtoolsRouter.buildsFrom({ builderRpc: rpc }),
      }).createRoutes() as AsyncRoutes;
      const landing = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio"));
      expect(landing.status).toBe(200);
      expect(await landing.text()).toContain('aria-current="page">Runtime (live)</a>');
      const asked = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=erd"));
      expect(asked.status).toBe(503);
      const html = await asked.text();
      expect(html).toContain("[builder] build-graph got no answer in 10ms");
      expect(html).toContain('aria-current="page">ERD</a>');
    } finally {
      rpc.dispose();
      process.send = saved.send;
      if (saved.timeout === undefined) delete process.env.AKAN_BUILDER_RPC_TIMEOUT_MS;
      else process.env.AKAN_BUILDER_RPC_TIMEOUT_MS = saved.timeout;
    }
  });

  test("lands on the live view when the dev host says the builder is stopped, and says so on a view that needs it", async () => {
    const saved = process.send;
    const stopped = "builder is stopped; reload after the builder is ready";
    process.send = ((message: { id?: number }) => {
      const reply = { type: "build-graph-res", id: message.id, ok: false, error: stopped, kind: "unavailable" };
      queueMicrotask(() => process.emit("message", reply, undefined));
      return true;
    }) as unknown as typeof process.send;
    const rpc = new BuilderRpc();
    try {
      const routes = new DevtoolsRouter({
        ...makeContext("local"),
        ...DevtoolsRouter.buildsFrom({ builderRpc: rpc }),
      }).createRoutes() as AsyncRoutes;
      for (const search of ["", "?view=", "?view=bogus"]) {
        const landing = await routes["/_akan/studio"].GET(new Request(`http://localhost/_akan/studio${search}`));
        expect(landing.status).toBe(200);
        expect(await landing.text()).toContain('aria-current="page">Runtime (live)</a>');
      }
      const asked = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=erd"));
      expect(asked.status).toBe(503);
      const html = await asked.text();
      expect(html).toContain(`[builder] build-graph-res failed: ${stopped}`);
      expect(html).toContain('aria-current="page">ERD</a>');
    } finally {
      rpc.dispose();
      process.send = saved;
    }
  });

  test("says the web surface is off, not to run `akan start`, when this server serves the API only", async () => {
    const routes = new DevtoolsRouter({ ...makeContext("local"), web: false }).createRoutes() as AsyncRoutes;
    const response = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=erd"));
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain("only with its web surface on");
    expect(html).not.toContain("akan start");
    expect(html).toContain("Runtime (live) reads this running server and needs no builder.");
  });

  test("draws the Change Map since the revision asked for, with the changed files no node covers", async () => {
    const asked: (string | null)[] = [];
    const [slice, method] = studioPayload.graph.nodes;
    const changesPayload: BuildChangesPayload = {
      workspaceRoot: "/ws",
      changes: {
        ...studioPayload.graph,
        nodes: [{ ...slice, change: "changed" }, method],
        edges: [{ ...studioPayload.graph.edges[0], change: "added" }],
        since: "0123456789ab",
        summary: { added: 0, removed: 0, changed: 1 },
        unmapped: [
          { file: "apps/devtools/lib/memo/memo.dictionary.ts", change: "changed" },
          { file: "apps/devtools/lib/memo/memo.util.ts", change: "removed" },
        ],
      },
    };
    const buildChanges = async (since: string | null) => {
      asked.push(since);
      return since === "nope"
        ? { workspaceRoot: "/ws", changes: { error: "nope is not a commit in this repository." } }
        : changesPayload;
    };
    const routes = new DevtoolsRouter({ ...makeContext("local"), buildChanges }).createRoutes() as AsyncRoutes;
    const response = await routes["/_akan/studio"].GET(
      new Request("http://localhost/_akan/studio?view=changes&since=main"),
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('class="box slice changed"');
    expect(html).toContain('class="box method context"');
    expect(html).toContain('class="link calls added"');
    expect(html).toContain("since 0123456789ab · +0 −0 ~1");
    expect(html).toContain('href="vscode://file/ws/apps/devtools/lib/memo/memo.dictionary.ts:1:1"');
    expect(html).toContain("memo.util.ts");
    expect(html).not.toContain("memo.util.ts:1:1");
    expect(html).toContain('href="/_akan/studio/graph?view=changes&amp;editor=vscode&amp;since=main"');
    expect(html).toContain('name="since" value="main"');
    expect(html).toContain("~ memo.inPublic");
    expect(html).toContain('href="/_akan/studio?view=erd&amp;editor=vscode&amp;since=main"');
    const graph = await routes["/_akan/studio/graph"].GET(
      new Request("http://localhost/_akan/studio/graph?view=changes"),
    );
    expect(await graph.json()).toEqual(changesPayload);
    const unknown = await routes["/_akan/studio"].GET(
      new Request("http://localhost/_akan/studio?view=changes&since=nope"),
    );
    expect(unknown.status).toBe(200);
    expect(await unknown.text()).toContain("nope is not a commit in this repository.");
    const scoped = await routes["/_akan/studio"].GET(
      new Request("http://localhost/_akan/studio?view=changes&module=ghost"),
    );
    expect(await scoped.text()).toContain('<option value="ghost" selected="">ghost</option>');
    expect(asked).toEqual(["main", null, "nope", null]);
  });

  test("maps the framework's facets and process messages, and says when the workspace has no framework source", async () => {
    const at = (file: string, line = 1) => ({ file, line, column: 1 });
    const frameworkPayload: BuildFrameworkPayload = {
      workspaceRoot: "/ws",
      framework: {
        version: 1,
        packages: [{ name: "akanjs", root: "pkgs/akanjs" }],
        facets: [
          { id: "akanjs/base", name: "base", packageName: "akanjs", layer: 0, files: 4, classes: [] },
          {
            id: "akanjs/server",
            name: "server",
            packageName: "akanjs",
            layer: 1,
            files: 9,
            classes: [{ name: "AkanServer", members: 12, at: at("pkgs/akanjs/server/akanServer.ts", 40) }],
          },
        ],
        imports: [{ from: "akanjs/server", to: "akanjs/base", value: 3, type: 0, dynamic: 0, at: at("x") }],
        channels: [
          {
            name: "AkanIpcMessage",
            label: "gateway ⇄ child",
            at: at("pkgs/akanjs/service/ipcTypes.ts", 3),
            messages: [
              {
                type: "ready",
                at: at("pkgs/akanjs/service/ipcTypes.ts", 4),
                senders: [{ owner: "AkanServer", count: 2, at: at("pkgs/akanjs/server/akanServer.ts", 90) }],
                handlers: [],
              },
            ],
          },
        ],
        missing: [],
        cycles: [["akanjs/base", "akanjs/server"]],
      },
    };
    let framework: BuildFrameworkPayload = frameworkPayload;
    const routes = new DevtoolsRouter({
      ...makeContext("local"),
      buildGraph: async () => studioPayload,
      buildFramework: async () => framework,
    }).createRoutes() as AsyncRoutes;
    const html = await (
      await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=framework"))
    ).text();
    expect(html).toContain('data-node="akanjs/server"');
    expect(html).toContain('data-from="akanjs/server"');
    expect(html).toContain('class="link value"');
    expect(html).toContain('href="vscode://file/ws/pkgs/akanjs/server/akanServer.ts:40:1"');
    expect(html).toContain('href="vscode://file/ws/pkgs/akanjs/service/ipcTypes.ts:3:1"');
    expect(html).toContain("gateway ⇄ child");
    expect(html).toContain("2 facets · 1 imports · 1 channels");
    expect(html).toContain("Facets that load values from each other: akanjs/base ⇄ akanjs/server");
    expect(html).not.toContain("memo.inPublic");
    expect(html).toContain('href="/_akan/studio/graph?view=framework&amp;editor=vscode"');
    const json = await routes["/_akan/studio/graph"].GET(
      new Request("http://localhost/_akan/studio/graph?view=framework"),
    );
    expect(await json.json()).toEqual(frameworkPayload);
    framework = { workspaceRoot: "/ws", framework: null };
    const none = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=framework"));
    expect(none.status).toBe(200);
    expect(await none.text()).toContain("this workspace has neither");
  });

  test("draws the running server's DI graph and jobs live, with no dev builder", async () => {
    const fixture = await DevtoolsFixture.boot("federation");
    try {
      const routes = new DevtoolsRouter({
        ...makeContext("local", fixture.lifecycle),
        serverMode: "federation",
      }).createRoutes() as AsyncRoutes;
      const response = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=runtime"));
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('aria-current="page">Runtime (live)</a>');
      expect(html).toContain(`live from pid ${process.pid} · federation replica 0`);
      expect(html).toContain(`data-node="service:${fixtureRefName}"`);
      expect(html).toContain(`data-node="internal:${fixtureRefName}Internal"`);
      expect(html).toContain("process processItem");
      expect(html).toContain('href="/_akan/studio/graph?view=runtime&amp;editor=vscode"');
      expect(html).not.toContain("vscode://file");
      const graph = await routes["/_akan/studio/graph"].GET(
        new Request("http://localhost/_akan/studio/graph?view=runtime"),
      );
      const json = (await graph.json()) as StudioRuntimePayload;
      expect(json.app.serverMode).toBe("federation");
      expect("nodes" in json.deps && json.deps.nodes.some((node) => node.id === `service:${fixtureRefName}`)).toBe(
        true,
      );
      expect("signals" in json.signal && Object.keys(json.signal.signals)).toContain(fixtureRefName);
    } finally {
      await fixture.destroy();
    }
  });

  test("says why the runtime view is empty when a serializer fails, and still answers", async () => {
    const routes = new DevtoolsRouter(makeContext("local", {} as DiLifecycle)).createRoutes() as AsyncRoutes;
    const response = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=runtime"));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("The running server&#x27;s DI graph could not be read");
    const graph = await routes["/_akan/studio/graph"].GET(
      new Request("http://localhost/_akan/studio/graph?view=runtime"),
    );
    const json = (await graph.json()) as StudioRuntimePayload;
    expect(json.deps).toHaveProperty("error");
    expect(json.signal).toHaveProperty("error");
  });

  test("draws the DI graph without jobs when only the signal serializer fails, and lists the modules left out", async () => {
    const di = {
      ...emptyDi(),
      modules: {
        ...emptyDi().modules,
        service: {
          entries: () => {
            throw new Error("signal boom");
          },
        },
      },
      disabledModules: new Map([["memo", 'depends on disabled module "file"']]),
      webProxies: [],
    } as unknown as DiLifecycle;
    const routes = new DevtoolsRouter(makeContext("local", di)).createRoutes() as AsyncRoutes;
    const response = await routes["/_akan/studio"].GET(new Request("http://localhost/_akan/studio?view=runtime"));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).not.toContain("DI graph could not be read");
    expect(html).toContain("Jobs are not drawn: the signal serializer failed (signal boom).");
    expect(html).toContain("Modules this server left out");
    expect(html).toContain("memo: depends on disabled module &quot;file&quot;");
    const graph = await routes["/_akan/studio/graph"].GET(
      new Request("http://localhost/_akan/studio/graph?view=runtime"),
    );
    const json = (await graph.json()) as StudioRuntimePayload;
    expect(json.signal).toEqual({ error: "signal boom" });
    expect("disabledModules" in json.deps && json.deps.disabledModules).toEqual([
      { refName: "memo", reason: 'depends on disabled module "file"' },
    ]);
  });

  test("serves the graph it draws as JSON", async () => {
    const response = await studioRoutes(async () => studioPayload)["/_akan/studio/graph"].GET(
      new Request("http://localhost/_akan/studio/graph"),
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(studioPayload);
  });
});
