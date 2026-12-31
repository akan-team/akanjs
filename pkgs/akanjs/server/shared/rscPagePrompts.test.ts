import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { AkanError, ID } from "akanjs/base";
import { createElement, type ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import { OutsideRefusal } from "../../common/outsideRefusal";
import { AppScope } from "../../fetch/appScope";
import { FetchClient } from "../../fetch/client/fetchClient";
import { restoreRemoteError } from "../../fetch/client/remoteError";
import {
  createRequestStore,
  memoizeRequestQuery,
  recordRequestQuery,
  requestStorage,
  untrackedHeaders,
} from "../../fetch/requestStorage";
import { RouteTreeBuilder } from "../worker/routeTreeBuilder";
import { RscPagePrompts } from "./rscPagePrompts";

const itemId = "507f1f77bcf86cd799439011";
const View = (_: { views: Promise<unknown>[] }) => null;
const Viewed = (_: { view: Promise<unknown>; error?: ReactNode }) => null;
const originalFetch = globalThis.fetch;

const record = (key: string, args: Record<string, unknown>, value: Promise<unknown>, modelType?: string) =>
  recordRequestQuery({ key, args, returns: { refName: modelType ? "item" : "String", modelType }, value });

const routes = new RouteTreeBuilder({
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./item/[itemId]/_layout.tsx": async () => ({
    default: layout().render(({ children }) => {
      record("self", {}, Promise.resolve("me"));
      return children;
    }),
  }),
  "./item/[itemId]/_index.tsx": async () => ({
    default: page()
      .param("itemId", ID, { desc: "The item." })
      .search("tags", [String])
      .prompt("briefItem", "Brief one item.")
      .render(async (args) => {
        record("item", { itemId: args.itemId }, Promise.resolve({ id: args.itemId }), "full");
        record("tagsOf", { tags: args.tags }, Promise.reject(new Error("nope")));
        return null;
      }),
  }),
  "./plain.tsx": async () => ({ default: page().render(() => null) }),
  "./gate.tsx": async () => ({
    default: page()
      .prompt("gate", "Gated.")
      .render(() => {
        throw Object.assign(new Error("redirect"), { digest: "AKAN_REDIRECT", location: "/signin" });
      }),
  }),
  "./owned.tsx": async () => ({
    default: page()
      .prompt("owned", "Somebody else's.")
      .render(() => {
        throw restoreRemoteError({ error: "Access denied by guard", statusCode: 403 }, 403);
      }),
  }),
}).build();

const prompts = new RscPagePrompts({
  routes: () => routes,
  run: (request, _routeId, fn) => {
    if (!requestStorage) throw new Error("no request storage");
    return requestStorage.run(createRequestStore(request), fn);
  },
  defaultLocale: () => "en",
});

describe("RscPagePrompts", () => {
  test("lists the pages that declared a prompt, alphabetically, with their arguments and route", async () => {
    expect(await prompts.list()).toEqual([
      {
        kind: "prompt",
        name: "briefItem",
        description: "Brief one item.",
        arguments: [
          { name: "itemId", description: "The item.", required: true },
          { name: "tags", description: "Comma-separated list.", required: false },
        ],
        pattern: "/:lang/item/:itemId",
      },
      { kind: "prompt", name: "gate", description: "Gated.", arguments: [], pattern: "/:lang/gate" },
      { kind: "prompt", name: "owned", description: "Somebody else's.", arguments: [], pattern: "/:lang/owned" },
    ]);
    expect(await prompts.list()).toBe(await prompts.list());
  });

  test("runs layouts and page in one request scope and hands back what they fetched", async () => {
    const run = await prompts.run({
      name: "briefItem",
      arguments: { itemId, tags: "a, b" },
      headers: [["authorization", "Bearer t"]],
    });
    expect(run).toMatchObject({ ok: true, url: `http://127.0.0.1/en/item/${itemId}?tags=a&tags=b` });
    if (!run.ok) return;
    expect(run.records.map((entry) => entry.key)).toEqual(["self", "item", "tagsOf"]);
    expect(run.records[1]).toEqual({
      key: "item",
      args: { itemId },
      returns: { refName: "item", modelType: "full" },
      value: { id: itemId },
    });
    expect(run.records[2]).toMatchObject({
      key: "tagsOf",
      args: { tags: ["a", "b"] },
      error: "nope",
      refusal: "error",
    });
    expect("value" in run.records[2]).toBe(false);
  });

  test("refuses by the page's own declaration before anything runs", async () => {
    expect(await prompts.run({ name: "briefItem", arguments: {}, headers: [] })).toEqual({
      ok: false,
      reason: "argument",
      message: 'Missing required argument "itemId".',
    });
    expect(await prompts.run({ name: "briefItem", arguments: { itemId: "nope" }, headers: [] })).toEqual({
      ok: false,
      reason: "argument",
      message: 'Invalid argument "itemId": expected ID.',
    });
    expect(await prompts.run({ name: "nope", arguments: {}, headers: [] })).toEqual({
      ok: false,
      reason: "unknown",
      message: "Unknown prompt: nope.",
    });
  });

  test("reads a redirect thrown by the page body as a refusal, by digest", async () => {
    const run = await prompts.run({ name: "gate", arguments: {}, headers: [] });
    expect(run).toMatchObject({ ok: false, reason: "redirect" });
    if (run.ok) return;
    expect(run.message).toContain("/signin");
  });

  test("reads a guard's refusal of a query inside the body as the screen refusing the caller", async () => {
    expect(await prompts.run({ name: "owned", arguments: {}, headers: [] })).toEqual({
      ok: false,
      reason: "forbidden",
      message: "A query the screen makes refused the caller (403).",
    });
  });

  test("reads only a forwarded 403 as the caller refused: a 403 the server kept is the screen failing", async () => {
    const thrower = (name: string, error: Error) => async () => ({
      default: page()
        .prompt(name, `Throws ${name}.`)
        .render(() => {
          throw error;
        }),
    });
    const refusals = new RscPagePrompts({
      routes: () =>
        new RouteTreeBuilder({
          "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
          "./forwarded.tsx": thrower("forwarded", restoreRemoteError({ error: "Access denied", statusCode: 403 }, 403)),
          "./plain.tsx": thrower("plain", Object.assign(new Error("Access denied"), { statusCode: 403 })),
          "./kept.tsx": thrower(
            "kept",
            new AkanError("fileGrantRefused", "day1 is outside the folder the user granted.", { statusCode: 403 }),
          ),
          "./restored.tsx": thrower(
            "restored",
            restoreRemoteError({ error: "Forbidden", code: "fileGrantRefused", statusCode: 403 }, 403),
          ),
        }).build(),
      run: (request, _routeId, fn) => {
        if (!requestStorage) throw new Error("no request storage");
        return requestStorage.run(createRequestStore(request), fn);
      },
      defaultLocale: () => "en",
    });
    expect(await refusals.run({ name: "forwarded", arguments: {}, headers: [] })).toMatchObject({
      ok: false,
      reason: "forbidden",
    });
    expect(await refusals.run({ name: "plain", arguments: {}, headers: [] })).toMatchObject({
      ok: false,
      reason: "forbidden",
    });
    expect(await refusals.run({ name: "kept", arguments: {}, headers: [] })).toMatchObject({
      ok: false,
      reason: "error",
    });
    expect(await refusals.run({ name: "restored", arguments: {}, headers: [] })).toMatchObject({
      ok: false,
      reason: "error",
    });
  });

  test("names two pages that claim one prompt", async () => {
    const twice = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./a.tsx": async () => ({
        default: page()
          .prompt("same", "A.")
          .render(() => null),
      }),
      "./b.tsx": async () => ({
        default: page()
          .prompt("same", "B.")
          .render(() => null),
      }),
    }).build();
    const source = new RscPagePrompts({ routes: () => twice, run: (_req, _id, fn) => fn(), defaultLocale: () => "en" });
    await expect(source.list()).rejects.toThrow('prompt "same" is declared by both');
  });
});

describe("RscPagePrompts route guards", () => {
  const trail: string[] = [];
  const deskItemId = "507f1f77bcf86cd799439012";
  const signIn = () => {
    trail.push("desk guard");
    if (untrackedHeaders().get("authorization") !== "Bearer u1")
      throw Object.assign(new Error("redirect"), { digest: "AKAN_REDIRECT", location: "/signin" });
  };
  const guarded = new RouteTreeBuilder({
    "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
    "./desk/_layout.tsx": async () => ({
      default: layout()
        .guard(signIn)
        .render(({ children }) => {
          trail.push("desk");
          return children;
        }),
    }),
    "./desk/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", ID)
        .prompt("briefDesk", "Brief a desk item.")
        .guard(({ itemId }) => {
          trail.push("item guard");
          if (itemId !== deskItemId)
            throw restoreRemoteError({ error: "Access denied by guard", statusCode: 403 }, 403);
        })
        .render(() => {
          trail.push("item");
          return null;
        }),
    }),
    "./desk/today.tsx": async () => ({
      default: page()
        .prompt("briefToday", "Brief today's desk.")
        .render(() => null),
    }),
    "./open.tsx": async () => ({
      default: page()
        .prompt("briefOpen", "Brief what is open to all.")
        .render(() => null),
    }),
  }).build();
  const source = new RscPagePrompts({
    routes: () => guarded,
    run: (request, _routeId, fn) => {
      if (!requestStorage) throw new Error("no request storage");
      return requestStorage.run(createRequestStore(request), fn);
    },
    defaultLocale: () => "en",
  });
  const signedIn: [string, string][] = [["authorization", "Bearer u1"]];

  test("runs every guard, root first, before any layout body, and stops the screen at the first refusal", async () => {
    trail.length = 0;
    expect(await source.run({ name: "briefDesk", arguments: { itemId: deskItemId }, headers: signedIn })).toMatchObject(
      {
        ok: true,
      },
    );
    expect(trail).toEqual(["desk guard", "item guard", "desk", "item"]);

    trail.length = 0;
    const signedOut = await source.run({ name: "briefDesk", arguments: { itemId: deskItemId }, headers: [] });
    expect(signedOut).toMatchObject({ ok: false, reason: "redirect" });
    expect(trail).toEqual(["desk guard"]);
  });

  test("answers a document the guard's query refuses as one that does not exist", async () => {
    trail.length = 0;
    expect(await source.run({ name: "briefDesk", arguments: { itemId }, headers: signedIn })).toEqual({
      ok: false,
      reason: "not-found",
      message: "The page answers not-found for these arguments.",
    });
    expect(trail).toEqual(["desk guard", "item guard"]);
  });

  test("runs the guards in the request scope of the bodies, so a query both ask is fetched once", async () => {
    let fetched = 0;
    const ticketOf = (ticketId: string) =>
      memoizeRequestQuery(`ticket/${ticketId}`, async () => {
        fetched += 1;
        return { id: ticketId };
      });
    const ticketRoutes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./ticket/[ticketId].tsx": async () => ({
        default: page()
          .param("ticketId", ID)
          .prompt("briefTicket", "Brief a ticket.")
          .guard(async ({ ticketId }) => {
            await ticketOf(ticketId);
          })
          .render(async ({ ticketId }) => {
            await ticketOf(ticketId);
            return null;
          }),
      }),
    }).build();
    const ticketPrompts = new RscPagePrompts({
      routes: () => ticketRoutes,
      run: (request, _routeId, fn) => {
        if (!requestStorage) throw new Error("no request storage");
        return requestStorage.run(createRequestStore(request), fn);
      },
      defaultLocale: () => "en",
    });
    expect(
      await ticketPrompts.run({ name: "briefTicket", arguments: { ticketId: itemId }, headers: [] }),
    ).toMatchObject({
      ok: true,
    });
    expect(fetched).toBe(1);
  });

  test("tells a screen an outside service refused as a failure, not as a document that does not exist", async () => {
    const planRoutes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./plan.tsx": async () => ({
        default: page()
          .prompt("briefPlan", "Brief the plan.")
          .render(async () => {
            throw OutsideRefusal.of({ method: "GET", host: "api.example.com", status: 404, body: "at /plans/7" });
          }),
      }),
    }).build();
    const planPrompts = new RscPagePrompts({
      routes: () => planRoutes,
      run: async (_request, _routeId, fn) => await fn(),
      defaultLocale: () => "en",
    });
    expect(await planPrompts.run({ name: "briefPlan", arguments: {}, headers: [] })).toEqual({
      ok: false,
      reason: "error",
      message: "GET api.example.com answered 404",
    });
  });

  test("names the screens the caller may open, passing a guard that waits for an argument", async () => {
    const names = ["briefDesk", "briefToday", "briefOpen", "unknown"];
    expect(await source.visible({ names, headers: signedIn })).toEqual(["briefDesk", "briefOpen", "briefToday"]);
    expect(await source.visible({ names, headers: [] })).toEqual(["briefOpen"]);
    expect(await source.visible({ names: ["briefOpen"], headers: [] })).toEqual(["briefOpen"]);
  });
});

describe("RscPagePrompts apps", () => {
  const trail: string[] = [];
  const appRoutes = new RouteTreeBuilder({
    "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
    "./item/[itemId]/_layout.tsx": async () => ({
      default: layout()
        .guard(async () => {
          trail.push(`layout guard in ${AppScope.current() ?? "no app"}`);
          await record("membership", {}, Promise.resolve("member"));
        })
        .render(({ children }) => {
          trail.push("layout");
          record("self", {}, Promise.resolve("me"));
          return children;
        }),
    }),
    "./item/[itemId]/_index.tsx": async () => ({
      default: page()
        .param("itemId", ID, { desc: "The item." })
        .search("tab", String)
        .prompt("briefItem", "Brief one item.")
        .app("showItem", "Show one item.", ({ itemId }) => {
          trail.push("app");
          record("item", { itemId }, Promise.resolve({ id: itemId }), "full");
          return null;
        })
        .render(() => {
          trail.push("render");
          return null;
        }),
    }),
  }).build();
  const appPrompts = new RscPagePrompts({
    routes: () => appRoutes,
    run: (request, _routeId, fn) => {
      if (!requestStorage) throw new Error("no request storage");
      return requestStorage.run(createRequestStore(request), fn);
    },
    defaultLocale: () => "en",
  });

  test("lists each app beside the prompts, with the page's arguments", async () => {
    const entries = await appPrompts.list();
    expect(entries.map(({ kind, name }) => `${kind}:${name}`)).toEqual(["prompt:briefItem", "app:showItem"]);
    expect(entries[1]).toEqual({
      kind: "app",
      name: "showItem",
      description: "Show one item.",
      arguments: [
        { name: "itemId", description: "The item.", required: true },
        { name: "tab", required: false },
      ],
      pattern: "/:lang/item/:itemId",
    });
  });

  test("runs the route guards under the app's scope, then its load alone, and hands back where its view starts", async () => {
    trail.length = 0;
    const run = await appPrompts.run({ name: "showItem", arguments: { itemId, tab: "notes" }, headers: [] });
    expect(trail).toEqual(["layout guard in showItem", "app"]);
    expect(run).toMatchObject({
      ok: true,
      url: `http://127.0.0.1/en/item/${itemId}?tab=notes`,
      route: { params: { itemId, lang: "en" }, searchParams: { tab: "notes" } },
    });
    if (!run.ok) return;
    expect(run.records.map((entry) => entry.key)).toEqual(["item"]);

    trail.length = 0;
    const prompt = await appPrompts.run({ name: "briefItem", arguments: { itemId }, headers: [] });
    expect(trail).toEqual(["layout guard in no app", "layout", "app", "render"]);
    expect(prompt.ok && prompt.records.map((entry) => entry.key)).toEqual(["self", "item"]);
  });

  test("refuses a screen none of whose unawaited reads answered, as it does one whose awaited read threw", async () => {
    const missing = () => restoreRemoteError({ error: "base.error.documentNotFound", statusCode: 404 }, 404);
    const failing = (name: string, errors: Error[], loaded: string[] = []) =>
      page()
        .app(name, "Show one item.", () => {
          const reads = errors.map((error) => Promise.reject<unknown>(error));
          for (const read of reads) record("item", { itemId }, read, "full");
          for (const key of loaded) record(key, {}, Promise.resolve(key));
          return createElement("section", null, createElement(View, { views: reads }));
        })
        .render(() => null);
    const unread = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./missing.tsx": async () => ({ default: failing("missing", [missing()]) }),
      "./refused.tsx": async () => ({
        default: failing("refused", [restoreRemoteError({ error: "Access denied by guard", statusCode: 403 }, 403)]),
      }),
      "./broken.tsx": async () => ({ default: failing("broken", [new Error("disk full")]) }),
      "./partly.tsx": async () => ({ default: failing("partly", [missing()], ["notes"]) }),
    }).build();
    const source = new RscPagePrompts({
      routes: () => unread,
      run: (request, _routeId, fn) => {
        if (!requestStorage) throw new Error("no request storage");
        return requestStorage.run(createRequestStore(request), fn);
      },
      defaultLocale: () => "en",
    });
    const run = (name: string) => source.run({ name, arguments: {}, headers: [] });
    expect(await run("missing")).toMatchObject({ ok: false, reason: "not-found" });
    expect(await run("refused")).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await run("broken")).toEqual({ ok: false, reason: "error", message: "disk full" });
    const partly = await run("partly");
    expect(partly.ok && partly.records.map(({ key, refusal }) => [key, refusal])).toEqual([
      ["item", "not-found"],
      ["notes", undefined],
    ]);
  });

  test("answers a screen that says itself what it draws for its one missing read", async () => {
    const missing = () => {
      const read = Promise.reject<unknown>(
        restoreRemoteError({ error: "base.error.documentNotFound", statusCode: 404 }, 404),
      );
      record("item", { itemId }, read, "full");
      return read;
    };
    const caught = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./awaited.tsx": async () => ({
        default: page()
          .app("awaited", "Show one item.", async () => {
            const view = await missing().catch(() => null);
            return createElement("p", null, view ? "here" : "nothing here");
          })
          .render(() => null),
      }),
      "./handed.tsx": async () => ({
        default: page()
          .prompt("handed", "Show one item.")
          .render(() => createElement(View, { views: [missing().catch(() => null)] })),
      }),
      "./worded.tsx": async () => ({
        default: page()
          .app("worded", "Show one item.", () => createElement(Viewed, { view: missing(), error: "nothing here" }))
          .render(() => null),
      }),
      "./held.tsx": async () => ({
        default: page()
          .app("held", "Show one item.", () => createElement(Viewed, { view: missing(), error: null }))
          .render(() => null),
      }),
    }).build();
    const source = new RscPagePrompts({
      routes: () => caught,
      run: (request, _routeId, fn) => {
        if (!requestStorage) throw new Error("no request storage");
        return requestStorage.run(createRequestStore(request), fn);
      },
      defaultLocale: () => "en",
    });
    for (const name of ["awaited", "handed", "worded", "held"]) {
      const run = await source.run({ name, arguments: {}, headers: [] });
      expect([name, run.ok && run.records.map(({ refusal }) => refusal)]).toEqual([name, ["not-found"]]);
    }
  });

  test("answers a screen whose own reads were all caught, whatever else it or its layout hands on", async () => {
    const refusedRead = (key: string, statusCode: number) => {
      const read = Promise.reject<unknown>(
        restoreRemoteError({ error: "base.error.documentNotFound", statusCode }, statusCode),
      );
      record(key, {}, read);
      return read;
    };
    const forecast = Promise.reject<unknown>(new Error("no forecast"));
    void forecast.catch(() => undefined);
    const nested = Array.from({ length: 50_000 }).reduce<ReactNode>((inner) => createElement("div", null, inner), null);
    const unreadable = new Proxy(
      {},
      {
        get: () => {
          throw new Error("unreadable");
        },
      },
    );
    const Props = (_: Record<string, unknown>) => null;
    const caught = (name: string, drawn: () => ReactNode) =>
      page()
        .app(name, "Show one ticket.", async () => {
          await refusedRead("ticket", 404).catch(() => null);
          return drawn();
        })
        .render(() => null);
    const open = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./shop/_layout.tsx": async () => ({
        default: layout().render(({ children }) => [
          createElement(View, { views: [refusedRead("self", 401)], key: "who" }),
          children,
        ]),
      }),
      "./shop/about.tsx": async () => ({
        default: page()
          .prompt("about", "About the shop.")
          .render(() => "Open 9 to 6"),
      }),
      "./forecast.tsx": async () => ({
        default: caught("forecast", () => createElement(View, { views: [forecast] })),
      }),
      "./nested.tsx": async () => ({ default: caught("nested", () => nested) }),
      "./unreadable.tsx": async () => ({
        default: caught("unreadable", () => createElement(Props, { value: unreadable })),
      }),
    }).build();
    const source = new RscPagePrompts({
      routes: () => open,
      run: (request, _routeId, fn) => {
        if (!requestStorage) throw new Error("no request storage");
        return requestStorage.run(createRequestStore(request), fn);
      },
      defaultLocale: () => "en",
    });
    const names = ["about", "forecast", "nested", "unreadable"];
    const answers = await Promise.all(
      names.map((name) =>
        source.run({ name, arguments: {}, headers: [] }).then(
          (run) => (run.ok ? "answered" : run.reason),
          () => "threw",
        ),
      ),
    );
    expect(Object.fromEntries(names.map((name, idx) => [name, answers[idx]]))).toEqual({
      about: "answered",
      forecast: "answered",
      nested: "answered",
      unreadable: "answered",
    });
  });

  test("answers a load that writes as the page failing, before the write leaves", async () => {
    const writing = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./write.tsx": async () => ({
        default: page()
          .app("writeOnLoad", "Writes while it loads.", () => {
            throw Object.assign(new Error("base.error.mutationInApp"), { statusCode: 400 });
          })
          .render(() => null),
      }),
    }).build();
    const source = new RscPagePrompts({
      routes: () => writing,
      run: (_req, _id, fn) => fn(),
      defaultLocale: () => "en",
    });
    expect(await source.run({ name: "writeOnLoad", arguments: {}, headers: [] })).toEqual({
      ok: false,
      reason: "error",
      message: "base.error.mutationInApp",
    });
  });

  test("names two pages that claim one name, whether as an app or a prompt", async () => {
    const clash = (a: "app" | "prompt", b: "app" | "prompt") => {
      const declare = (kind: "app" | "prompt", text: string) =>
        kind === "app"
          ? page()
              .app("same", text, () => null)
              .render(() => null)
          : page()
              .prompt("same", text)
              .render(() => null);
      const routes = new RouteTreeBuilder({
        "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
        "./a.tsx": async () => ({ default: declare(a, "A.") }),
        "./b.tsx": async () => ({ default: declare(b, "B.") }),
      }).build();
      return new RscPagePrompts({
        routes: () => routes,
        run: (_req, _id, fn) => fn(),
        defaultLocale: () => "en",
      }).list();
    };
    await expect(clash("app", "app")).rejects.toThrow('app "same" is declared by both /:lang/a and /:lang/b');
    await expect(clash("prompt", "app")).rejects.toThrow(
      'app "same" is declared by both /:lang/a (as its prompt) and /:lang/b',
    );
    await expect(clash("app", "prompt")).rejects.toThrow(
      'prompt "same" is declared by both /:lang/a (as its app) and /:lang/b',
    );
  });
});

describe("RscPagePrompts static apps", () => {
  const board = new RouteTreeBuilder({
    "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
    "./board.tsx": async () => ({
      default: page()
        .guard(() => {
          if (untrackedHeaders().get("authorization") !== "Bearer u1")
            throw Object.assign(new Error("redirect"), { digest: "AKAN_REDIRECT", location: "/signin" });
        })
        .app("showBoard", "Show the board.", () => "board", { static: true })
        .app("showLive", "Show the live board.", () => "live")
        .render(() => null),
    }),
  }).build();
  const source = new RscPagePrompts({
    routes: () => board,
    run: (request, _routeId, fn) => {
      if (!requestStorage) throw new Error("no request storage");
      return requestStorage.run(createRequestStore(request), fn);
    },
    defaultLocale: () => "en",
  });
  const signedIn: [string, string][] = [["authorization", "Bearer u1"]];

  test("lists a static app as static, and an app without the option as not", async () => {
    const entries = await source.list();
    expect(entries.find((entry) => entry.name === "showBoard")?.static).toBe(true);
    expect(entries.find((entry) => entry.name === "showLive")?.static).toBeUndefined();
  });

  test("hands a static app's element to the drawing in its own app scope and the run's request", async () => {
    const seen: unknown[] = [];
    const { run, drawn } = await source.draw({ name: "showBoard", arguments: {}, headers: signedIn }, async (input) => {
      seen.push(input.element, input.url, input.lang, input.route.path, AppScope.current());
      return untrackedHeaders().get("authorization");
    });
    expect(run).toMatchObject({ ok: true, url: "http://127.0.0.1/en/board" });
    expect(seen).toEqual(["board", "http://127.0.0.1/en/board", "en", "/:lang/board", "showBoard"]);
    expect(drawn).toBe("Bearer u1");
  });

  test("draws nothing for an app that is not static, or for a caller the guards refuse", async () => {
    let draws = 0;
    const draw = async () => {
      draws += 1;
      return "html";
    };
    const live = await source.draw({ name: "showLive", arguments: {}, headers: signedIn }, draw);
    expect(live).toMatchObject({ run: { ok: true }, drawn: null });
    const refused = await source.draw({ name: "showBoard", arguments: {}, headers: [] }, draw);
    expect(refused).toEqual({ run: expect.objectContaining({ ok: false, reason: "redirect" }), drawn: null });
    expect(draws).toBe(0);
  });

  test("keeps the run when the drawing throws, with nothing drawn", async () => {
    const failed = await source.draw({ name: "showBoard", arguments: {}, headers: signedIn }, async () => {
      throw new Error("draw failed");
    });
    expect(failed).toMatchObject({ run: { ok: true }, drawn: null });
  });
});

describe("RscPagePrompts with a page that writes", () => {
  const sent: string[] = [];
  const client = new FetchClient(
    "https://api.example",
    {},
    {
      item: {
        endpoint: {
          approveItem: {
            type: "mutation",
            args: [{ type: "param", name: "itemId", refName: "ID" }],
            returns: { refName: "String" },
          },
        },
      },
    },
  );
  const writing = new RouteTreeBuilder({
    "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
    "./approve/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", ID)
        .prompt("approveOnOpen", "Approves as it renders.")
        .render(async ({ itemId }) => {
          await client.handler.approveItem(itemId);
          return null;
        }),
    }),
    "./guarded/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", ID)
        .prompt("approveInGuard", "Approves in its guard.")
        .guard(async ({ itemId }) => {
          await client.handler.approveItem(itemId);
        })
        .render(() => null),
    }),
    "./warm/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", ID)
        .prompt("warmOnOpen", "Warms as it renders, on purpose.")
        .render(async ({ itemId }) => {
          await client.handler.approveItem(itemId, { duringRender: true });
          return null;
        }),
    }),
    "./show/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", ID)
        .app("showApproved", "Writes while it loads, even opted in.", async ({ itemId }) => {
          await client.handler.approveItem(itemId, { duringRender: true });
          return null;
        })
        .render(() => null),
    }),
  }).build();
  const source = new RscPagePrompts({ routes: () => writing, run: (_req, _id, fn) => fn(), defaultLocale: () => "en" });

  beforeEach(() => {
    sent.length = 0;
    globalThis.fetch = (async (url: string | URL | Request) => {
      sent.push(String(url));
      return Response.json("approved");
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("refuses a mutation the page body or a guard sends, before it is sent", async () => {
    for (const name of ["approveOnOpen", "approveInGuard"])
      expect(await source.run({ name, arguments: { itemId }, headers: [] })).toEqual({
        ok: false,
        reason: "error",
        message: "base.error.mutationInRender",
      });
    expect(sent).toEqual([]);
  });

  test("runs the mutation a page opts in with duringRender", async () => {
    expect(await source.run({ name: "warmOnOpen", arguments: { itemId }, headers: [] })).toMatchObject({ ok: true });
    expect(sent).toEqual([`https://api.example/approveItem/${itemId}`]);
  });

  test("keeps an app's load query-only, duringRender or not", async () => {
    expect(await source.run({ name: "showApproved", arguments: { itemId }, headers: [] })).toEqual({
      ok: false,
      reason: "error",
      message: "base.error.mutationInApp",
    });
    expect(sent).toEqual([]);
  });
});
