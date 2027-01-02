import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BackendEnv, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import type { ClientSignal } from "akanjs/fetch";
import { type DatabaseService, serve, ServiceModel } from "akanjs/service";
import type { SignalContext } from "akanjs/signal";
import { bearerTokenOf } from "../common/bearerTokenOf";
import { ownFieldsKey, ownRowsKey } from "../common/ownFieldsAsk";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import type { InternalArg } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { SignalResolver } from "./resolver/signal.resolver";

setTestEnv("ownFieldTest");
const { FetchClient } = await import("akanjs/fetch");
const { store, StoreInstance, StoreRegistry } = await import("akanjs/store");
const { AkanServer } = await import("./akanServer");

/** How many messages each person has not read, by room and name. */
const unread = new Map<string, number>();
let takesSomebody = false;
let refusesRow = false;

const networkFetch = globalThis.fetch;
/** The lists that pages read, whole or for some rows' own fields, and what stands between them and the server. */
const line = {
  whole: 0,
  /** The rows of each own read. */
  own: [] as string[][],
  /** Answers an own read in the place of the server, or has it wait. */
  onOwn: null as ((url: URL) => Response | undefined | Promise<Response | undefined>) | null,
  async fetch(input: string | URL | Request, init?: RequestInit) {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.includes("parlorListIn")) return await networkFetch(input, init);
    const ids = url.searchParams.get(ownRowsKey);
    if (ids === null) line.whole += 1;
    else {
      line.own.push(ids.split(","));
      const answer = await line.onOwn?.(url);
      if (answer) return answer;
    }
    return await networkFetch(url, init);
  },
};

class Caller implements InternalArg<string | null> {
  getArg(context: SignalContext) {
    const token = bearerTokenOf(context.getHttpContext().req.headers.get("authorization"));
    const claims = token?.split(".")[1];
    return claims ? (JSON.parse(Buffer.from(claims, "base64url").toString()) as { name: string }).name : null;
  }
}

class ParlorInput extends via((f) => ({ title: f(String), lastText: f(String, { default: "" }) })) {}
class ParlorObject extends via(ParlorInput, () => ({})) {}
class LightParlor extends via(ParlorObject, ["title", "lastText"] as const, (resolve) => ({
  unread: resolve(Int),
  size: resolve(Int),
  notice: resolve(String),
  heard: resolve(String),
})) {}
class Parlor extends via(ParlorObject, LightParlor, () => ({})) {}
class ParlorInsight extends via(Parlor, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("parlor", ParlorInput, ParlorObject, Parlor, LightParlor, ParlorInsight, {
  ParlorInput,
  ParlorObject,
  Parlor,
  LightParlor,
  ParlorInsight,
});
class ParlorFilter extends from(Parlor, (filter) => ({ query: { every: filter().query(() => ({})) }, sort: {} })) {}
class ParlorDoc extends by(Parlor) {}
class ParlorModel extends into(ParlorDoc, ParlorFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "parlor",
  ParlorInput as unknown as DatabaseCls<InstanceType<typeof ParlorInput>>,
  ParlorDoc,
  ParlorModel,
  ParlorObject,
  ParlorInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ParlorFilter,
);
class ParlorService extends serve(database, () => ({})) {}
const service = ServiceModel.fromModel(ParlorService, constant, database);
class ParlorInternal extends internal(service, ({ resolveField }) => ({
  unread: resolveField(Int)
    .with(Caller, { nullable: true })
    .exec(({ title }, name) => {
      if (takesSomebody && !name) throw new TypeError("nobody asks");
      return unread.get(`${title}/${name ?? ""}`) ?? 0;
    }),
  size: resolveField(Int).exec(({ lastText }) => lastText.length),
  notice: resolveField(String, {
    perReader: ({ title }) => {
      if (refusesRow) throw new TypeError("not of this row");
      return title.startsWith("own ");
    },
  })
    .with(Caller, { nullable: true })
    .exec(({ title, lastText }, name) => (title.startsWith("own ") && name ? `${lastText} for ${name}` : lastText)),
  heard: resolveField(String, { perReader: false })
    .with(Caller, { nullable: true })
    .exec(({ lastText }, name) => (name ? `${lastText} for ${name}` : lastText)),
})) {}
class ParlorEndpoint extends endpoint(service, () => ({})) {}
class ParlorSlice extends slice(service, { guards: { root: Public, get: Public, cru: Public } }, (init) => ({
  inEvery: init({ guards: [Public] })
    .live()
    .exec(function () {
      return this.parlorService.queryEvery();
    }),
})) {}
class ParlorServer extends serverSignal(ParlorEndpoint, ParlorInternal) {}
const signal = new DatabaseSignal(ParlorInternal, ParlorEndpoint, ParlorSlice, ParlorServer);
const createLib = () =>
  new AkanLib("ownField", {
    databases: [{ constant, database, service, signal }],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });

interface ParlorRow {
  id: string;
  title: string;
  lastText: string;
  unread: number;
  size: number;
  notice: string;
  heard: string;
}
type Parlors = DatabaseService & {
  createParlor: (data: { title: string; lastText?: string }) => Promise<ParlorRow>;
  updateParlor: (id: string, data: { title: string; lastText: string }) => Promise<ParlorRow>;
  removeParlor: (id: string) => Promise<ParlorRow>;
};
type Do = Record<string, (...args: unknown[]) => Promise<void>>;

const tokenOf = (name: string) => {
  const claims = { name, exp: Math.floor(Date.now() / 1000) + 3_600, jti: crypto.randomUUID() };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};

describe("a field of a live row that is another for each viewer", () => {
  let dir: string;
  let server: InstanceType<typeof AkanServer>;
  let parlors: Parlors;
  let port = 0;
  const pages: { close: () => void }[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-live-own-field-"));
  });
  afterAll(() => TestFolders.remove(dir));

  beforeEach(async () => {
    unread.clear();
    takesSomebody = false;
    refusesRow = false;
    Object.assign(line, { whole: 0, own: [], onOwn: null });
    globalThis.fetch = Object.assign(line.fetch, { preconnect: networkFetch.preconnect });
    port = TestPort.next();
    process.env.PORT = String(port);
    const env = {
      workspaceRoot: dir,
      solid: { filePath: path.join(dir, `${port}.solid.db`) },
      database: { sqlite: { filePath: path.join(dir, `${port}.db`), journalMode: "WAL", busyTimeoutMs: 5000 } },
    } as unknown as BackendEnv;
    server = new AkanServer(`ownFieldTest${port}`, env, "all", createLib());
    await server.start({ listen: true, web: false });
    parlors = server.getService("parlor") as unknown as Parlors;
  });
  afterEach(async () => {
    for (const page of pages.splice(0)) page.close();
    await server.stop();
    globalThis.fetch = networkFetch;
  });

  const asCounted = ({ title, lastText, unread, size }: ParlorRow) => `${title} ${unread} "${lastText}" ${size}`;
  const asNoticed = ({ notice, heard }: ParlorRow) => `"${notice}" "${heard}"`;
  const openAs = async (name: string, shown = asCounted) => {
    FetchClient.resetSharedClient();
    const { sig, fetch } = FetchClient.build(
      { parlor: constant },
      { parlor: signal.serializedSignal },
      { origin: `http://localhost:${port}/api` },
    ) as unknown as {
      sig: { parlor: ClientSignal<"parlor"> };
      fetch: { instance: InstanceType<typeof FetchClient>; setJwt: (jwt: string) => void };
    };
    fetch.setJwt(tokenOf(name));
    class ParlorStore extends store(sig.parlor, () => ({})) {}
    StoreRegistry.register(ParlorStore as never);
    const st = new StoreInstance(StoreRegistry.merge(`ownRoot${port}${name}`, ParlorStore as never));
    const rows = () => [...((st.get() as Record<string, unknown>).parlorListInEvery as Iterable<ParlorRow>)];
    fetch.instance.connect();
    await (st.do as unknown as Do).initParlorInEvery();
    await (st.do as unknown as Do).watchLiveParlorInEvery([]);
    await until(() => !fetch.instance.ws.awaitsRooms);
    /** What the list has shown of the parlor, each state once. */
    const seen: string[] = [];
    const look = () => {
      const now = rows().map(shown).filter(Boolean).join(", ");
      if (seen.at(-1) !== now) seen.push(now);
    };
    look();
    st.subscribe(look);
    const close = () => {
      void (st.do as unknown as Do).watchLiveParlorInEvery(null as never);
      fetch.instance.disconnect();
    };
    pages.push({ close });
    line.whole = 0;
    return seen;
  };

  test("stays as it is where the row changes, and is read again for the one who looks", async () => {
    unread.set("club/ann", 3).set("club/ben", 7);
    const club = await parlors.createParlor({ title: "club" });
    const [ann, ben] = [await openAs("ann"), await openAs("ben")];
    unread.set("club/ann", 4);
    await parlors.updateParlor(club.id, { title: "club", lastText: "hello" });
    await until(() => ann.length > 1);
    expect(ann[1]).toBe('club 3 "hello" 5');
    await until(() => ann.length > 2);
    expect(ann).toEqual(['club 3 "" 0', 'club 3 "hello" 5', 'club 4 "hello" 5']);
    await until(() => ben.length > 1);
    expect(ben).toEqual(['club 7 "" 0', 'club 7 "hello" 5']);
  });

  test("is read for a row that enters the list", async () => {
    const ann = await openAs("ann");
    unread.set("club/ann", 2);
    await parlors.createParlor({ title: "club" });
    await until(() => ann.at(-1) === 'club 2 "" 0');
  });

  test("has the list read again where its handler takes somebody for granted", async () => {
    takesSomebody = true;
    unread.set("club/ann", 3);
    const club = await parlors.createParlor({ title: "club" });
    const ann = await openAs("ann");
    await parlors.updateParlor(club.id, { title: "club", lastText: "hello" });
    await until(() => ann.length > 1);
    expect(ann[1]).toBe('club 3 "hello" 5');
  });

  test("shows a change at once in a row that its field calls everybody's, and the reader's own in one it does not", async () => {
    const [shared, own] = [
      await parlors.createParlor({ title: "club", lastText: "hi" }),
      await parlors.createParlor({ title: "own club", lastText: "hey" }),
    ];
    const ofTitle = (title: string) => (row: ParlorRow) => (row.title === title ? asNoticed(row) : "");
    const ann = await openAs("ann", ofTitle("club"));
    const ben = await openAs("ben", ofTitle("own club"));
    await parlors.updateParlor(shared.id, { title: "club", lastText: "hello" });
    await parlors.updateParlor(own.id, { title: "own club", lastText: "hello" });
    await until(() => ben.length > 2);
    //? A rule that is wrong shows what nobody in particular reads, never what another reader does.
    expect(ann.slice(0, 2)).toEqual(['"hi" "hi for ann"', '"hello" "hello"']);
    expect(ben).toEqual(['"hey for ben" "hey for ben"', '"hey for ben" "hello"', '"hello for ben" "hello"']);
  });

  test("is not asked about for a row that leaves", async () => {
    const [left, kept] = [await parlors.createParlor({ title: "left" }), await parlors.createParlor({ title: "kept" })];
    const ann = await openAs("ann", ({ title, lastText }) => `${title}${lastText}`);
    await parlors.updateParlor(kept.id, { title: "kept", lastText: "!" });
    await until(() => !!ann.at(-1)?.includes("kept!"));
    const warned = spyOn(SignalResolver.logger, "warn");
    refusesRow = true;
    await parlors.removeParlor(left.id);
    await until(() => ann.at(-1) === "kept!");
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  const edit = async ({ id, title }: ParlorRow, lastText: string) =>
    await parlors.updateParlor(id, { title, lastText });
  const openTwo = async () => {
    unread.set("club/ann", 1).set("hall/ann", 1);
    const [club, hall] = [await parlors.createParlor({ title: "club" }), await parlors.createParlor({ title: "hall" })];
    const ann = await openAs("ann", ({ title, lastText, unread }) => `${title} ${unread}${lastText}`);
    return { club, hall, ann, shown: () => ann.at(-1)?.split(", ").toSorted().join(", ") };
  };

  test("is asked for alone, once for all the rows told of within the wait", async () => {
    const { club, hall, shown } = await openTwo();
    unread.set("club/ann", 2).set("hall/ann", 3);
    //? The longest wait that may be drawn.
    const random = spyOn(Math, "random").mockReturnValue(0);
    for (const text of ["a", "b", "c"]) await edit(club, text);
    await edit(hall, "d");
    await until(() => shown() === "club 2c, hall 3d");
    random.mockRestore();
    expect(line).toMatchObject({ whole: 0, own: [[club.id, hall.id]] });
  });

  test("comes at most two seconds late while one write follows another", async () => {
    const { club, shown } = await openTwo();
    let count = 1;
    const late: number[] = [];
    const since = new Map<number, number>();
    const look = setInterval(() => {
      const [, now] = /club (\d+)/.exec(shown() ?? "") ?? [];
      for (const [value, at] of since)
        if (value <= Number(now)) {
          since.delete(value);
          late.push(performance.now() - at);
        }
    }, 10);
    for (const _ of Array.from({ length: 30 })) {
      count += 1;
      unread.set("club/ann", count);
      since.set(count, performance.now());
      await edit(club, "!");
      await Bun.sleep(200);
    }
    await until(() => !since.size);
    clearInterval(look);
    expect(Math.max(...late)).toBeLessThan(2_500);
    expect(line.whole).toBe(0);
  }, 20_000);

  test("is read with its whole list where a server knows nothing of asking for it alone, and from then on", async () => {
    const { club, hall, shown } = await openTwo();
    line.onOwn = (url) => {
      url.searchParams.delete(ownFieldsKey);
      url.searchParams.delete(ownRowsKey);
      return undefined;
    };
    //? The first row of its page is another than the one asked for.
    const [first, second] = [hall, club];
    unread.set("club/ann", 2).set("hall/ann", 2);
    await edit(second, "a");
    await until(() => shown() === "club 2a, hall 2");
    expect(line).toMatchObject({ whole: 1, own: [[second.id]] });
    unread.set("hall/ann", 3);
    await edit(first, "b");
    await until(() => shown() === "club 2a, hall 3b");
    expect(line).toMatchObject({ whole: 2, own: [[second.id]] });
  });

  test("is read with its whole list where asking for it alone is refused, and alone again once the list was read", async () => {
    const { club, hall, shown } = await openTwo();
    line.onOwn = () => Response.json({ error: "base.error.forbidden", statusCode: 403 }, { status: 403 });
    unread.set("club/ann", 2).set("hall/ann", 2);
    await edit(club, "a");
    await until(() => shown() === "club 2a, hall 2");
    expect(line.whole).toBe(1);
    line.onOwn = null;
    unread.set("club/ann", 3).set("hall/ann", 3);
    await edit(club, "b");
    await until(() => shown() === "club 3b, hall 2");
    expect(line).toMatchObject({ whole: 1, own: [[club.id], [club.id]] });
    expect(hall.title).toBe("hall");
  });

  test("is asked for once more where a server limits how often, as soon as it said, and the list is left alone", async () => {
    const { club, hall, shown } = await openTwo();
    const askedAt: number[] = [];
    line.onOwn = () => {
      askedAt.push(performance.now());
      return askedAt.length === 1 ? new Response(null, { status: 429, headers: { "retry-after": "2" } }) : undefined;
    };
    unread.set("club/ann", 2).set("hall/ann", 2);
    await edit(club, "a");
    await until(() => askedAt.length === 1);
    await edit(hall, "b");
    await until(() => shown() === "club 2a, hall 2b");
    const [first = 0, second = 0] = askedAt;
    expect(second - first).toBeGreaterThanOrEqual(2_000);
    expect(line).toMatchObject({ whole: 0, own: [[club.id], [club.id, hall.id]] });
  });

  test("is read with its whole list where a row is no longer told of it", async () => {
    const { club, shown } = await openTwo();
    line.onOwn = () => Response.json([]);
    unread.set("club/ann", 2).set("hall/ann", 2);
    await edit(club, "a");
    await until(() => shown() === "club 2a, hall 2");
    expect(line).toMatchObject({ whole: 1, own: [[club.id]] });
  });
});
