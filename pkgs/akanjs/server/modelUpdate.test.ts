import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BackendEnv, dayjs } from "akanjs/base";
import type { ClientSignal, FetchProxy } from "akanjs/fetch";
import { type AgentToolsAdaptor, AgentToolsRole, type DatabaseService } from "akanjs/service";
import { changedFieldsKey } from "../common/changedFields";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import type { Sheet, SheetData } from "./modelUpdate.fixture";

setTestEnv("sheetTest");
const { FetchClient } = await import("akanjs/fetch");
const { store, StoreInstance, StoreRegistry } = await import("akanjs/store");
const { CookiePage } = await import("../client/cookiePage.fixture");
const { registerClientRuntime } = await import("../client/clientRuntime");
const { OtherOriginPage } = await import("../fetch/client/otherOriginPage.fixture");
const { AkanServer } = await import("./akanServer");
const { createSheetLib, firstSheet, sheetConstant, sheetSeen, sheetSignal } = await import("./modelUpdate.fixture");

type SheetService = DatabaseService & {
  createSheet: (data: SheetData) => Promise<Sheet>;
  updateSheet: (id: string, data: SheetData) => Promise<Sheet>;
  getSheet: (id: string) => Promise<Sheet>;
  sheetModel: {
    Sheet: {
      pickById: (id: string, select: unknown) => Promise<Sheet>;
      find: (query: Partial<Sheet> & { title: string }) => Promise<Sheet[]>;
    };
  };
};
type Do = Record<string, (...args: unknown[]) => Promise<void>>;
type Body = { data: Record<string, unknown> } & Record<string, unknown>;

const sentFromHere = globalThis.fetch;
let dir: string;
let server: InstanceType<typeof AkanServer>;
let service: SheetService;
let line: ReturnType<typeof Bun.serve>;
//? Between every client here and the server: what goes over the wire, and what becomes of the answer.
const wire = {
  bodies: [] as Body[],
  isOldServer: false,
  isOldClient: false,
  losesAnswer: () => false,
  cutsOff: false,
  refused: [] as unknown[],
  reset: () =>
    Object.assign(wire, {
      ...{ bodies: [], refused: [], cutsOff: false },
      ...{ isOldServer: false, isOldClient: false, losesAnswer: () => false },
    }),
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-model-update-"));
  const port = TestPort.next();
  process.env.PORT = String(port);
  const env = {
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, "solid.db") },
    database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  } as unknown as BackendEnv;
  server = new AkanServer("sheetTest", env, "all", createSheetLib());
  await server.start({ listen: true, web: false });
  service = server.getService("sheet") as unknown as SheetService;
  line = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const { pathname, search } = new URL(req.url);
      const init: RequestInit = { method: req.method, headers: req.headers };
      if (req.method !== "GET") {
        const body = (await req.json()) as Body;
        wire.bodies.push(body);
        const { [changedFieldsKey]: _named, ...unnamed } = body;
        init.body = JSON.stringify(wire.isOldServer || wire.isOldClient ? unnamed : body);
      }
      const answered = sentFromHere(`http://localhost:${port}${pathname}${search}`, init);
      if (wire.cutsOff) return new Response("lost", { status: 502 });
      const answer = await answered;
      if (!answer.ok) wire.refused.push(((await answer.clone().json()) as { error?: unknown }).error);
      return req.method !== "GET" && wire.losesAnswer() ? new Response("lost", { status: 502 }) : answer;
    },
  });
});
afterAll(async () => {
  void line.stop(true);
  await server.stop();
  await TestFolders.remove(dir);
});
beforeEach(() => {
  wire.reset();
  sheetSeen.reset();
});

let tabs = 0;
const openTab = () => {
  const { sig, fetch } = FetchClient.build(
    { sheet: sheetConstant },
    { sheet: sheetSignal.serializedSignal },
    { origin: `http://localhost:${line.port}/api` },
  ) as unknown as { sig: { sheet: ClientSignal<"sheet"> }; fetch: FetchProxy<any> };
  class SheetStore extends store(sig.sheet, () => ({})) {}
  StoreRegistry.register(SheetStore as never);
  const st = new StoreInstance(StoreRegistry.merge(`sheetRoot${tabs++}`, SheetStore as never));
  return {
    do: st.do as unknown as Do,
    set: st.set,
    form: () => st.get().sheetForm as SheetData,
    state: () => st.get(),
    fetch,
  };
};

const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as unknown;
const storedOf = async (id: string) => {
  const doc = await service.getSheet(id);
  const { token } = await service.sheetModel.Sheet.pickById(id, { token: true } as unknown);
  return plain({ ...doc, token: token ?? null }) as Record<string, unknown>;
};
const refusalOf = async (saving: Promise<unknown>) => {
  const error = (await saving.then(
    () => null,
    (reason: unknown) => reason,
  )) as { message: string; statusCode?: number; data?: unknown } | null;
  return error && { key: error.message, status: error.statusCode, data: error.data };
};

describe("a form saved over what others changed meanwhile", () => {
  test("writes the fields its person changed, and leaves the rest as they are stored by then", async () => {
    const { id } = await service.createSheet(firstSheet);
    const [mina, jun] = [openTab(), openTab()];
    await mina.do.editSheet(id);
    await jun.do.editSheet(id);
    await jun.do.setBodyOnSheet("jun wrote this");
    await jun.do.setTagsOnSheet(["b", "c"]);
    await jun.do.submitSheet();
    await mina.do.setTitleOnSheet("Minutes");
    await mina.do.submitSheet();
    const stored = await storedOf(id);
    expect(stored).toMatchObject({ title: "Minutes", body: "jun wrote this", tags: ["b", "c"], count: 1 });
    expect(wire.bodies.map((body) => body[changedFieldsKey])).toEqual([["body", "tags"], ["title"]]);
  });

  test("keeps the hidden values no form was given", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    await mina.do.submitSheet();
    expect(await storedOf(id)).toMatchObject({ token: "kept", place: { city: "Seoul", door: "4417" } });
  });

  test("clears a hidden value once its person says so", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTokenOnSheet(null);
    await mina.do.submitSheet();
    expect(await storedOf(id)).toMatchObject({ title: "Plan", token: null });
  });

  test("clears what its person cleared", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setBodyOnSheet(null);
    await mina.do.setTagsOnSheet([]);
    await mina.do.setPlaceOnSheet(null);
    await mina.do.setDueOnSheet(null);
    await mina.do.submitSheet();
    const { body, tags, place, due, title } = await storedOf(id);
    expect([body ?? null, tags, place ?? null, due ?? null, title]).toEqual([null, [], null, null, "Plan"]);
  });

  test("hands its guard and its hook a whole form, as one opened at this moment would send", async () => {
    const { id } = await service.createSheet(firstSheet);
    const [mina, fresh] = [openTab(), openTab()];
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    await service.updateSheet(id, { body: "newer", count: 7, place: { city: "Busan", door: "4417" } });
    await fresh.do.editSheet(id);
    await fresh.do.setTitleOnSheet("Minutes");
    sheetSeen.refuses = true;
    wire.isOldServer = true;
    expect(await refusalOf(fresh.do.submitSheet())).toMatchObject({ status: 403 });
    const [today] = sheetSeen.guarded;
    sheetSeen.reset();
    wire.isOldServer = false;
    await mina.do.submitSheet();
    expect(today).toMatchObject({ title: "Minutes", body: "newer", count: 7, tags: ["a"], token: null });
    expect({ ...sheetSeen.guarded[0], place: { city: "Busan" } }).toEqual({ ...today, place: { city: "Busan" } });
    expect(sheetSeen.hooked).toEqual(sheetSeen.guarded);
    expect((await storedOf(id)).slug).toBe("minutes/7");
  });

  test("does not undo a write that lands while its hook runs", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    sheetSeen.beforeWrite = async () => {
      sheetSeen.beforeWrite = null;
      await service.updateSheet(id, { body: "in between" });
    };
    await mina.do.submitSheet();
    expect(await storedOf(id)).toMatchObject({ title: "Minutes", body: "in between" });
  });

  test("writes a field put back to its first value once a save of it went unanswered", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    wire.losesAnswer = () => true;
    expect(await refusalOf(mina.do.submitSheet())).not.toBeNull();
    expect((await storedOf(id)).title).toBe("Minutes");
    wire.losesAnswer = () => false;
    await mina.do.setTitleOnSheet("Plan");
    await mina.do.submitSheet();
    expect((await storedOf(id)).title).toBe("Plan");
  });

  test("is saved whole when the app put the form there itself", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    mina.set({ sheetForm: { ...firstSheet, id, title: "By hand" } });
    await mina.do.updateSheetInForm();
    expect(wire.bodies[0]).not.toHaveProperty(changedFieldsKey);
    expect((await storedOf(id)).title).toBe("By hand");
  });
});

describe("an app or a server of another version", () => {
  test("an older server is sent the whole form it was always sent", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    await service.updateSheet(id, { body: "newer" });
    wire.isOldServer = true;
    await mina.do.submitSheet();
    expect(wire.bodies[0].data).toEqual({
      title: "Minutes",
      body: "first",
      count: 1,
      tags: ["a"],
      place: { city: "Seoul", door: null },
      due: "2026-01-01T00:00:00.000Z",
      token: null,
    });
    expect(await storedOf(id)).toMatchObject({ title: "Minutes", body: "first" });
  });

  test("an older app's form is taken whole, the hidden fields it blanks included", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    await service.updateSheet(id, { body: "newer" });
    wire.isOldClient = true;
    await mina.do.submitSheet();
    expect(await storedOf(id)).toMatchObject({ title: "Minutes", body: "first", token: null });
    expect(sheetSeen.hooked).toHaveLength(2);
  });

  test("an older app may still leave out what it always could", async () => {
    const { id } = await service.createSheet(firstSheet);
    const answer = await fetch(`http://localhost:${line.port}/api/sheet/updateSheet/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: { title: "Minutes" } }),
    });
    expect(answer.status).toBe(200);
    expect(sheetSeen.hooked).toEqual([{ title: "Minutes" }]);
    expect(await storedOf(id)).toMatchObject({ title: "Minutes", body: "first", count: 1, tags: ["a"] });
  });
});

describe("a caller that sends some fields of a record", () => {
  test("`merge<Model>` writes the fields it was given and no other", async () => {
    const { id } = await service.createSheet(firstSheet);
    await openTab().fetch.mergeSheet(id, { count: 5 });
    expect(await storedOf(id)).toMatchObject({ ...(plain(firstSheet) as object), count: 5 });
  });

  test("a view inside an agent's host sends only what its person changed, as the host relays nothing beside it", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Minutes");
    await service.updateSheet(id, { body: "newer" });
    const relayed: unknown[] = [];
    FetchClient.setBridge({
      call: async ({ key, args }) => {
        relayed.push(args);
        const { sheetId, data } = args as { sheetId: string; data: SheetData };
        const answer = await fetch(`http://localhost:${line.port}/api/sheet/${key}/${sheetId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ data }),
        });
        return await answer.json();
      },
    });
    try {
      await mina.do.submitSheet();
    } finally {
      FetchClient.setBridge(null);
    }
    expect(relayed).toEqual([{ sheetId: id, data: { title: "Minutes" } }]);
    expect(await storedOf(id)).toMatchObject({ title: "Minutes", body: "newer", token: "kept" });
  });

  test("a field that must be sent is filled from the record, for the guard as well", async () => {
    const { id } = await service.createSheet(firstSheet);
    await openTab().fetch.mergeSheet(id, { body: "merged" });
    expect(sheetSeen.guarded).toEqual([{ title: "Plan", body: "merged" }]);
  });

  test("a record that is not there is refused as it was", async () => {
    const missing = "aaaaaaaaaaaaaaaaaaaaaaaa";
    expect(await refusalOf(openTab().fetch.mergeSheet(missing, { count: 5 }))).toMatchObject({
      key: "base.error.requiredArgument",
      status: 400,
    });
  });
});

describe("an agent's update tool", () => {
  const agent = () => server.getAdaptor<AgentToolsAdaptor>(AgentToolsRole.refName);
  const call = async (args: object) => await agent().callAs(null, { id: "1", name: "updateSheet", args: { ...args } });

  test("asks for no field, and says that one left out keeps its value", async () => {
    const tools = await agent().listAs(null);
    const inputOf = (name: string) => {
      const { $defs } = (tools.find((tool) => tool.name === name) as { parameters: Record<string, unknown> })
        .parameters;
      return ($defs as Record<string, Record<string, unknown>>).SheetInput;
    };
    expect(inputOf("updateSheet").required).toBeUndefined();
    expect(inputOf("updateSheet").description).toContain("Send only the fields to change");
    expect(inputOf("updateSheet").properties).toEqual(inputOf("createSheet").properties);
    expect(inputOf("createSheet").required).toEqual(["title", "count", "tags"]);
  });

  test("writes the two fields it was given, and none it had only read", async () => {
    const { id } = await service.createSheet(firstSheet);
    await service.updateSheet(id, { title: "Jun's", tags: ["z"] });
    expect(await call({ sheetId: id, data: { body: "agent", count: 3 } })).toMatchObject({ result: { count: 3 } });
    expect(sheetSeen.hooked.at(-1)).toEqual({ title: "Jun's", body: "agent", count: 3 });
    expect(await storedOf(id)).toMatchObject({ title: "Jun's", tags: ["z"], body: "agent", count: 3, token: "kept" });
  });

  test("still refuses a value of the wrong kind", async () => {
    const { id } = await service.createSheet(firstSheet);
    expect(await call({ sheetId: id, data: { count: "many" } })).toMatchObject({
      error: 'Invalid field "data.count": expected Int.',
    });
  });
});

describe("`refuseOverwrite`", () => {
  const bothEdit = async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setTitleOnSheet("Mina's");
    await mina.do.setCountOnSheet(2);
    return { id, mina };
  };

  test("refuses once where another changed the same field, writes nothing, and then replaces it", async () => {
    const { id, mina } = await bothEdit();
    await service.updateSheet(id, { title: "Jun's", body: "jun" });
    expect(await refusalOf(mina.do.submitSheet({ refuseOverwrite: true }))).toMatchObject({
      key: "base.error.changedWhileEditing",
      status: 409,
      data: { field: "title" },
    });
    expect(await storedOf(id)).toMatchObject({ title: "Jun's", count: 1 });
    expect(mina.form().title).toBe("Mina's");
    await mina.do.submitSheet({ refuseOverwrite: true });
    expect(await storedOf(id)).toMatchObject({ title: "Mina's", count: 2, body: "jun" });
  });

  test("saves at once where others changed other fields, or made the same change", async () => {
    const { id, mina } = await bothEdit();
    await service.updateSheet(id, { title: "Mina's", body: "jun", tags: ["z"] });
    await mina.do.submitSheet({ refuseOverwrite: true });
    expect(await storedOf(id)).toMatchObject({ title: "Mina's", count: 2, body: "jun", tags: ["z"] });
  });

  test("does not count what a reader never had as changed by another", async () => {
    const { id } = await service.createSheet(firstSheet);
    const mina = openTab();
    await mina.do.editSheet(id);
    await mina.do.setPlaceOnSheet({ city: "Jeju" });
    await mina.do.setTokenOnSheet("new");
    await mina.do.submitSheet({ refuseOverwrite: true });
    expect(await storedOf(id)).toMatchObject({ place: { city: "Jeju" }, token: "new" });
  });

  test("words the refusal for a call that is no form, which sending again does not replace", async () => {
    const { id } = await service.createSheet(firstSheet);
    await service.updateSheet(id, { title: "Jun's" });
    const send = async () =>
      await openTab().fetch.updateSheet(id, { title: "Mina's" }, { changed: { title: firstSheet.title } });
    const refusal = { key: "base.error.changedMeanwhile", status: 409, data: { field: "title" } };
    expect(await refusalOf(send())).toMatchObject(refusal);
    expect(await refusalOf(send())).toMatchObject(refusal);
  });

  test("tells a caller its guard refuses nothing about the stored value", async () => {
    const { id, mina } = await bothEdit();
    await service.updateSheet(id, { title: "Jun's" });
    sheetSeen.refuses = true;
    expect(await refusalOf(mina.do.submitSheet({ refuseOverwrite: true }))).toMatchObject({ status: 403 });
  });
});

describe("a repeated save", () => {
  test("answers its first run, whatever others have changed since", async () => {
    const { id } = await service.createSheet(firstSheet);
    const token = `h.${Buffer.from(JSON.stringify({ id: "mina" })).toString("base64url")}.s`;
    const save = async () =>
      await openTab().fetch.updateSheet(
        id,
        { ...firstSheet, title: "Minutes" },
        { changed: ["title"], idempotencyKey: "one-save", token },
      );
    await save();
    await service.updateSheet(id, { title: "Jun's", body: "jun" });
    await save();
    expect(await storedOf(id)).toMatchObject({ title: "Jun's", body: "jun" });
  });
});

describe("a new record whose save was answered by nobody", () => {
  let browser: InstanceType<typeof CookiePage> | undefined;
  const fill = async (tab: ReturnType<typeof openTab>, title: string) => {
    await tab.do.newSheet();
    await tab.do.setTitleOnSheet(title);
  };
  const madeAs = async (title: string) => (await service.sheetModel.Sheet.find({ title })).length;
  const signIn = (id: string) => {
    const jwt = `h.${Buffer.from(JSON.stringify({ id })).toString("base64url")}.s`;
    const tab = openTab();
    tab.fetch.setJwt(jwt);
    browser = new CookiePage(jwt);
    globalThis.location.href = line.url.href;
    registerClientRuntime({ fetch: { instance: { jwt }, setJwt: () => undefined } });
    return tab;
  };
  afterEach(() => browser?.leave());

  test("is made once, however often its person presses save", async () => {
    const mina = signIn("mina");
    await fill(mina, "Lost");
    wire.losesAnswer = () => true;
    expect(await refusalOf(mina.do.submitSheet())).toMatchObject({ key: "base.error.serverUnavailable" });
    expect(await refusalOf(mina.do.submitSheet())).toMatchObject({ key: "base.error.serverUnavailable" });
    wire.losesAnswer = () => false;
    await mina.do.submitSheet();
    expect(await madeAs("Lost")).toBe(1);
    expect(mina.form().title).toBe("");
  });

  test("is waited for while it is still being made", async () => {
    const mina = signIn("mina");
    await fill(mina, "Slow");
    const { promise: made, resolve: make } = Promise.withResolvers<void>();
    sheetSeen.beforeCreate = async () => await made;
    wire.cutsOff = true;
    expect(await refusalOf(mina.do.submitSheet())).toMatchObject({ key: "base.error.serverUnavailable" });
    wire.cutsOff = false;
    const again = mina.do.submitSheet();
    await until(() => wire.refused.includes("base.error.idempotencyInFlight"));
    make();
    await again;
    expect(await madeAs("Slow")).toBe(1);
  });

  test("is one record for two presses at once", async () => {
    const mina = signIn("mina");
    await fill(mina, "Twice");
    await Promise.all([mina.do.submitSheet(), mina.do.submitSheet()]);
    expect(wire.bodies).toHaveLength(1);
    expect(await madeAs("Twice")).toBe(1);
    expect(mina.form().title).toBe("");
  });

  test("is counted once in a list that was read meanwhile", async () => {
    const mina = signIn("mina");
    await mina.do.initSheet();
    await fill(mina, "Listed");
    wire.losesAnswer = () => true;
    await refusalOf(mina.do.submitSheet());
    wire.losesAnswer = () => false;
    await mina.do.refreshSheet({ invalidate: true });
    const counted = () => (mina.state().sheetInsight as { count: number }).count;
    const read = counted();
    await mina.do.submitSheet();
    expect(counted()).toBe(read);
  });

  test("is made by an app whose proxy lets through the headers it knows", async () => {
    const mina = signIn("mina");
    const granted = { "access-control-allow-origin": "app://localhost" };
    using _page = new OtherOriginPage("app://localhost", {
      server: line.url.origin,
      send: (async (url: string, init: RequestInit) => {
        const names = { "access-control-allow-headers": "authorization, content-type, x-akan-session-tokens" };
        if (init.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...granted, ...names } });
        const answer = await sentFromHere(url, init);
        return new Response(answer.body, {
          status: answer.status,
          headers: { ...granted, "content-type": "application/json" },
        });
      }) as unknown as typeof fetch,
    });
    await fill(mina, "From an app");
    await mina.do.submitSheet();
    expect(await madeAs("From an app")).toBe(1);
  });

  test("leaves the next one with the same words a record of its own", async () => {
    const mina = signIn("mina");
    for (const _ of [1, 2]) {
      await fill(mina, "Again");
      await mina.do.submitSheet();
    }
    expect(await madeAs("Again")).toBe(2);
  });

  test("is saved as it reads once it was changed", async () => {
    const mina = signIn("mina");
    await fill(mina, "First words");
    wire.losesAnswer = () => true;
    await refusalOf(mina.do.submitSheet());
    wire.losesAnswer = () => false;
    await mina.do.setTitleOnSheet("Other words");
    await mina.do.submitSheet();
    expect(await madeAs("Other words")).toBe(1);
  });

  test("is not refused to a visitor, whose answer no server keeps", async () => {
    const visitor = openTab();
    await fill(visitor, "Visitor's");
    wire.losesAnswer = () => true;
    await refusalOf(visitor.do.submitSheet());
    wire.losesAnswer = () => false;
    await visitor.do.submitSheet();
    expect(visitor.form().title).toBe("");
  });
});

describe("people who fill in one record at once", () => {
  const seed = Number(process.env.AKAN_FORMS_SEED ?? 1);
  const plans = Number(process.env.AKAN_FORMS_PLANS ?? 25);

  test("lose no field they saved, unless another saved the same one later", async () => {
    for (let plan = 0; plan < plans; plan += 1) {
      let state = (seed * 7919 + plan) >>> 0 || 1;
      const below = (limit: number) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return Math.floor((state / 2 ** 32) * limit);
      };
      let values = 0;
      const valueOf: Record<string, () => unknown> = {
        title: () => `t${values++}`,
        body: () => (below(4) ? `b${values++}` : null),
        count: () => values++,
        tags: () => Array.from({ length: below(3) }, () => `g${values++}`),
        place: () => (below(4) ? { city: `c${values++}`, door: null } : null),
        due: () => (below(4) ? dayjs(Date.UTC(2026, 0, 1) + values++ * 1000) : null),
        token: () => (below(4) ? `s${values++}` : null),
      };
      const fields = Object.keys(valueOf);
      const { id } = await service.createSheet(firstSheet);
      const expected = fields.map((field) => [field, (plain(firstSheet) as SheetData)[field as keyof SheetData]]);
      const known = new Map<string, unknown>(expected as [string, unknown][]);
      const people = Array.from({ length: 3 }, () => ({
        tab: openTab(),
        isOpen: false,
        opened: new Map<string, unknown>(),
        typed: new Map<string, unknown>(),
        unanswered: new Set<string>(),
      }));
      type Person = (typeof people)[number];
      const savedBy = ({ opened, typed, unanswered }: Person) =>
        [...typed].filter(
          ([field, value]) =>
            field === "token" || unanswered.has(field) || !Bun.deepEquals(plain(value), opened.get(field) ?? null),
        );
      wire.losesAnswer = () => below(4) === 0;
      sheetSeen.beforeWrite = async () => {
        await Bun.sleep(below(3));
      };
      for (let round = 0; round < 8; round += 1) {
        for (const person of people) {
          if (!person.isOpen) {
            await person.tab.do.editSheet(id);
            person.opened = new Map([...known].map(([field, value]) => [field, field === "token" ? null : value]));
            person.typed.clear();
            person.unanswered.clear();
            person.isOpen = true;
          }
          for (const field of fields) {
            if (below(4)) continue;
            const isBack = below(3) === 0 && !["place", "due", "token"].includes(field);
            const value = isBack ? person.opened.get(field) : valueOf[field]();
            const setter = `set${field[0].toUpperCase()}${field.slice(1)}OnSheet`;
            await person.tab.do[setter](value);
            person.typed.set(field, value);
          }
        }
        const saving = people.filter(() => below(2));
        const written = new Map<string, unknown[]>();
        for (const person of saving)
          for (const [field, value] of savedBy(person))
            written.set(field, [...(written.get(field) ?? []), plain(value)]);
        await Promise.all(
          saving.map(async (person) => {
            const sent = savedBy(person).map(([field]) => field);
            try {
              await person.tab.do.submitSheet();
              person.isOpen = false;
            } catch {
              for (const field of sent) person.unanswered.add(field);
            }
          }),
        );
        const stored = await storedOf(id);
        for (const field of fields) {
          const now = stored[field] ?? null;
          const candidates = written.get(field) ?? [known.get(field) ?? null];
          expect({ plan, round, field, now, isKept: candidates.some((value) => Bun.deepEquals(value, now)) }).toEqual({
            plan,
            round,
            field,
            now,
            isKept: true,
          });
          known.set(field, now);
        }
      }
    }
  }, 60_000);
});
