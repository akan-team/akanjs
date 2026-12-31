import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { ID } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  type DatabaseModel,
  DatabaseRegistry,
  from,
  into,
  NoDocumentError,
} from "akanjs/document";
import { serve, type ServiceCls } from "akanjs/service";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { CascadeRunner } from "./CascadeRunner";
import { DatabaseResolver } from "./database.resolver";
import { ServiceResolver } from "./service.resolver";

class CoverInput extends via((f) => ({ name: f(String) })) {}
class CoverObject extends via(CoverInput, () => ({})) {}
class LightCover extends via(CoverObject, ["name"] as const, () => ({})) {}
class CoverFull extends via(CoverObject, LightCover, () => ({})) {}
class CoverInsight extends via(CoverFull, () => ({})) {}
const coverConstant = ConstantRegistry.buildModel(
  "removalCover",
  CoverInput,
  CoverObject,
  CoverFull,
  LightCover,
  CoverInsight,
  { CoverInput, CoverObject, CoverFull, LightCover, CoverInsight },
);
class CoverFilter extends from(CoverFull, () => ({ query: {}, sort: {} })) {}
class CoverDoc extends by(CoverFull) {}
class CoverModel extends into(CoverDoc, CoverFilter, coverConstant, () => ({})) {}

class PostInput extends via((f) => ({
  title: f(String),
  covers: f([LightCover], { cascade: "removeRef" }),
})) {}
class PostObject extends via(PostInput, () => ({})) {}
class LightPost extends via(PostObject, ["title"] as const, () => ({})) {}
class PostFull extends via(PostObject, LightPost, () => ({})) {}
class PostInsight extends via(PostFull, () => ({})) {}
const postConstant = ConstantRegistry.buildModel(
  "removalPost",
  PostInput,
  PostObject,
  PostFull,
  LightPost,
  PostInsight,
  { PostInput, PostObject, PostFull, LightPost, PostInsight },
);
class PostFilter extends from(PostFull, () => ({ query: {}, sort: {} })) {}
class PostDoc extends by(PostFull) {}
class PostModel extends into(PostDoc, PostFilter, postConstant, () => ({})) {}

class PartInput extends via((f) => ({
  name: f(String),
  post: f(ID, { ref: "removalPost", cascade: "removeWith" }),
})) {}
class PartObject extends via(PartInput, () => ({})) {}
class LightPart extends via(PartObject, ["name"] as const, () => ({})) {}
class PartFull extends via(PartObject, LightPart, () => ({})) {}
class PartInsight extends via(PartFull, () => ({})) {}
const partConstant = ConstantRegistry.buildModel(
  "removalPart",
  PartInput,
  PartObject,
  PartFull,
  LightPart,
  PartInsight,
  { PartInput, PartObject, PartFull, LightPart, PartInsight },
);
class PartFilter extends from(PartFull, () => ({ query: {}, sort: {} })) {}
class PartDoc extends by(PartFull) {}
class PartModel extends into(PartDoc, PartFilter, partConstant, () => ({})) {}

class NoteInput extends via((f) => ({
  name: f(String),
  part: f(ID, { ref: "removalPart", cascade: "removeWith" }),
  over: f(ID, { ref: "removalNote", cascade: "removeWith" }).optional(),
})) {}
class NoteObject extends via(NoteInput, () => ({})) {}
class LightNote extends via(NoteObject, ["name"] as const, () => ({})) {}
class NoteFull extends via(NoteObject, LightNote, () => ({})) {}
class NoteInsight extends via(NoteFull, () => ({})) {}
const noteConstant = ConstantRegistry.buildModel(
  "removalNote",
  NoteInput,
  NoteObject,
  NoteFull,
  LightNote,
  NoteInsight,
  { NoteInput, NoteObject, NoteFull, LightNote, NoteInsight },
);
class NoteFilter extends from(NoteFull, () => ({ query: {}, sort: {} })) {}
class NoteDoc extends by(NoteFull) {}
class NoteModel extends into(NoteDoc, NoteFilter, noteConstant, () => ({})) {}

const asCls = <T>(ref: T) => ref as unknown as DatabaseCls<any>;
const coverDb = DatabaseRegistry.buildModel(
  "removalCover",
  asCls(CoverInput),
  CoverDoc,
  CoverModel,
  CoverObject,
  asCls(CoverInsight),
  CoverFilter,
);
const postDb = DatabaseRegistry.buildModel(
  "removalPost",
  asCls(PostInput),
  PostDoc,
  PostModel,
  PostObject,
  asCls(PostInsight),
  PostFilter,
);
const partDb = DatabaseRegistry.buildModel(
  "removalPart",
  asCls(PartInput),
  PartDoc,
  PartModel,
  PartObject,
  asCls(PartInsight),
  PartFilter,
);
const noteDb = DatabaseRegistry.buildModel(
  "removalNote",
  asCls(NoteInput),
  NoteDoc,
  NoteModel,
  NoteObject,
  asCls(NoteInsight),
  NoteFilter,
);

type Hook = "pre" | "post";
interface StoredRow {
  id: string;
  name: string;
}
interface RemovalModel {
  __model: { find(...args: unknown[]): unknown };
  onInit(): Promise<void>;
  __create(data: object): Promise<StoredRow>;
  __remove(id: string): Promise<StoredRow>;
  __list(query?: object): Promise<StoredRow[]>;
}
interface RemovalService {
  __remove(id: string): Promise<StoredRow>;
  __removeByIds(ids: string[]): Promise<StoredRow[]>;
  __removeMany(query: object, options?: { batches: boolean }): Promise<{ modifiedCount: number }>;
  __databaseModel: RemovalModel;
}

const setupOf = async (driver: SqlDriver) => {
  const ran: string[] = [];
  const failing = new Map<string, () => Promise<unknown> | unknown>();
  const hook = async (at: Hook, refName: string, name: string) => {
    ran.push(`${at} ${refName} ${name}`);
    await failing.get(`${at} ${refName} ${name}`)?.();
  };
  const cascade = new CascadeRunner();
  const services = new Map<string, RemovalService>();
  const add = async (constant: typeof postConstant, database: DatabaseModel) => {
    const { refName } = database;
    const { adaptor: ModelAdaptor, schema } = DatabaseResolver.resolveDatabase(constant, database);
    const model = new ModelAdaptor() as unknown as RemovalModel;
    Object.assign(model, { __database: driver.database, __cache: {} });
    await model.onInit();
    class RemovalTestService extends serve(database, () => ({})) {
      override async _preRemove(id: string) {
        await hook("pre", refName, id);
      }
      override async _postRemove(doc: StoredRow & { title?: string }) {
        await hook("post", refName, doc.name ?? doc.title);
        return doc;
      }
    }
    cascade.register(constant, schema, RemovalTestService as unknown as ServiceCls);
    ServiceResolver.resolveDatabaseService(database, RemovalTestService as unknown as ServiceCls, cascade);
    const service = new RemovalTestService() as unknown as RemovalService;
    Object.assign(service, { __databaseModel: model });
    Object.defineProperty(service, "__database", { value: driver.database });
    services.set(refName, service);
    return service;
  };
  const cover = await add(coverConstant as never, coverDb);
  const post = await add(postConstant as never, postDb);
  const part = await add(partConstant as never, partDb);
  const note = await add(noteConstant as never, noteDb);
  cascade.seal((refName) => services.get(refName) as never);

  const covers = [];
  for (const name of ["c0", "c1"]) covers.push((await cover.__databaseModel.__create({ name })).id);
  const { id: postId } = await post.__databaseModel.__create({ title: "post", covers });
  const parts: string[] = [];
  for (const name of ["p0", "p1", "p2", "p3"]) {
    const { id } = await part.__databaseModel.__create({ name, post: postId });
    parts.push(id);
    await note.__databaseModel.__create({ name: `note of ${name}`, part: id });
  }
  const liveOf = async (service: RemovalService) =>
    (await service.__databaseModel.__list()).map(({ name }) => name).sort();
  return {
    ...{ cascade, cover, post, part, note, postId, parts, ran, failing },
    live: async () => ({
      posts: (await liveOf(post)).length,
      covers: await liveOf(cover),
      parts: await liveOf(part),
      notes: await liveOf(note),
    }),
    ranOf: (at: Hook, refName: string) => ran.filter((line) => line.startsWith(`${at} ${refName} `)).length,
  };
};
const nothing = { posts: 0, covers: [], parts: [], notes: [] };
const everything = {
  posts: 1,
  covers: ["c0", "c1"],
  parts: ["p0", "p1", "p2", "p3"],
  notes: ["note of p0", "note of p1", "note of p2", "note of p3"],
};
const errorOf = async (removal: Promise<unknown>) =>
  await removal.then(
    () => null,
    (error: unknown) => error,
  );

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a removal that fails halfway (${kind})`, () => {
    let driver: SqlDriver;
    let logged: ReturnType<typeof spyOn<Logger, "error">>;
    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, { memory: true });
      logged = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    });
    afterEach(async () => {
      logged.mockRestore();
      await driver?.close();
    });

    test("goes on past a child that fails, and a repeat removes the one that is left without a hook run twice", async () => {
      const { post, postId, parts, failing, live, ran, ranOf } = await setupOf(driver);
      const failure = new Error("this part is held");
      failing.set(`pre removalPart ${parts[2]}`, () => {
        throw failure;
      });
      expect(await errorOf(post.__remove(postId))).toBe(failure);
      expect(await live()).toEqual({ ...nothing, parts: ["p2"], notes: ["note of p2"] });
      expect(logged).not.toHaveBeenCalled();

      failing.clear();
      expect(await errorOf(post.__remove(postId))).toBeInstanceOf(NoDocumentError);
      expect(await live()).toEqual(nothing);
      const before = ran.length;
      expect(await errorOf(post.__remove(postId))).toBeInstanceOf(NoDocumentError);
      expect(ran).toHaveLength(before);
      expect([ranOf("pre", "removalPost"), ranOf("post", "removalPost")]).toEqual([1, 1]);
      expect([ranOf("post", "removalPart"), ranOf("post", "removalNote"), ranOf("post", "removalCover")]).toEqual([
        4, 4, 2,
      ]);
    });

    test("a _postRemove that throws leaves nothing behind", async () => {
      const { post, postId, failing, live, ranOf } = await setupOf(driver);
      const failure = new Error("the storage is away");
      failing.set("post removalPost post", () => {
        throw failure;
      });
      expect(await errorOf(post.__remove(postId))).toBe(failure);
      expect(await live()).toEqual(nothing);
      expect(ranOf("post", "removalPart")).toBe(4);
    });

    test("throws the first of two failures and logs the other with its model and id", async () => {
      const { post, postId, parts, failing, live } = await setupOf(driver);
      for (const at of [1, 3])
        failing.set(`pre removalPart ${parts[at]}`, () => {
          throw new Error(`part ${at} is held`);
        });
      const thrown = (await errorOf(post.__remove(postId))) as Error;
      const other = thrown.message === "part 1 is held" ? 3 : 1;
      expect(thrown.message).toBe(`part ${other === 3 ? 1 : 3} is held`);
      expect(logged.mock.calls.map(([line]) => String(line))).toEqual([
        `Removing removalPart:${parts[other]} failed as well: part ${other} is held`,
      ]);
      expect((await live()).parts).toEqual(["p1", "p3"]);
    });

    test("in a transaction the first failure ends it, and every row is live again", async () => {
      const { post, postId, parts, failing, live, ranOf } = await setupOf(driver);
      failing.set(`pre removalPart ${parts[2]}`, async () => {
        await driver.database.getConnection().prepare("SELECT 1 FROM no_such_table").get();
      });
      await expect(driver.database.transaction(async () => await post.__remove(postId))).rejects.toThrow(
        /no_such_table/,
      );
      expect(await live()).toEqual(everything);
      expect(ranOf("pre", "removalPart")).toBeLessThan(4);
      failing.clear();
      await driver.database.transaction(async () => await post.__remove(postId));
      expect(await live()).toEqual(nothing);
    });

    test("a removal a server stopped in is finished by the next call, also below a row that was already gone", async () => {
      const { post, part, postId, parts, live, ranOf } = await setupOf(driver);
      await post.__databaseModel.__remove(postId);
      await part.__databaseModel.__remove(String(parts[1]));
      expect((await live()).notes).toHaveLength(4);

      expect(await errorOf(post.__remove(postId))).toBeInstanceOf(NoDocumentError);
      expect(await live()).toEqual(nothing);
      expect([ranOf("post", "removalPost"), ranOf("post", "removalPart"), ranOf("post", "removalNote")]).toEqual([
        0, 3, 4,
      ]);
    });

    test("a repeat looks below all removed rows of a page at once, not below each on its own", async () => {
      const { post, note, postId, live } = await setupOf(driver);
      await post.__remove(postId);
      const looked = spyOn(note.__databaseModel.__model, "find");
      expect(await errorOf(post.__remove(postId))).toBeInstanceOf(NoDocumentError);
      // The notes of all four parts, then the notes over those four.
      expect(looked).toHaveBeenCalledTimes(2);
      expect(await live()).toEqual(nothing);
    });

    test("a repeat also reaches what is left below a gone row whose own owner it removes only now", async () => {
      const { post, note, postId, parts, failing, live } = await setupOf(driver);
      const [{ id: over } = { id: "" }] = await note.__databaseModel.__list({ part: parts[1] });
      await note.__databaseModel.__create({ name: "answer", part: "0123456789abcdef01234567", over });
      await note.__databaseModel.__remove(over);
      failing.set(`pre removalPart ${parts[1]}`, () => {
        throw new Error("held");
      });
      expect(await errorOf(post.__remove(postId))).toMatchObject({ message: "held" });
      expect(await live()).toEqual({ ...nothing, parts: ["p1"], notes: ["answer"] });

      failing.clear();
      expect(await errorOf(post.__remove(postId))).toBeInstanceOf(NoDocumentError);
      expect(await live()).toEqual(nothing);
    });

    test("a repeat while the first call is at work leaves the work to it", async () => {
      const { post, postId, parts, failing, live, ranOf } = await setupOf(driver);
      const repeats: unknown[] = [];
      for (const part of parts)
        failing.set(`pre removalPart ${part}`, async () => {
          if (!repeats.length) repeats.push(await errorOf(outside(postId)));
        });
      // Bound here, as another request would call it: outside the running cascade.
      const outside = AsyncLocalStorage.bind((id: string) => post.__remove(id));
      await post.__remove(postId);
      expect(repeats).toEqual([expect.any(NoDocumentError)]);
      expect(await live()).toEqual(nothing);
      expect([ranOf("pre", "removalPost"), ranOf("pre", "removalPart"), ranOf("post", "removalPart")]).toEqual([
        1, 4, 4,
      ]);
    });

    test("goes past a full page of children that will not go", async () => {
      const { post, part, postId, parts, failing, live } = await setupOf(driver);
      const held = new Set(parts);
      for (let at = 0; at < 246; at += 1) {
        const { id } = await part.__databaseModel.__create({ name: `more ${at}`, post: postId });
        if (at >= 30) held.add(id);
      }
      for (const id of held)
        failing.set(`pre removalPart ${id}`, () => {
          throw new Error("held");
        });
      expect(((await errorOf(post.__remove(postId))) as Error).message).toBe("held");
      expect((await live()).parts).toHaveLength(held.size);
      expect(held.size).toBeGreaterThan(200);
      failing.clear();
      await errorOf(post.__remove(postId));
      expect(await live()).toEqual(nothing);
    });

    test("a removal by query runs no hook and leaves what its rows own, in batches as in one statement", async () => {
      const { part, live, ran } = await setupOf(driver);
      expect((await part.__removeMany({ name: "p0" })).modifiedCount).toBe(1);
      expect((await part.__removeMany({ name: "p1" }, { batches: true })).modifiedCount).toBe(1);
      expect(await live()).toEqual({ ...everything, parts: ["p2", "p3"] });
      expect(ran).toEqual([]);
    });

    test("several removed by id go with what each owns, a row and one it owns named together once each", async () => {
      const { part, note, parts, live, ran, ranOf } = await setupOf(driver);
      const [p0 = "", p1 = "", p2 = ""] = parts;
      const top = await note.__databaseModel.__create({ name: "top", part: p2 });
      const under = await note.__databaseModel.__create({ name: "under", part: p2, over: top.id });
      expect((await note.__removeByIds([top.id, under.id])).map(({ name }) => name)).toEqual(["top", "under"]);
      expect([ranOf("pre", "removalNote"), ranOf("post", "removalNote")]).toEqual([2, 2]);
      ran.length = 0;
      expect((await part.__removeByIds([p1, p0, p1])).map(({ name }) => name)).toEqual(["p1", "p0"]);
      expect(await live()).toEqual({ ...everything, parts: ["p2", "p3"], notes: ["note of p2", "note of p3"] });
      expect(ran.slice(0, 4)).toEqual([
        `pre removalPart ${p1}`,
        `pre removalPart ${p0}`,
        "post removalPart p1",
        "post removalPart p0",
      ]);
      expect([ranOf("pre", "removalNote"), ranOf("post", "removalNote")]).toEqual([2, 2]);
      expect(await part.__removeByIds([])).toEqual([]);
    });

    test("a hook that removes one of several again leaves what that one owns to the removal at work", async () => {
      const { part, parts, failing, live, ran, ranOf } = await setupOf(driver);
      const [p0 = "", p1 = ""] = parts;
      const again: unknown[] = [];
      failing.set("post removalPart p0", async () => again.push(await errorOf(part.__remove(p0))));
      await part.__removeByIds([p0, p1]);
      expect(again).toEqual([expect.any(NoDocumentError)]);
      expect(ran.slice(0, 4)).toEqual([
        `pre removalPart ${p0}`,
        `pre removalPart ${p1}`,
        "post removalPart p0",
        "post removalPart p1",
      ]);
      expect(ranOf("post", "removalNote")).toBe(2);
      expect((await live()).notes).toEqual(["note of p2", "note of p3"]);
    });

    test("several removed by id are all live again when one is gone, a hook throws or a cascade does", async () => {
      const { part, note, parts, failing, live } = await setupOf(driver);
      const [p0 = "", p1 = "", p2 = "", p3 = ""] = parts;
      await note.__remove(String((await note.__databaseModel.__list({ part: p3 })).at(0)?.id));
      await part.__remove(p3);
      const left = { ...everything, parts: ["p0", "p1", "p2"], notes: ["note of p0", "note of p1", "note of p2"] };
      const refusal = (await errorOf(part.__removeByIds([p0, p3, p1]))) as NoDocumentError;
      expect(refusal.lookup).toEqual({ refName: "removalPart", id: p3 });
      expect(await live()).toEqual(left);
      const failure = new Error("held");
      for (const at of ["post removalPart p2", "post removalNote note of p1"]) {
        failing.clear();
        failing.set(at, () => {
          throw failure;
        });
        expect(await errorOf(part.__removeByIds([p0, p1, p2]))).toBe(failure);
        expect(await live()).toEqual(left);
      }
      failing.clear();
      await part.__removeByIds([p0, p1, p2]);
      expect(await live()).toEqual({ ...everything, parts: [], notes: [] });
    });

    test("a document that never was, and one that owns nothing, answer as before", async () => {
      const { post, cover, ran } = await setupOf(driver);
      const [{ id } = { id: "" }] = await cover.__databaseModel.__list();
      expect((await cover.__remove(id)).id).toBe(id);
      expect(await errorOf(cover.__remove(id))).toBeInstanceOf(NoDocumentError);
      const before = ran.length;
      const missing = (await errorOf(post.__remove("0123456789abcdef01234567"))) as NoDocumentError;
      expect(missing.lookup).toEqual({ refName: "removalPost", id: "0123456789abcdef01234567" });
      expect(ran.length).toBe(before + 1);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a removal that fails halfway")) describeDriver(kind);
