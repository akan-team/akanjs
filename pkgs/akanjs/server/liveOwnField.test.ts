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
    pages.push({ close: () => fetch.instance.disconnect() });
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
    expect(ben).toEqual(['"hey for ben" "hey for ben"', '"hey for ben" "hello"', '"hello for ben" "hello for ben"']);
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
});
