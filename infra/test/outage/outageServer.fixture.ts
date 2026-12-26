import { appendFileSync } from "node:fs";
import type { BackendEnv } from "akanjs/base";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { type AkanJob, type AkanJobOptions, CacheAdaptorRole, serve, ServiceModel } from "akanjs/service";
import { endpoint, internal, Public, serverSignal, slice } from "akanjs/signal";
import { AkanLib, AkanOption, AkanServer } from "../../../pkgs/akanjs/server";
import { DatabaseSignal } from "../../../pkgs/akanjs/signal/signalRegistry";

// Loaded by every replica of the app an outage is tried on; `OutageApp` sets these.
const log = process.env.OUTAGE_LOG ?? "";
const say = (line: string) => appendFileSync(log, `${Date.now()} ${process.pid} ${line}\n`);

const NoteInput = via((f) => ({ title: f(String), shelf: f(String), count: f(Int, { default: 0 }) }));
const NoteObject = via(NoteInput, () => ({}));
const NoteLight = via(NoteObject, ["title", "shelf", "count"] as const, () => ({}));
const NoteFull = via(NoteObject, NoteLight, () => ({}));
const NoteInsight = via(NoteFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
const noteConstant = ConstantRegistry.buildModel(
  "outageNote",
  NoteInput,
  NoteObject,
  NoteFull,
  NoteLight,
  NoteInsight,
  { NoteInput, NoteObject, NoteFull, NoteLight, NoteInsight },
);

class NoteFilter extends from(NoteFull, (filter) => ({
  query: {
    onShelf: filter()
      .arg("shelf", String)
      .query((shelf) => ({ shelf })),
  },
  sort: {},
})) {}
class NoteDoc extends by(NoteFull) {}
class NoteModel extends into(NoteDoc, NoteFilter, noteConstant, () => ({})) {}
const noteDatabase = DatabaseRegistry.buildModel(
  "outageNote",
  NoteInput as unknown as DatabaseCls<InstanceType<typeof NoteInput>>,
  NoteDoc,
  NoteModel,
  NoteObject,
  NoteInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NoteFilter,
);

interface NoteSends {
  fileNote: (title: string, workMs: number, option: AkanJobOptions) => Promise<AkanJob>;
  heardOutage: (room: string, text: string) => void;
}
class NoteService extends serve(noteDatabase, ({ plug, signal }) => ({
  cache: plug(CacheAdaptorRole),
  outageNoteSignal: signal<NoteSends>(),
})) {
  async add(title: string, shelf: string) {
    return await this.createOutageNote({ title, shelf, count: 0 });
  }
  async bump(id: string) {
    return await this.changeOutageNote(id, (note) => note.set({ count: note.count + 1 }));
  }
  async addPair(title: string, shelf: string, pauseMs: number) {
    return await this.transaction(async () => {
      await this.add(`${title}:1`, shelf);
      await Bun.sleep(pauseMs);
      await this.add(`${title}:2`, shelf);
      return true;
    });
  }
}
const noteServiceModel = ServiceModel.fromModel(NoteService, noteConstant, noteDatabase);
const notesOf = (self: unknown) => (self as { outageNoteService: NoteService }).outageNoteService;

class NoteInternal extends internal(noteServiceModel, (builder) => ({
  fileNote: builder
    .process(Boolean, { onFailed: (job, error) => say(`failed ${job.id} ${String(error)}`) })
    .msg("title", String)
    .msg("workMs", Int)
    .exec(async function (title, workMs, job) {
      say(`run ${title} ${job.attemptsMade}`);
      await Bun.sleep(workMs);
      await notesOf(this).add(title, "jobs");
      say(`done ${title}`);
      return true;
    }),
  everySecond: builder.interval(1_000).exec(() => say("interval")),
  everyMinute: builder.cron("* * * * *").exec(() => say("cron")),
})) {}

class NoteEndpoint extends endpoint(noteServiceModel, (builder) => ({
  pingOutage: builder.query(String, { guards: [Public] }).exec(() => "pong"),
  cachedOutage: builder
    .query(String, { guards: [Public], cache: 600_000 })
    .param("name", String)
    .exec(() => crypto.randomUUID()),
  limitedOutage: builder
    .query(String, { guards: [Public], rateLimit: { calls: 5, windowMs: 600_000 } })
    .exec(() => "in"),
  addNoteOnce: builder
    .mutation(ID, { guards: [Public] })
    .body("title", String)
    .body("workMs", Int)
    .exec(async function (title, workMs) {
      const { id } = await notesOf(this).add(title, "once");
      await Bun.sleep(workMs);
      return id;
    }),
  bumpNote: builder
    .mutation(Int, { guards: [Public] })
    .param("id", ID)
    .exec(async function (id) {
      return (await notesOf(this).bump(id)).count;
    }),
  addNotePair: builder
    .mutation(Boolean, { guards: [Public] })
    .body("title", String)
    .body("pauseMs", Int)
    .exec(async function (title, pauseMs) {
      return await notesOf(this).addPair(title, "pairs", pauseMs);
    }),
  keepNote: builder
    .mutation(Boolean, { guards: [Public] })
    .body("key", String)
    .body("value", String)
    .exec(async function (key, value) {
      await notesOf(this).cache.set("outage", key, value);
      return true;
    }),
  keptNote: builder
    .query(String, { guards: [Public], nullable: true })
    .param("key", String)
    .exec(async function (key) {
      return (await notesOf(this).cache.get<string>("outage", key)) ?? null;
    }),
  queueNote: builder
    .mutation(String, { guards: [Public] })
    .body("title", String)
    .body("workMs", Int)
    .body("attempts", Int)
    .exec(async function (title, workMs, attempts) {
      return String((await notesOf(this).outageNoteSignal.fileNote(title, workMs, { attempts })).id);
    }),
  heardOutage: builder
    .pubsub(String, { guards: [Public] })
    .room("room", String)
    .exec(() => undefined),
  tellOutage: builder
    .mutation(Boolean, { guards: [Public] })
    .body("room", String)
    .body("text", String)
    .exec(function (room, text) {
      notesOf(this).outageNoteSignal.heardOutage(room, text);
      return true;
    }),
})) {}
class NoteSlice extends slice(noteServiceModel, { guards: { root: Public, get: Public, cru: Public } }, (init) => ({
  onShelf: init({ guards: [Public] })
    .param("shelf", String)
    .live()
    .exec(function (shelf) {
      return notesOf(this).queryOnShelf(shelf);
    }),
})) {}
class NoteServerSignal extends serverSignal(NoteEndpoint, NoteInternal) {}

export const server = new AkanServer(
  "outageTest",
  JSON.parse(process.env.OUTAGE_ENV ?? "{}") as BackendEnv,
  "all",
  new AkanLib("outageTest", {
    databases: [
      {
        constant: noteConstant,
        database: noteDatabase,
        service: noteServiceModel,
        signal: new DatabaseSignal(NoteInternal, NoteEndpoint, NoteSlice, NoteServerSignal),
      },
    ],
    services: [],
    scalars: [],
    option: new AkanOption(),
  }),
);
