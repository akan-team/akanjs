import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { installMockHost } from "@akanjs/native/core/testing";
import { Int, resetEnvCache, SLICE_META, STATE_DERIVED_META } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { pass } from "../test/fakeClock.fixture";
import { until } from "../test/until";
import { type DraftRecord, DraftStore } from "./draftStore";
import { PageLeave } from "./pageLeave";
import { store } from "./store";
import { MemoryStorage, setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

let refs = 0;
const NoteInput = via((f) => ({
  title: f(String),
  memo: f(String).optional(),
  count: f(Int, { default: 0 }),
  token: f.secret(String).optional(),
  ref: f(String, { default: () => `ref-${(refs += 1)}` }),
}));
const NoteObject = via(NoteInput, () => ({}));
const NoteLight = via(NoteObject, ["title"] as const, () => ({}));
const NoteFull = via(NoteObject, NoteLight, () => ({}));
const NoteInsight = via(NoteFull, (f) => ({ count: f(Int, { default: 0 }) }));
const noteConstant = ConstantRegistry.buildModel("draftNote", NoteInput, NoteObject, NoteFull, NoteLight, NoteInsight, {
  NoteInput,
  NoteObject,
  NoteFull,
  NoteLight,
  NoteInsight,
});

const NOTE_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
let serverUpdatedAt = new Date("2026-01-01T00:00:00.000Z");
let serverTitle = "from server";
let serverMemo: string | null = null;

const makeSignal = () => {
  const calls: Record<string, ReturnType<typeof mock>> = {
    createDraftNote: mock(async (data: Record<string, unknown>) => new NoteFull({ id: NOTE_ID, ...data })),
    updateDraftNote: mock(async (id: string, data: Record<string, unknown>) => new NoteFull({ id, ...data })),
    draftNote: mock(
      async (id: string) =>
        new NoteFull({ id, title: serverTitle, memo: serverMemo, updatedAt: serverUpdatedAt } as never),
    ),
    draftNoteList: mock(async () => []),
    draftNoteInsight: mock(async () => new NoteInsight({ count: 0 })),
  };
  const fetch = new Proxy(calls, {
    get(target, key: string) {
      target[key] ??= mock(async () => null);
      return target[key];
    },
  });
  const serializedSignal: SerializedSignal = { prefix: "draftNote", endpoint: {}, slice: { "": { args: [] } } };
  return {
    refName: "draftNote",
    _slice: { [SLICE_META]: {} },
    cnst: noteConstant,
    fetch,
    serializedSignal,
    slices: [],
    calls,
  } as unknown as ClientSignal<"draftNote"> & { calls: typeof calls };
};

let storage: MemoryStorage;
let rootIndex = 0;

const makeInstance = (signal = makeSignal()) => {
  class NoteStore extends store(signal, () => ({})) {}
  StoreRegistry.register(NoteStore);
  rootIndex += 1;
  return new StoreInstance(StoreRegistry.merge(`draftRoot${rootIndex}`, NoteStore)) as unknown as {
    get: () => Record<string, any>;
    do: Record<string, (...args: any[]) => any>;
    flushDrafts: () => void;
    hasChangedForm: () => boolean;
  };
};

/** Draft records only — `akan.draft-identity.<app>` shares the storage and is deliberately not one. */
const draftCount = () =>
  [...Array(storage.length).keys()].filter((index) => storage.key(index)?.startsWith("akan.draft.")).length;

/** The store fires its draft read with `void`; two macrotasks is well past it. */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  setTestEnv("drafttest");
  resetEnvCache();
  serverUpdatedAt = new Date("2026-01-01T00:00:00.000Z");
  serverTitle = "from server";
  serverMemo = null;
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: storage,
      location: { pathname: "/notes", protocol: "http:", host: "localhost" },
      addEventListener: () => undefined,
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  Object.defineProperty(globalThis, "document", {
    value: { cookie: "", visibilityState: "visible", addEventListener: () => undefined },
    configurable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");
  Reflect.deleteProperty(globalThis, "document");
  resetEnvCache();
});

describe("form draft lifecycle", () => {
  test("saves a new form under its scope and restores it on the next open", async () => {
    const first = makeInstance();
    first.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    first.do.setTitleOnDraftNote("half typed");
    first.flushDrafts();
    await settle();

    const second = makeInstance();
    second.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("half typed");
    expect(second.get().draftNoteFormDraft.appliedAt).toBeInstanceOf(Date);
  });

  describe("of a model with a default that each new form asks anew", () => {
    const open = (instance: ReturnType<typeof makeInstance>) =>
      instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    const type = async (instance: ReturnType<typeof makeInstance>, title: string) => {
      instance.do.setTitleOnDraftNote(title);
      instance.flushDrafts();
      await settle();
    };
    const formOf = (instance: ReturnType<typeof makeInstance>) => instance.get().draftNoteForm;

    test("takes no blank form for a changed one", async () => {
      const instance = makeInstance();
      const seen = new Set<string>();
      const send = async () => {
        instance.do.newDraftNote({ title: "sent" }, { draftScope: "new:scope-b" });
        await instance.do.createDraftNoteInForm();
        expect(formOf(instance).title).toBe("");
      };
      const blanks = [open, open, () => instance.do.resetDraftNote(), open, send];
      for (const begin of blanks) {
        await begin(instance);
        await settle();
        instance.flushDrafts();
        await settle();
        expect([instance.hasChangedForm(), draftCount(), seen.has(formOf(instance).ref)]).toEqual([false, 0, false]);
        seen.add(formOf(instance).ref);
      }
    });

    test("brings a draft back whole, and drops it once that is cleared again", async () => {
      const instance = makeInstance();
      open(instance);
      const { ref } = formOf(instance);
      await type(instance, "half typed");
      for (const title of ["typed on", ""]) {
        open(instance);
        expect(formOf(instance).ref).not.toBe(ref);
        await settle();
        expect(formOf(instance)).toMatchObject({ ref, title: expect.stringMatching(/typed/) });
        await type(instance, title);
        expect(draftCount()).toBe(title ? 1 : 0);
      }
    });

    test("drops it as well after a save of it failed", async () => {
      const signal = makeSignal();
      const instance = makeInstance(signal);
      open(instance);
      await type(instance, "half typed");
      open(instance);
      await settle();
      signal.calls.createDraftNote.mockImplementationOnce(async () => {
        throw new RangeError("not today");
      });
      await expect(instance.do.createDraftNoteInForm()).rejects.toThrow("not today");
      await settle();
      expect(draftCount()).toBe(1);
      open(instance);
      await settle();
      expect(formOf(instance).title).toBe("half typed");
      await type(instance, "");
      expect(draftCount()).toBe(0);
    });

    test("measures what is typed after a discard by the form on screen", async () => {
      const instance = makeInstance();
      open(instance);
      await type(instance, "half typed");
      open(instance);
      const { ref } = formOf(instance);
      await settle();
      await instance.do.discardDraftNoteFormDraft();
      await settle();
      expect(formOf(instance)).toMatchObject({ ref, title: "" });
      await type(instance, "typed anew");
      open(instance);
      await settle();
      expect(formOf(instance)).toMatchObject({ ref, title: "typed anew" });
      await type(instance, "");
      expect(draftCount()).toBe(0);
    });
  });

  test("does not restore into a different scope", async () => {
    const first = makeInstance();
    first.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    first.do.setTitleOnDraftNote("belongs to a");
    first.flushDrafts();
    await settle();

    const second = makeInstance();
    second.do.newDraftNote({}, { draftScope: "new:scope-b" });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("");
    expect(second.get().draftNoteFormDraft.appliedAt).toBeNull();
  });

  test("writes a pending draft when the native shell goes to the background", async () => {
    const host = installMockHost({ platform: "ios", plugins: { "app-state": { events: ["change"] } } });
    try {
      // The app state is listened to through a dynamic import, which can take longer than a draft is held back.
      PageLeave.on(() => undefined);
      await until(() => host.subscriptions("app-state", "change") > 0);
      const instance = makeInstance();
      instance.do.newDraftNote({}, { draftScope: "new:scope-bg" });
      await settle();
      jest.useFakeTimers();
      instance.do.setTitleOnDraftNote("typed before the app left");
      await pass(0);
      expect(draftCount()).toBe(0);

      host.emit("app-state", "change", { state: "inactive" });
      await pass(0);
      expect(draftCount()).toBe(0);
      host.emit("app-state", "change", { state: "background" });
      await pass(0);
      expect(draftCount()).toBe(1);
    } finally {
      jest.useRealTimers();
      host.uninstall();
    }
  });

  test("saves nothing when no scope is armed", async () => {
    const instance = makeInstance();
    instance.do.newDraftNote({});
    await settle();
    instance.do.setTitleOnDraftNote("unsaved");
    instance.flushDrafts();
    await settle();
    expect(instance.get().draftNoteFormDraft).toBeNull();
    expect(draftCount()).toBe(0);
  });

  test("drops the record once the form is back where it opened", async () => {
    const instance = makeInstance();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    instance.do.setTitleOnDraftNote("typed");
    instance.flushDrafts();
    await settle();
    expect(draftCount()).toBe(1);

    instance.do.setTitleOnDraftNote("");
    instance.flushDrafts();
    await settle();
    expect(draftCount()).toBe(0);
  });

  test("never writes a secret field", async () => {
    const instance = makeInstance();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    instance.do.setTokenOnDraftNote("hunter2");
    instance.do.setTitleOnDraftNote("with a token");
    instance.flushDrafts();
    await settle();
    expect(storage.getItem(DraftStore.keyOf("draftNote", "new:scope-a"))).not.toContain("hunter2");
  });

  test("an edit whose record has not moved restores straight into the form", async () => {
    const first = makeInstance();
    await first.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    first.do.setTitleOnDraftNote("my unsaved edit");
    first.flushDrafts();
    await settle();

    const second = makeInstance();
    await second.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("my unsaved edit");
    expect(second.get().draftNoteFormDraft.pending).toBeNull();
  });

  test("an edit whose record has moved leaves the draft pending and never overwrites the server value", async () => {
    const first = makeInstance();
    await first.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    first.do.setTitleOnDraftNote("my unsaved edit");
    first.flushDrafts();
    await settle();

    serverUpdatedAt = new Date("2026-02-02T00:00:00.000Z");
    const second = makeInstance();
    await second.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("from server");
    expect(second.get().draftNoteFormDraft.pending.form.title).toBe("my unsaved edit");

    second.do.restoreDraftNoteFormDraft();
    expect(second.get().draftNoteForm.title).toBe("my unsaved edit");
    expect(second.get().draftNoteFormDraft.pending).toBeNull();
    expect(second.get().draftNoteFormDraft.appliedAt).toBeInstanceOf(Date);
  });

  test("a draft made on an older version brings back only what its person changed", async () => {
    const first = makeInstance();
    await first.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    first.do.setTitleOnDraftNote("my unsaved edit");
    first.flushDrafts();
    await settle();

    serverMemo = "written by another";
    serverUpdatedAt = new Date("2026-02-02T00:00:00.000Z");
    const signal = makeSignal();
    const second = makeInstance(signal);
    await second.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    second.do.restoreDraftNoteFormDraft();
    expect(second.get().draftNoteForm).toMatchObject({ title: "my unsaved edit", memo: "written by another" });
    await second.do.submitDraftNote();
    expect(signal.calls.updateDraftNote?.mock.calls[0]?.[2]).toEqual({ changed: ["title"] });
  });

  test("a draft kept by an earlier release, which names no field, comes back whole", async () => {
    serverMemo = "written by another";
    storage.setItem(
      DraftStore.keyOf("draftNote", DraftStore.editScope(NOTE_ID)),
      JSON.stringify({
        v: 1,
        savedAt: new Date().toISOString(),
        baseUpdatedAt: serverUpdatedAt.toISOString(),
        form: { id: NOTE_ID, title: "my unsaved edit", memo: "as it was", count: 0 },
      }),
    );
    const instance = makeInstance();
    await instance.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    expect(instance.get().draftNoteForm).toMatchObject({ title: "my unsaved edit", memo: "as it was" });
  });

  test("drops a draft the record has caught up with instead of offering it back", async () => {
    const first = makeInstance();
    await first.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    first.do.setTitleOnDraftNote("autosaved");
    first.flushDrafts();
    await settle();
    expect(draftCount()).toBe(1);

    serverTitle = "autosaved";
    serverUpdatedAt = new Date("2026-02-02T00:00:00.000Z");
    const second = makeInstance();
    await second.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("autosaved");
    expect(second.get().draftNoteFormDraft.pending).toBeNull();
    expect(second.get().draftNoteFormDraft.appliedAt).toBeNull();
    expect(draftCount()).toBe(0);
  });

  test("drops a draft holding another record's form instead of opening that record", async () => {
    storage.setItem(
      DraftStore.keyOf("draftNote", DraftStore.editScope(NOTE_ID)),
      JSON.stringify({
        v: 1,
        savedAt: new Date().toISOString(),
        baseUpdatedAt: serverUpdatedAt.toISOString(),
        form: { id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "another note", count: 0 },
      }),
    );
    const instance = makeInstance();
    await instance.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    expect(instance.get().draftNoteForm).toMatchObject({ id: NOTE_ID, title: "from server" });
    expect(instance.get().draftNoteFormDraft).toMatchObject({ pending: null, appliedAt: null });
    expect(draftCount()).toBe(0);
  });

  test("discarding an applied draft puts back the form the editor opened with", async () => {
    const first = makeInstance();
    first.do.newDraftNote({ title: "seeded" }, { draftScope: "new:scope-a" });
    await settle();
    first.do.setTitleOnDraftNote("typed over the seed");
    first.flushDrafts();
    await settle();

    const second = makeInstance();
    second.do.newDraftNote({ title: "seeded" }, { draftScope: "new:scope-a" });
    await settle();
    expect(second.get().draftNoteForm.title).toBe("typed over the seed");

    second.do.discardDraftNoteFormDraft();
    expect(second.get().draftNoteForm.title).toBe("seeded");
    expect(second.get().draftNoteFormDraft.appliedAt).toBeNull();
    expect(draftCount()).toBe(0);
  });

  test("a successful submit clears the record and disarms saving", async () => {
    const instance = makeInstance();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    instance.do.setTitleOnDraftNote("about to submit");
    instance.flushDrafts();
    await settle();
    expect(draftCount()).toBe(1);

    await instance.do.submitDraftNote();
    await settle();
    expect(draftCount()).toBe(0);
    expect(instance.get().draftNoteFormDraft).toBeNull();
  });

  test("resetting clears the record too", async () => {
    const instance = makeInstance();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    instance.do.setTitleOnDraftNote("abandoned");
    instance.flushDrafts();
    await settle();

    instance.do.resetDraftNote();
    await settle();
    expect(draftCount()).toBe(0);
    expect(instance.get().draftNoteFormDraft).toBeNull();
  });
});

describe("a form save that another open overtakes", () => {
  const OTHER_ID = "bbbbbbbbbbbbbbbbbbbbbbbb";
  const deferred = () => {
    const pending: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
    const call = mock((..._args: unknown[]) => new Promise((resolve, reject) => pending.push({ resolve, reject })));
    return {
      call,
      answer: (value: unknown) => pending.at(-1)?.resolve(value),
      refuse: (error: Error) => pending.at(-1)?.reject(error),
    };
  };
  const recordTitle = () =>
    (JSON.parse(storage.getItem(DraftStore.keyOf("draftNote", "new:scope-a")) ?? "null") as DraftRecord | null)?.form
      .title;
  const typedNew = async (instance: ReturnType<typeof makeInstance>) => {
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    const blankTitle = instance.get().draftNoteForm.title as string;
    instance.do.setTitleOnDraftNote("about to submit");
    return blankTitle;
  };

  test("create<Model>InForm still resets the form and drops its draft when a view<Model> opened during the save", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    const blankTitle = await typedNew(instance);
    instance.flushDrafts();
    await settle();

    const creating = instance.do.createDraftNoteInForm();
    expect(recordTitle()).toBe("about to submit");
    await instance.do.viewDraftNote(OTHER_ID);
    create.answer(new NoteFull({ id: NOTE_ID, title: "about to submit" } as never));
    await creating;
    await settle();
    expect(instance.get()).toMatchObject({
      draftNoteForm: { title: blankTitle },
      draftNoteFormDraft: null,
      draftNoteModal: "view",
      draftNote: { id: OTHER_ID },
    });
    expect(draftCount()).toBe(0);
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(instance.get().draftNoteForm.title).toBe(blankTitle);
  });

  test("a new<Model> in the same scope during create<Model>InForm opens blank, though the record holds the form being saved", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    const blankTitle = await typedNew(instance);

    const creating = instance.do.createDraftNoteInForm();
    instance.flushDrafts();
    expect(recordTitle()).toBe("about to submit");
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(instance.get().draftNoteForm.title).toBe(blankTitle);
    create.answer(new NoteFull({ id: NOTE_ID, title: "about to submit" } as never));
    await creating;
    await settle();
    expect(instance.get().draftNoteForm.title).toBe(blankTitle);
    expect(instance.get().draftNoteFormDraft).not.toBeNull();
    expect(draftCount()).toBe(0);
  });

  test("update<Model>InForm still resets the form when a view<Model> opened during the save", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const update = deferred();
    signal.calls.updateDraftNote = update.call;
    await instance.do.editDraftNote(NOTE_ID, { draftScope: DraftStore.editScope(NOTE_ID) });
    await settle();
    instance.do.setTitleOnDraftNote("edited");
    instance.flushDrafts();
    await settle();
    expect(draftCount()).toBe(1);

    const updating = instance.do.updateDraftNoteInForm();
    await instance.do.viewDraftNote(OTHER_ID);
    update.answer(new NoteFull({ id: NOTE_ID, title: "edited" } as never));
    await updating;
    await settle();
    expect(instance.get().draftNoteForm.id).not.toBe(NOTE_ID);
    expect(instance.get().draftNoteForm.title).not.toBe("edited");
    expect(instance.get()).toMatchObject({ draftNoteFormDraft: null, draftNote: { id: OTHER_ID } });
    expect(draftCount()).toBe(0);
  });

  test("the draft stays in storage while its save is in flight, so a reload during the save restores it", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    signal.calls.createDraftNote = deferred().call;
    await typedNew(instance);
    instance.flushDrafts();
    await settle();

    void instance.do.createDraftNoteInForm();
    await settle();
    expect(recordTitle()).toBe("about to submit");
    const reloaded = makeInstance();
    reloaded.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(reloaded.get().draftNoteForm.title).toBe("about to submit");
  });

  test("a debounce still pending at submit does not drop the draft once a blank form opens under its key mid-save", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    signal.calls.createDraftNote = deferred().call;
    await typedNew(instance);

    void instance.do.createDraftNoteInForm();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    instance.flushDrafts();
    await settle();
    expect(recordTitle()).toBe("about to submit");
    const reloaded = makeInstance();
    reloaded.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(reloaded.get().draftNoteForm.title).toBe("about to submit");
  });

  test("a successful save leaves a record that a form opened under its key meanwhile wrote", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    await typedNew(instance);
    instance.flushDrafts();
    await settle();

    const creating = instance.do.createDraftNoteInForm();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    instance.do.setTitleOnDraftNote("second");
    instance.flushDrafts();
    await settle();
    expect(recordTitle()).toBe("second");
    create.answer(new NoteFull({ id: NOTE_ID, title: "about to submit" } as never));
    await creating;
    await settle();
    expect(recordTitle()).toBe("second");
    expect(instance.get().draftNoteForm.title).toBe("second");
  });

  test("a successful save drops its own draft though the form holds an undefined value", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    const blankTitle = await typedNew(instance);
    instance.do.setMemoOnDraftNote(undefined);
    instance.flushDrafts();
    await settle();

    const creating = instance.do.createDraftNoteInForm();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    create.answer(new NoteFull({ id: NOTE_ID, title: "about to submit" } as never));
    await creating;
    await settle();
    expect(draftCount()).toBe(0);
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(instance.get().draftNoteForm.title).toBe(blankTitle);
  });

  test("a draft discarded during a save stays discarded when the save fails", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    await typedNew(instance);
    instance.flushDrafts();
    await settle();

    const creating = instance.do.createDraftNoteInForm();
    instance.do.discardDraftNoteFormDraft();
    expect(draftCount()).toBe(0);
    create.refuse(new Error("network gone"));
    await expect(creating).rejects.toThrow("network gone");
    await settle();
    expect(draftCount()).toBe(0);
  });

  test("a failed save keeps its draft for the next open, without refilling the form opened meanwhile", async () => {
    const signal = makeSignal();
    const instance = makeInstance(signal);
    const create = deferred();
    signal.calls.createDraftNote = create.call;
    const blankTitle = await typedNew(instance);
    instance.flushDrafts();
    await settle();

    const creating = instance.do.createDraftNoteInForm();
    instance.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    create.refuse(new Error("network gone"));
    await expect(creating).rejects.toThrow("network gone");
    await settle();
    expect(instance.get().draftNoteForm.title).toBe(blankTitle);
    expect(recordTitle()).toBe("about to submit");

    const next = makeInstance();
    next.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    expect(next.get().draftNoteForm.title).toBe("about to submit");
  });
});

describe("form draft write scheduling", () => {
  test("keeps the original savedAt when a draft is auto-applied rather than re-stamping it", async () => {
    const first = makeInstance();
    first.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    first.do.setTitleOnDraftNote("typed a while ago");
    first.flushDrafts();
    await settle();
    const savedAt = JSON.parse(storage.getItem(DraftStore.keyOf("draftNote", "new:scope-a")) ?? "{}").savedAt;

    const second = makeInstance();
    second.do.newDraftNote({}, { draftScope: "new:scope-a" });
    await settle();
    second.flushDrafts();
    await settle();
    expect(JSON.parse(storage.getItem(DraftStore.keyOf("draftNote", "new:scope-a")) ?? "{}").savedAt).toBe(savedAt);
  });
});

// An app store extending a lib store for the same model sends every lib entry through `StoreRegistry.merge` twice.
describe("a lib store extended by an app store", () => {
  test("merges when both are registered, and the model keeps one draft entry", () => {
    class LibExtStore extends store(makeSignal(), () => ({})) {}
    class AppExtStore extends store(makeSignal(), () => ({ appOnly: true }), LibExtStore) {}
    const root = StoreRegistry.merge("draftExtRoot", LibExtStore, AppExtStore);
    expect(Object.keys(root[STATE_DERIVED_META].drafts)).toEqual(["draftNoteForm"]);
    expect(root[STATE_DERIVED_META].drafts.draftNoteForm.draftKey).toBe("draftNoteFormDraft");
  });

  test("merges a lib store's persist and computed keys rather than calling them duplicates", () => {
    class LibPrefStore extends store(
      "draftPref" as const,
      ({ persist }) => ({ count: persist(Int, { default: 1 }) }),
      ({ computed }) => ({ label: computed(["count"], (count) => `count:${count}`) }),
    ) {}
    class AppPrefStore extends store("draftPref" as const, () => ({ appOnly: true }), LibPrefStore) {}
    const root = StoreRegistry.merge("draftPrefRoot", LibPrefStore, AppPrefStore);
    expect(root[STATE_DERIVED_META].persistSession.count.kind).toBe("persist");
    expect([...root[STATE_DERIVED_META].derivedKeys]).toEqual(["label"]);
  });

  test("still rejects two independent declarations of one state key", () => {
    class FirstOwnerStore extends store("draftOwnerA" as const, ({ persist }) => ({
      shared: persist(Int, { default: 1 }),
    })) {}
    class SecondOwnerStore extends store("draftOwnerB" as const, ({ persist }) => ({
      shared: persist(Int, { default: 2 }),
    })) {}
    expect(() => StoreRegistry.merge("draftOwnerRoot", FirstOwnerStore, SecondOwnerStore)).toThrow(
      "Duplicate state metadata key: shared",
    );
  });
});
