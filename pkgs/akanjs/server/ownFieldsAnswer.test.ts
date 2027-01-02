import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { type BackendEnv, dayjs, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, createDocumentId, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { type DatabaseService, serve, ServiceModel } from "akanjs/service";
import type { SignalContext } from "akanjs/signal";
import { bearerTokenOf } from "../common/bearerTokenOf";
import { ownFieldsKey, ownRowsKey } from "../common/ownFieldsAsk";
import { endpoint } from "../signal/endpoint";
import { EndpointRateLimit } from "../signal/endpointRateLimit";
import { guard } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import type { InternalArg } from "../signal/internalArg";
import { middleware } from "../signal/middleware";
import { OwnFieldsAnswer } from "../signal/ownFieldsAnswer";
import { ReturnResolver } from "../signal/returnResolver";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";

setTestEnv("ownAnswerTest");
const { AkanServer } = await import("./akanServer");

/** Every time an own field was made, and for whom. */
const made: string[] = [];

class Caller implements InternalArg<string | null> {
  getArg(context: SignalContext) {
    return bearerTokenOf(context.getHttpContext().req.headers.get("authorization")) ?? null;
  }
}
class Session extends middleware("session") {
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const { req } = context.getHttpContext<{ account?: object }>();
      req.account = { name: bearerTokenOf(req.headers.get("authorization")) };
      return await next();
    };
  }
}
class Member extends guard("member") {
  static override scope = "resource" as const;
  override canPass(context: SignalContext) {
    return context.args[0] !== "closed";
  }
}

class BoothInput extends via((f) => ({
  group: f(String),
  title: f(String),
  key: f.secret(String, { default: "hush" }),
})) {}
class BoothObject extends via(BoothInput, () => ({})) {}
class LightBooth extends via(BoothObject, ["group", "title"] as const, (resolve) => ({
  unread: resolve(Int),
  seenAt: resolve(Date).optional(),
  size: resolve(Int),
})) {}
class Booth extends via(BoothObject, LightBooth, () => ({})) {}
class BoothInsight extends via(Booth, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("booth", BoothInput, BoothObject, Booth, LightBooth, BoothInsight, {
  BoothInput,
  BoothObject,
  Booth,
  LightBooth,
  BoothInsight,
});
class BoothFilter extends from(Booth, (filter) => ({
  query: {
    inGroup: filter()
      .arg("group", String)
      .query((group) => ({ group })),
  },
  sort: {},
})) {}
class BoothDoc extends by(Booth) {}
class BoothModel extends into(BoothDoc, BoothFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "booth",
  BoothInput as unknown as DatabaseCls<InstanceType<typeof BoothInput>>,
  BoothDoc,
  BoothModel,
  BoothObject,
  BoothInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BoothFilter,
);
class BoothService extends serve(database, () => ({})) {}
const service = ServiceModel.fromModel(BoothService, constant, database);
class BoothInternal extends internal(service, ({ resolveField }) => ({
  unread: resolveField(Int)
    .with(Caller, { nullable: true })
    .exec((_booth, name) => {
      made.push(`unread ${name}`);
      return name?.length ?? 0;
    }),
  seenAt: resolveField(Date, { nullable: true })
    .with(Caller, { nullable: true })
    .exec((_booth, name) => {
      made.push(`seenAt ${name}`);
      return name ? dayjs(0) : null;
    }),
  size: resolveField(Int).exec(({ title }) => {
    made.push("size");
    return title.length;
  }),
})) {}
class BoothEndpoint extends endpoint(service, () => ({})) {}
class BoothSlice extends slice(service, { guards: { root: Public, get: Public, cru: Public } }, (init) => ({
  inGroup: init({ guards: [Member] })
    .param("group", String)
    .live()
    .exec(function (group) {
      return this.boothService.queryInGroup(group);
    }),
  inKept: init({ guards: [Public], cache: 60_000 })
    .param("group", String)
    .live()
    .exec(function (group) {
      return this.boothService.queryInGroup(group);
    }),
  inSession: init({ guards: [Public], middlewares: [Session] })
    .param("group", String)
    .live()
    .exec(function (group) {
      return this.boothService.queryInGroup(group);
    }),
  inStill: init({ guards: [Public] })
    .param("group", String)
    .exec(function (group) {
      return this.boothService.queryInGroup(group);
    }),
})) {}
class BoothServer extends serverSignal(BoothEndpoint, BoothInternal) {}
const signal = new DatabaseSignal(BoothInternal, BoothEndpoint, BoothSlice, BoothServer);

type Booths = DatabaseService & {
  createBooth: (data: { group: string; title: string }) => Promise<{ id: string }>;
  removeBooth: (id: string) => Promise<unknown>;
};

describe("the own fields of some rows of a live list", () => {
  let dir: string;
  let server: InstanceType<typeof AkanServer>;
  let booths: Booths;
  let origin = "";

  beforeAll(async () => {
    dir = TestFolders.make("akan-own-fields").dir;
    const port = TestPort.next();
    process.env.PORT = String(port);
    origin = `http://localhost:${port}/api`;
    const env = {
      workspaceRoot: dir,
      solid: { filePath: path.join(dir, "solid.db") },
      database: { sqlite: { filePath: path.join(dir, "app.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
    } as unknown as BackendEnv;
    const lib = new AkanLib("ownAnswer", {
      databases: [{ constant, database, service, signal }],
      services: [],
      scalars: [],
      option: new AkanOption(),
    });
    server = new AkanServer("ownAnswerTest", env, "all", lib);
    await server.start({ listen: true, web: false });
    booths = server.getService("booth") as unknown as Booths;
  });
  afterAll(async () => {
    await server.stop();
    await TestFolders.remove(dir);
  });
  beforeEach(() => void made.splice(0));

  const ask = async (
    ids: string[],
    { fields = "unread,seenAt", group = "a", list = "boothListInGroup", name = "ann" } = {},
  ) => {
    const params = new URLSearchParams({ skip: "0", limit: "20", [ownFieldsKey]: fields, [ownRowsKey]: ids.join() });
    const answer = await fetch(`${origin}/booth/${list}/${group}?${params}`, {
      headers: { authorization: `Bearer ${name}` },
    });
    return { status: answer.status, body: (await answer.json()) as unknown };
  };
  const boothIn = async (group: string) => (await booths.createBooth({ group, title: "tent" })).id;

  test("are answered alone, as the one who asks has them", async () => {
    const [first, , third] = [await boothIn("a"), await boothIn("a"), await boothIn("a")];
    const { body } = await ask([first, third, first]);
    expect(body).toBeArrayOfSize(2);
    expect(body).toContainEqual({ id: first, unread: 3, seenAt: "1970-01-01T00:00:00.000Z" });
    expect(body).toContainEqual({ id: third, unread: 3, seenAt: "1970-01-01T00:00:00.000Z" });
    expect(made.toSorted()).toEqual(["seenAt ann", "seenAt ann", "unread ann", "unread ann"]);
  });

  test("are made by name, and no other field is told", async () => {
    const id = await boothIn("a");
    expect((await ask([id], { fields: "unread,title,size,key,nothing" })).body).toEqual([{ id, unread: 3 }]);
    expect(made).toEqual(["unread ann"]);
  });

  test("are not told of a row that is no longer in the list", async () => {
    const [elsewhere, removed] = [await boothIn("b"), await boothIn("a")];
    await booths.removeBooth(removed);
    expect((await ask([elsewhere, removed, createDocumentId()])).body).toEqual([]);
    expect(made).toEqual([]);
  });

  test("are refused to whom the list is refused", async () => {
    const id = await boothIn("closed");
    expect((await ask([id], { group: "closed" })).status).toBe(403);
    expect(made).toEqual([]);
  });

  test("are refused for more rows than one address holds, and for what is no id", async () => {
    const ids = Array.from({ length: 51 }, () => createDocumentId());
    expect((await ask(ids)).status).toBe(400);
    expect((await ask(ids.slice(1))).status).toBe(200);
    expect((await ask(["tent"])).status).toBe(400);
  });

  test("are the reader's also where the list is kept for everybody", async () => {
    const id = await boothIn("kept");
    const own = { group: "kept", list: "boothListInKept", fields: "unread" };
    expect((await ask([id], own)).body).toEqual([{ id, unread: 3 }]);
    expect((await ask([], own)).body).toEqual([expect.objectContaining({ id, title: "tent" })]);
    made.splice(0);
    expect((await ask([id], own)).body).toEqual([{ id, unread: 3 }]);
    expect(made).toEqual(["unread ann"]);
  });

  test("are asked of a live list alone: another answers with its page, as does a server that knows nothing of this", async () => {
    const [id] = [await boothIn("still"), await boothIn("still")];
    expect((await ask([id], { group: "still", list: "boothListInStill" })).body).toBeArrayOfSize(2);
  });

  test("have no endpoint of their own, and no argument anybody is told of", () => {
    const { endpoint, slice } = signal.serializedSignal;
    expect(Object.keys(endpoint).filter((key) => /own/i.test(key))).toEqual([]);
    expect(JSON.stringify({ endpoint, slice })).not.toContain(ownFieldsKey);
  });

  test("are nothing an agent can ask for", async () => {
    const asked = { group: "kept", [ownFieldsKey]: "unread", [ownRowsKey]: await boothIn("kept") };
    const answer = await fetch(origin.replace("/api", "/mcp"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
        params: { name: "boothListInKept", arguments: asked },
      }),
    });
    expect(await answer.json()).toMatchObject({
      result: { isError: true, content: [{ text: `Unknown argument "${ownFieldsKey}".` }] },
    });
  });

  describe("under a rateLimit", () => {
    const calls = 3;
    //? One window for the whole test, whenever it runs.
    const budget = { calls, windowMs: 100 * 365 * 86_400_000 };
    const limit = (list: string, by: "ip" | "account" = "ip") => {
      EndpointRateLimit.reset();
      //? The counts are kept beside the data, where the next test finds those of the last one.
      budget.windowMs += 1;
      const endpoints = { [list]: { ...budget, by } };
      const accountKey = (account: unknown) => (account as { name?: string } | undefined)?.name;
      EndpointRateLimit.configure({ enabled: true, endpoints, accountKey });
    };
    afterEach(() => EndpointRateLimit.reset());
    /** How many of more calls than are allowed were answered. */
    const passed = async (ids: string[], asked?: Parameters<typeof ask>[1]) => {
      const answers = await Promise.all(Array.from({ length: calls + 2 }, () => ask(ids, asked)));
      return answers.filter(({ status }) => status !== 429).length;
    };

    test.each(["ip", "account"] as const)("have a budget of their own, as large as the list's, by %s", async (by) => {
      const list = "boothListInSession";
      const id = await boothIn(`by ${by}`);
      const own = { list, group: `by ${by}` };
      limit(list, by);
      expect(await passed([id], own)).toBe(calls);
      expect(await passed([], own)).toBe(calls);
      expect((await ask([id], own)).body).toMatchObject({
        error: "base.error.tooManyRequests",
        data: { seconds: expect.any(Number) },
      });
      expect(await passed([id], { ...own, name: "ben" })).toBe(by === "account" ? calls : 0);
    });

    test("are counted as the list where nothing of the reader's own is answered", async () => {
      const id = await boothIn("counted");
      const many = Array.from({ length: 51 }, () => createDocumentId());
      for (const { ids, fields, group = "counted", list = "boothListInGroup" } of [
        { ids: [id], fields: "title,size,nothing" },
        { ids: many },
        { ids: ["tent"] },
        { ids: [id], group: "still", list: "boothListInStill" },
      ]) {
        limit(list);
        const own = { fields, group, list };
        expect(await passed(ids, own)).toBe(calls);
        expect(await passed([], own)).toBe(0);
      }
    });

    test("are counted as the list by an older server that shares the count", async () => {
      const id = await boothIn("older");
      const own = { group: "older" };
      limit("boothListInGroup");
      const older = [
        spyOn(OwnFieldsAnswer, "isAskedIn").mockReturnValue(false),
        spyOn(OwnFieldsAnswer, "execOf").mockReturnValue(null),
      ];
      expect((await ask([id], own)).body).toEqual([expect.objectContaining({ title: "tent" })]);
      for (const spy of older) spy.mockRestore();
      expect(await passed([id], own)).toBe(calls);
      expect(await passed([], own)).toBe(calls - 1);
    });

    test("are looked for in the model once, however many ask and are refused", async () => {
      const id = await boothIn("looked");
      const own = { group: "looked", list: "boothListInSession" };
      limit(own.list);
      const looked = spyOn(ReturnResolver, "ownFieldsOf");
      expect(await passed([id], own)).toBe(calls);
      expect(looked.mock.calls.length).toBeLessThanOrEqual(1);
      looked.mockRestore();
    });

    test("have none where the list has none", async () => {
      const id = await boothIn("free");
      EndpointRateLimit.reset();
      EndpointRateLimit.configure({ enabled: true, budget, endpoints: { boothListInGroup: false } });
      expect(await passed([id], { group: "free" })).toBe(calls + 2);
    });
  });
});
