import { beforeEach, describe, expect, test } from "bun:test";
import { ConstantRegistry, via } from "akanjs/constant";
import type { DatabaseSignal, SerializedSignal } from "akanjs/signal";
import { AppScope } from "../appScope";
import { RenderScope } from "../renderScope";
import { FetchClient } from "./fetchClient";
import type { RestoredError } from "./remoteError";

const root = { args: [], guards: ["Public"] };
const libWidget = (): SerializedSignal => ({
  prefix: "widget",
  slice: { "": root },
  getGuards: ["Public"],
  cruGuards: ["Admin"],
  createGuards: ["Admin", "Owner"],
  mcp: { update: false },
  endpoint: { countWidgets: { type: "query", args: [], returns: { refName: "Int" }, guards: ["Public"] } },
});
const appWidget = (facts: Partial<SerializedSignal> = {}): SerializedSignal => ({
  prefix: "widget",
  slice: { "": root },
  getGuards: ["Public"],
  endpoint: {},
  ...facts,
});
const moduleOf = (serializedSignal: SerializedSignal) =>
  ({ endpoint: { baseName: "widget" }, serializedSignal }) as unknown as DatabaseSignal;
const callable = (client: { instance: FetchClient }, key: string) => key in client.instance.handler;

beforeEach(() => {
  FetchClient.resetSharedRegistry();
});

describe("FetchClient merging a later module's slice", () => {
  test("takes the later slice's guards and verb maps whole, never field by field", () => {
    const client = FetchClient.from(moduleOf(libWidget()), moduleOf(appWidget({ cruGuards: ["Admin"] })));
    const merged = client.instance.serializedSignal.widget;
    expect(merged?.cruGuards).toEqual(["Admin"]);
    expect(merged?.createGuards).toBeUndefined();
    expect(merged?.mcp).toBeUndefined();
    expect(merged?.endpoint.countWidgets).toBeDefined();
    expect(FetchClient.getBaseEndpoint("widget", merged ?? appWidget()).createWidget?.guards).toEqual(["Admin"]);
  });

  test("registers no generated verb a `['None']` list denies", () => {
    const client = FetchClient.from(moduleOf(libWidget()), moduleOf(appWidget({ cruGuards: ["None"] })));
    expect(callable(client, "createWidget")).toBe(false);
    expect(callable(client, "updateWidget")).toBe(false);
    expect(callable(client, "removeWidget")).toBe(false);
    expect(callable(client, "editWidget")).toBe(false);
    expect(callable(client, "widget")).toBe(true);
    expect(callable(client, "countWidgets")).toBe(true);
  });

  test("takes back a verb the lib's signal registered when the later one, applied after, denies it", () => {
    const client = FetchClient.from(moduleOf(libWidget()));
    expect(callable(client, "createWidget")).toBe(true);
    client.instance.applySignal({ widget: appWidget({ cruGuards: ["None"], createGuards: ["Admin"] }) });
    expect(callable(client, "createWidget")).toBe(true);
    expect(callable(client, "updateWidget")).toBe(false);
    expect(callable(client, "mergeWidget")).toBe(false);
    client.instance.applySignal({ widget: appWidget({ cruGuards: ["None"] }) });
    expect(callable(client, "createWidget")).toBe(false);
  });

  test("keeps the slice facts when the later signal carries no slice", () => {
    const client = FetchClient.from(moduleOf(libWidget()), moduleOf({ endpoint: {} }));
    const merged = client.instance.serializedSignal.widget;
    expect(merged?.createGuards).toEqual(["Admin", "Owner"]);
    expect(merged?.mcp).toEqual({ update: false });
  });

  test("still mounts a verb whose list names a guard beside None, as the server does", () => {
    const endpoint = FetchClient.getBaseEndpoint("widget", appWidget({ cruGuards: ["Admin", "None"] }));
    expect(endpoint.createWidget?.guards).toEqual(["Admin", "None"]);
  });
});

describe("FetchClient applying a lib's signal after the app's, which already merged that lib", () => {
  const libOf = (): SerializedSignal => ({ ...libWidget(), origin: ["lib"] });
  const appOf = (facts: Partial<SerializedSignal> = {}): SerializedSignal => ({
    ...appWidget({ cruGuards: ["None"], ...facts }),
    origin: ["app"],
  });
  const appBundle = (facts: Partial<SerializedSignal> = {}) =>
    FetchClient.from(moduleOf(libOf()), moduleOf(appOf(facts))).ownSerializedSignal;
  const libBundle = () => FetchClient.from(moduleOf(libOf())).ownSerializedSignal;
  const expectAppFacts = (client: FetchClient) => {
    const widget = client.serializedSignal.widget;
    expect(widget?.origin).toEqual(["lib", "app"]);
    expect(widget?.cruGuards).toEqual(["None"]);
    expect(widget?.createGuards).toBeUndefined();
    expect(widget?.mcp).toBeUndefined();
    expect(widget?.endpoint.countWidgets).toBeDefined();
    expect("createWidget" in client.handler).toBe(false);
    expect("mergeWidget" in client.handler).toBe(false);
    expect("countWidgets" in client.handler).toBe(true);
  };
  const tabOf = (...bundles: { [key: string]: SerializedSignal }[]) => {
    const { window } = globalThis as { window?: unknown };
    Object.assign(globalThis, { window: {} });
    try {
      for (const bundle of bundles) FetchClient.build({}, bundle, { origin: "https://tab.example" });
      return FetchClient.build({}, {}, { origin: "https://tab.example" }).fetch.instance as FetchClient;
    } finally {
      Object.assign(globalThis, { window });
      FetchClient.resetSharedClient();
    }
  };

  test("the tab-wide client ends on the app's slice whichever useClient evaluates first", () => {
    const [app, lib] = [appBundle(), libBundle()];
    FetchClient.resetSharedRegistry();
    expectAppFacts(tabOf(app, lib));
    FetchClient.resetSharedRegistry();
    expectAppFacts(tabOf(lib, app));
  });

  test("the app's server client ends on its own slice after syncing the process registry, in either order", () => {
    const [app, lib] = [appBundle(), libBundle()];
    FetchClient.resetSharedRegistry();
    const appFirst = new FetchClient("", {}, app);
    new FetchClient("", {}, lib);
    void appFirst.handler.aKeyNoClientHas;
    expectAppFacts(appFirst);
    expect(FetchClient.sharedSerializedSignal.widget?.cruGuards).toEqual(["None"]);

    FetchClient.resetSharedRegistry();
    new FetchClient("", {}, lib);
    const appLast = new FetchClient("", {}, app);
    new FetchClient("", {}, lib);
    void appLast.handler.aKeyNoClientHas;
    expectAppFacts(appLast);
    expect(FetchClient.sharedSerializedSignal.widget?.cruGuards).toEqual(["None"]);
  });

  test("takes the app's own signal applied again, so a re-evaluated module replaces its facts", () => {
    const client = new FetchClient("", {}, appBundle());
    client.applySignal(appBundle({ cruGuards: ["Admin"] }));
    expect(client.serializedSignal.widget?.cruGuards).toEqual(["Admin"]);
    expect("createWidget" in client.handler).toBe(true);
  });
});

describe("FetchClient syncing the process registry", () => {
  const gadgets = (): { [key: string]: SerializedSignal } => ({
    gadget: {
      prefix: "gadget",
      endpoint: { countGadgets: { type: "query", args: [], returns: { refName: "Int" }, guards: ["Public"] } },
    },
  });

  test("a client built after another still reaches what the earlier one shared", () => {
    const first = new FetchClient("", {}, gadgets());
    const last = new FetchClient("", {}, { widget: libWidget() });
    expect("countGadgets" in last.handler).toBe(true);
    expect(typeof last.handler.countGadgets).toBe("function");
    expect("countWidgets" in first.handler).toBe(true);
  });
});

describe("FetchClient registering an endpoint named like another model's generated one", () => {
  const content = (): SerializedSignal => ({
    prefix: "content",
    endpoint: { removeVersion: { type: "mutation", args: [], returns: { refName: "Boolean" }, guards: ["User"] } },
  });
  const versionOf = (facts: Partial<SerializedSignal> = {}): SerializedSignal => ({
    prefix: "version",
    slice: { "": { args: [], guards: ["None"] } },
    crud: { get: false, create: false, update: false, remove: false },
    endpoint: {},
    ...facts,
  });

  test("keeps it when that model's slice mounts no such verb, whichever module applies first", () => {
    const contentFirst = new FetchClient("", {}, { content: content(), version: versionOf() });
    expect(typeof contentFirst.handler.removeVersion).toBe("function");
    FetchClient.resetSharedRegistry();
    const versionFirst = new FetchClient("", {}, { version: versionOf(), content: content() });
    expect(typeof versionFirst.handler.removeVersion).toBe("function");
  });

  test("keeps it when that model's signal is applied again, as a later module or a registry sync does", () => {
    const client = new FetchClient("", {}, { content: content(), version: versionOf() });
    client.applySignal({ version: versionOf() });
    expect(typeof client.handler.removeVersion).toBe("function");
    new FetchClient("", {}, { version: versionOf() });
    void client.handler.aKeyNoClientHas;
    expect(typeof client.handler.removeVersion).toBe("function");
  });

  test("still takes back the model's own generated handler once a later signal denies the verb", () => {
    const client = new FetchClient("", {}, { version: versionOf({ crud: undefined, cruGuards: ["Admin"] }) });
    expect("removeVersion" in client.handler).toBe(true);
    client.applySignal({ version: versionOf() });
    expect("removeVersion" in client.handler).toBe(false);
  });
});

describe("FetchClient.claimsOf", () => {
  const capped = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
  const everyName = (refName: string, suffixes: string[], endpointKeys: string[]) => {
    const cap = capped(refName);
    return [
      ...[refName, `light${cap}`, `create${cap}`, `update${cap}`, `remove${cap}`, `merge${cap}`, `add${cap}Files`],
      ...[`view${cap}`, `get${cap}View`, `edit${cap}`, `get${cap}Edit`],
      ...suffixes.flatMap((suffix) =>
        ["List", "Insight", "Live"]
          .flatMap((part) => [`${refName}${part}${capped(suffix)}`, `subscribe${cap}${part}${capped(suffix)}`])
          .concat(`init${cap}${capped(suffix)}`, `get${cap}Init${capped(suffix)}`),
      ),
      ...endpointKeys.flatMap((key) => [key, `subscribe${capped(key)}`, `listen${capped(key)}`]),
    ];
  };
  const returns = { refName: "String" };
  const signals: { [label: string]: SerializedSignal } = {
    "every verb": appWidget({ cruGuards: ["Admin"] }),
    "no write verb": appWidget({ cruGuards: ["None"] }),
    "remove denied": appWidget({ cruGuards: ["Admin"], crud: { remove: false } }),
    "get denied": appWidget({ cruGuards: ["Admin"], crud: { get: false } }),
    "live slice and socket endpoints": appWidget({
      slice: { "": root, inOrg: { args: [], guards: ["User"], live: { sort: [] } } },
      endpoint: {
        rename: { type: "mutation", args: [], returns, guards: ["User"] },
        tick: { type: "pubsub", args: [], returns, guards: ["User"] },
        ping: { type: "message", args: [], returns, guards: ["User"] },
      },
    }),
  };

  for (const [label, signal] of Object.entries(signals))
    test(`names exactly the handlers the client registers: ${label}`, () => {
      const claimed = new Set(FetchClient.claimsOf("widget", signal).handlers.map(({ key }) => key));
      const client = new FetchClient("", {}, { widget: signal });
      for (const key of everyName("widget", Object.keys(signal.slice ?? {}), Object.keys(signal.endpoint)))
        expect([key, key in client.handler]).toEqual([key, claimed.has(key)]);
    });

  test("names the bare socket route of each pubsub and message, a live slice's included", () => {
    const { sockets } = FetchClient.claimsOf("widget", signals["live slice and socket endpoints"] as SerializedSignal);
    expect(sockets.map(({ key, by }) => `${key} ← ${by}`).sort()).toEqual([
      'ping ← the message "ping"',
      'tick ← the pubsub "tick"',
      'widgetLiveInOrg ← the slice "inOrg"',
    ]);
  });
});

describe("FetchClient merging a model's fields", () => {
  const thrownBy = (call: () => unknown) => {
    try {
      void call();
    } catch (error) {
      return (error as RestoredError).error;
    }
    return null;
  };

  test("refuses as it is called, like every other write, inside a render or an app's load", () => {
    const WidgetInput = via((field) => ({ name: field(String) }));
    const WidgetObject = via(WidgetInput, () => ({}));
    const LightWidget = via(WidgetObject, ["name"] as const, () => ({}));
    class Widget extends via(WidgetObject, LightWidget, () => ({})) {}
    const WidgetInsight = via(Widget, () => ({}));
    ConstantRegistry.buildModel("widget", WidgetInput, WidgetObject, Widget, LightWidget, WidgetInsight, {});
    const merge = FetchClient.from(moduleOf(libWidget())).instance.handler.mergeWidget;
    const data = { name: "a" };
    expect(RenderScope.run(() => thrownBy(() => Promise.resolve(merge?.("w1", data)).catch(() => null)))).toBe(
      "base.error.mutationInRender",
    );
    expect(AppScope.run("showWidget", () => thrownBy(() => merge?.({ id: "w1" }, data)))).toBe(
      "base.error.mutationInApp",
    );
  });
});

describe("FetchClient.build onto a base client", () => {
  test("gives a model with no list its sig entry, which its store is built from", () => {
    const BareInput = via((field) => ({ name: field(String) }));
    const BareObject = via(BareInput, () => ({}));
    const LightBare = via(BareObject, ["name"] as const, () => ({}));
    class Bare extends via(BareObject, LightBare, () => ({})) {}
    const BareInsight = via(Bare, () => ({}));
    ConstantRegistry.buildModel("bare", BareInput, BareObject, Bare, LightBare, BareInsight, {});
    const bare: SerializedSignal = { prefix: "bare", slice: {}, endpoint: {} };

    const { sig } = FetchClient.build({}, { bare }, { origin: "https://bare.example" });

    expect((sig as unknown as Record<string, { refName: string; slices: unknown[] }>).bare).toMatchObject({
      refName: "bare",
      slices: [],
    });
  });

  test("adds the descriptors' handlers, slices and sig entries to the proxy it was handed", () => {
    const GizmoInput = via((field) => ({ name: field(String) }));
    const GizmoObject = via(GizmoInput, () => ({}));
    const LightGizmo = via(GizmoObject, ["name"] as const, () => ({}));
    class Gizmo extends via(GizmoObject, LightGizmo, () => ({})) {}
    const GizmoInsight = via(Gizmo, () => ({}));
    ConstantRegistry.buildModel("gizmo", GizmoInput, GizmoObject, Gizmo, LightGizmo, GizmoInsight, {});
    const gizmo: SerializedSignal = {
      prefix: "gizmo",
      slice: { "": root, inShop: { args: [], guards: ["Public"] } },
      getGuards: ["Public"],
      endpoint: { countGizmos: { type: "query", args: [], returns: { refName: "Int" }, guards: ["Public"] } },
    };
    const base = FetchClient.build({}, {}, { origin: "https://app.example" });
    expect(Object.keys(base.sig)).toEqual([]);
    expect("countGizmos" in base.fetch.instance.handler).toBe(false);

    const later = FetchClient.build({}, { gizmo }, { origin: "https://app.example", base: base.fetch });
    const laterSig = later.sig as unknown as Record<string, { fetch: unknown; slices: { sliceName: string }[] }>;

    expect(later.fetch).toBe(base.fetch);
    expect(typeof base.fetch.countGizmos).toBe("function");
    expect("gizmoListInShop" in base.fetch.instance.handler).toBe(true);
    expect(Object.keys(base.fetch.slice).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "gizmo",
      "gizmoInShop",
    ]);
    expect(laterSig.gizmo.fetch).toBe(base.fetch);
    expect(laterSig.gizmo.slices.map(({ sliceName }) => sliceName)).toEqual(["gizmo", "gizmoInShop"]);
  });
});

describe("FetchClient answering a render's query again", () => {
  const inBrowser = async (run: () => Promise<void>) => {
    const { window } = globalThis as { window?: unknown };
    Object.assign(globalThis, { window: {} });
    try {
      await run();
    } finally {
      Object.assign(globalThis, { window });
    }
  };
  const countingClient = () => {
    const client = FetchClient.from(moduleOf(libWidget())).instance as FetchClient;
    const sent = { num: 0 };
    client.http.get = (async () => {
      sent.num += 1;
      return 3;
    }) as never;
    const count = (...args: unknown[]) =>
      (client.handler.countWidgets as (...args: unknown[]) => Promise<number>)(...args);
    return { client, sent, count };
  };

  test("sends every query until the client is given a window", async () => {
    await inBrowser(async () => {
      const { sent, count } = countingClient();
      await RenderScope.run(() => count());
      await RenderScope.run(() => count());
      expect(sent.num).toBe(2);
    });
  });

  test("answers a query a render starts from the last answer, and still sends one a handler makes", async () => {
    await inBrowser(async () => {
      const { client, sent, count } = countingClient();
      client.setRenderReuse(30_000);
      expect(await RenderScope.run(() => count())).toBe(3);
      expect(await RenderScope.run(() => count())).toBe(3);
      expect(sent.num).toBe(1);

      await count();
      expect(sent.num).toBe(2);
      await count({ reuseMs: 30_000 });
      expect(sent.num).toBe(2);
      await RenderScope.run(() => count({ reuseMs: 0 }));
      expect(sent.num).toBe(3);
    });
  });
});
