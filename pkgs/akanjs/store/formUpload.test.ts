import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { resetEnvCache, SLICE_META } from "akanjs/base";
import { Err, fileUploadContract, Logger } from "akanjs/common";
import { ConstantRegistry, type ProtoFile, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import { until } from "../test/until";
import { formUploadOf } from "./formUploadOf";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

const FileInput = via((f) => ({ url: f(String), status: f(String) }));
const FileObj = via(FileInput, () => ({}));
const LightFile = via(FileObj, ["url", "status"] as const, () => ({}));
const UpFile = via(FileObj, LightFile, () => ({}));
const FileInsight = via(UpFile, () => ({}));
ConstantRegistry.buildModel("upFile", FileInput, FileObj, UpFile, LightFile, FileInsight, {});

const PostInput = via((f) => ({
  title: f(String),
  image: f(UpFile).optional(),
  images: f([UpFile]),
  attachments: f([UpFile]).optional(),
}));
const PostObj = via(PostInput, () => ({}));
const LightPost = via(PostObj, ["title"] as const, () => ({}));
const Post = via(PostObj, LightPost, () => ({}));
const PostInsight = via(Post, () => ({}));
const postConstant = ConstantRegistry.buildModel("upPost", PostInput, PostObj, Post, LightPost, PostInsight, {});

interface Deferred {
  resolve: (files: ProtoFile[]) => void;
  reject: (error: Error) => void;
}
type State = { [key: string]: any };
interface Instance {
  get: () => State;
  set: (patch: State) => void;
  do: { [key: string]: (...args: any[]) => Promise<void> };
  subscribe: (listener: () => void) => () => void;
}

const fileOf = (id: string, status = "active") => ({ id, url: `/f/${id}`, status }) as unknown as ProtoFile;
const idsOf = (files: ProtoFile[] | null) => (files ?? []).map((file) => file.id);
const picked = [new File(["a"], "a.png")];
let rootIndex = 0;

const makeInstance = ({ appHandlers = {}, appEndpoints = {}, fileUpload = true as true | "each" } = {}) => {
  const uploads: Deferred[] = [];
  const reads: string[] = [];
  const policies: unknown[] = [];
  const fileStatus = new Map<string, string>();
  const reading: { hold: boolean; failures: number } = { hold: false, failures: 0 };
  const saving: { fails: boolean } = { fails: false };
  const saved: unknown[] = [];
  const postSets: unknown[] = [];
  const sent: unknown[] = [];
  const calls: string[][] = [];
  const handlers: { [key: string]: unknown } = {
    serializedSignal: { upFile: { endpoint: { addFiles: { fileUpload }, ...appEndpoints } } },
    instance: {
      handler: {
        [fileUploadContract.handlerKey]: (_name: string, fileList: File[], ...args: unknown[]) =>
          new Promise<ProtoFile[]>((resolve, reject) => {
            calls.push(Array.from(fileList, ({ name }) => name));
            sent.push(args);
            uploads.push({ resolve, reject });
          }),
      },
    },
    ...appHandlers,
    createUpPost: async (data: unknown) => {
      if (saving.fails) throw new Error("the server is restarting");
      saved.push(data);
      return { id: "saved", ...(data as object) };
    },
    updateUpPost: async (id: string, data: unknown) => {
      saved.push(data);
      return { id, ...(data as object) };
    },
    upFile: (id: string, policy: unknown) => {
      reads.push(id);
      policies.push(policy);
      if (reading.hold) return new Promise(() => undefined);
      if (reading.failures > 0) {
        reading.failures -= 1;
        return Promise.reject(new Error("the network blinked"));
      }
      return Promise.resolve(fileOf(id, fileStatus.get(id) ?? "active"));
    },
  };
  const fetch = new Proxy(handlers, { get: (target, key: string) => (target[key] ??= async () => null) });
  const signal = {
    refName: "upPost",
    _slice: { [SLICE_META]: {} },
    cnst: postConstant,
    fetch,
    serializedSignal: { prefix: "upPost", endpoint: {}, slice: { "": { args: [] } } },
    slices: [],
  } as unknown as ClientSignal<"upPost">;
  class UpPostStore extends store(signal, () => ({})) {
    _postSetImage(value: unknown) {
      postSets.push(value);
    }
  }
  StoreRegistry.register(UpPostStore);
  rootIndex += 1;
  const instance = new StoreInstance(StoreRegistry.merge(`uploadRoot${rootIndex}`, UpPostStore)) as unknown as Instance;
  void instance.do.newUpPost({ title: "x" });
  return {
    instance,
    sent,
    calls,
    uploads,
    reads,
    policies,
    fileStatus,
    reading,
    saving,
    saved,
    postSets,
    UpPostStore,
    state: () => instance.get(),
  };
};

beforeEach(() => {
  setTestEnv("uploadtest");
  resetEnvCache();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("upload<Field>On<Model> pending state", () => {
  test("uploads as its model", async () => {
    const { instance, uploads, sent } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    expect(sent).toEqual([["upPost", ""]]);
  });

  test("still uploads where an app endpoint is named `uploadFiles`, and never calls that endpoint", async () => {
    const appUploadFiles = jest.fn();
    const { instance, uploads, sent, state } = makeInstance({
      appHandlers: { uploadFiles: appUploadFiles },
      appEndpoints: { uploadFiles: {} },
    });
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    expect(sent).toEqual([["upPost", ""]]);
    expect(appUploadFiles).not.toHaveBeenCalled();
    expect(state().upPostForm.image.id).toBe("f1");
  });

  test("a field holds a ticket while its upload is in flight and is cleared when it lands", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    expect(state().upPostFormUploading.image).toHaveLength(1);
    expect(state().upPostFormUploading.images).toBeUndefined();
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    expect(state().upPostFormUploading).toEqual({});
    expect(state().upPostForm.image.id).toBe("f1");
  });

  test("a failed upload releases its ticket, even after the form moved to another record", async () => {
    const { instance, uploads, state } = makeInstance();
    const first = instance.do.uploadImagesOnUpPost(picked);
    uploads[0]?.reject(new Error("network"));
    await expect(first).rejects.toThrow("network");
    expect(state().upPostFormUploading).toEqual({});
    const second = instance.do.uploadImagesOnUpPost(picked);
    instance.do.writeOnUpPost("id", "other");
    uploads[1]?.reject(new Error("network"));
    await expect(second).rejects.toThrow("network");
    expect(state().upPostFormUploading).toEqual({});
    expect(state().upPostForm.images).toEqual([]);
  });

  test("a result for another record releases its ticket without writing", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImagesOnUpPost(picked);
    instance.do.writeOnUpPost("id", "other");
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostFormUploading).toEqual({});
    expect(state().upPostForm.images).toEqual([]);
  });

  test("check<Model>Submitable keeps submit disabled while an upload is in flight", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.checkUpPostSubmitable(false);
    expect(state().upPostSubmit.disabled).toBe(true);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    await instance.do.checkUpPostSubmitable(false);
    expect(state().upPostSubmit.disabled).toBeFalsy();
  });

  test("a subscriber never sees the field idle before the uploaded file is in the form", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    const seenWhenIdle: unknown[] = [];
    const unsubscribe = instance.subscribe(() => {
      if (!state().upPostFormUploading.image) seenWhenIdle.push(state().upPostForm.image?.id ?? null);
    });
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    unsubscribe();
    expect(seenWhenIdle[0]).toBe("f1");
  });
});

describe("upload<Field>On<Model> scoping", () => {
  test("setting a File field with nothing pending leaves the uploading state as it was", async () => {
    const { instance, state } = makeInstance();
    const before = state().upPostFormUploading;
    await instance.do.setImageOnUpPost(fileOf("mine"));
    expect(state().upPostFormUploading).toBe(before);
  });

  test("a result that lands after the form was reset is dropped", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.resetUpPost();
    expect(state().upPostFormUploading).toEqual({});
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.image).toBeNull();
  });

  test("a result that lands after the whole form was set is dropped, even with the same empty id", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.setUpPostForm({ ...state().upPostForm, title: "replacement" });
    expect(state().upPostFormUploading).toEqual({});
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.title).toBe("replacement");
    expect(state().upPostForm.image).toBeNull();
  });

  test("a result that lands after a new form was opened is dropped", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.newUpPost({ title: "second" });
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.image).toBeNull();
  });

  test("on a single field an older upload finishing last does not overwrite the newer pick", async () => {
    const { instance, uploads, state } = makeInstance();
    const first = instance.do.uploadImageOnUpPost(picked);
    const second = instance.do.uploadImageOnUpPost(picked);
    uploads[1]?.resolve([fileOf("newer")]);
    await second;
    uploads[0]?.resolve([fileOf("older")]);
    await first;
    expect(state().upPostForm.image.id).toBe("newer");
    expect(state().upPostFormUploading).toEqual({});
  });

  test("a write to another field keeps the upload in flight, which lands in the form", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.setTitleOnUpPost("x");
    expect(state().upPostFormUploading.image).toHaveLength(1);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    expect(state().upPostForm).toMatchObject({ title: "x", image: { id: "f1" } });
    expect(state().upPostFormUploading).toEqual({});
  });

  test("an explicit set of a single field wins over an upload still in flight", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.setImageOnUpPost(null);
    expect(state().upPostFormUploading).toEqual({});
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.image).toBeNull();
  });

  test("an explicit set of an array field keeps its uploads, which land in the new list", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImagesOnUpPost(picked);
    await instance.do.setImagesOnUpPost([fileOf("chosen")]);
    expect(state().upPostFormUploading.images).toHaveLength(1);
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(idsOf(state().upPostForm.images)).toEqual(["chosen", "late"]);
  });

  test("a nullable array cleared to null during an upload takes the result as its first item", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadAttachmentsOnUpPost(picked);
    await instance.do.setAttachmentsOnUpPost(null);
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(idsOf(state().upPostForm.attachments)).toEqual(["late"]);
  });

  test("an array field inserts into the list as it is when the upload lands", async () => {
    const { instance, uploads, state } = makeInstance();
    const a = instance.do.uploadImagesOnUpPost(picked);
    const b = instance.do.uploadImagesOnUpPost(picked);
    expect(state().upPostFormUploading.images).toHaveLength(2);
    await instance.do.addImagesOnUpPost(fileOf("added"));
    uploads[1]?.resolve([fileOf("b")]);
    await b;
    expect(state().upPostFormUploading.images).toHaveLength(1);
    uploads[0]?.resolve([fileOf("a")]);
    await a;
    expect(idsOf(state().upPostForm.images)).toEqual(["added", "b", "a"]);
    expect(state().upPostFormUploading).toEqual({});
  });
});

describe("upload<Field>On<Model> of several files", () => {
  const four = ["1.jpg", "2.jpg", "3.jpg", "4.jpg"].map((name) => new File(["a"], name));
  const lost = () => new Err("base.error.serverUnreachable", undefined, { statusCode: 503 });

  test("goes in one call to an endpoint marked `true`, and all of it is lost with the call", async () => {
    const { instance, uploads, calls, state } = makeInstance();
    const done = instance.do.uploadImagesOnUpPost(four);
    expect(calls).toEqual([["1.jpg", "2.jpg", "3.jpg", "4.jpg"]]);
    uploads[0]?.reject(lost());
    await expect(done).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    expect(state().upPostForm.images).toEqual([]);
  });

  test("goes file by file to one marked `each`, and lands at once in the order it was picked", async () => {
    const { instance, uploads, calls, postSets, state } = makeInstance({ fileUpload: "each" });
    await instance.do.setImagesOnUpPost([fileOf("before")]);
    const seen: string[][] = [];
    const unsubscribe = instance.subscribe(() => seen.push(idsOf(state().upPostForm.images)));
    const done = instance.do.uploadImagesOnUpPost(four, 0);
    expect(calls).toEqual([["1.jpg"], ["2.jpg"], ["3.jpg"]]);
    uploads[2]?.resolve([fileOf("f3")]);
    await until(() => uploads[3]);
    expect(state().upPostFormUploading.images).toHaveLength(1);
    for (const idx of [3, 1, 0]) uploads[idx]?.resolve([fileOf(`f${idx + 1}`)]);
    await done;
    unsubscribe();
    expect(seen.filter((ids, idx) => ids.join() !== seen[idx - 1]?.join())).toEqual([
      ["before"],
      ["f1", "f2", "f3", "f4", "before"],
    ]);
    expect(state().upPostFormUploading).toEqual({});
    expect(postSets).toEqual([]);
  });

  test("marked `each`, what arrived before the line dropped stays in the form, which can be saved", async () => {
    const { instance, uploads, calls, saved, state } = makeInstance({ fileUpload: "each" });
    const done = instance.do.uploadImagesOnUpPost(four);
    uploads[1]?.resolve([fileOf("f2")]);
    await until(() => uploads[3]);
    for (const idx of [0, 2, 3]) uploads[idx]?.reject(lost());
    await expect(done).rejects.toMatchObject({
      error: "base.error.filesLeftOut",
      data: { arrived: 1, total: 4, names: "1.jpg, 3.jpg, 4.jpg" },
    });
    expect(calls).toHaveLength(4);
    expect(idsOf(state().upPostForm.images)).toEqual(["f2"]);
    await instance.do.submitUpPost();
    expect(saved).toHaveLength(1);
  });

  test("marked `each`, nothing more of a pick is sent once its form is gone", async () => {
    const { instance, uploads, calls, state } = makeInstance({ fileUpload: "each" });
    const done = instance.do.uploadImagesOnUpPost(four);
    await instance.do.newUpPost({ title: "of the next person" });
    for (const upload of uploads) upload.resolve([fileOf("late")]);
    await done;
    expect(calls).toHaveLength(3);
    expect(state().upPostForm.images).toEqual([]);
  });
});

describe("_postSet<Field> after an upload", () => {
  test("runs with the written file once the result lands, and not for a dropped result", async () => {
    const { instance, uploads, postSets } = makeInstance();
    const first = instance.do.uploadImageOnUpPost(picked);
    const second = instance.do.uploadImageOnUpPost(picked);
    uploads[1]?.resolve([fileOf("newer")]);
    await second;
    uploads[0]?.resolve([fileOf("older")]);
    await first;
    expect(postSets.map((value) => (value as ProtoFile).id)).toEqual(["newer"]);
  });
});

describe("saving while an upload is in flight", () => {
  test("create<Model>InForm and a direct submit<Model> save nothing until the upload lands", async () => {
    const { instance, uploads, saved, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.createUpPostInForm();
    await instance.do.submitUpPost();
    expect(saved).toEqual([]);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    await instance.do.submitUpPost();
    expect(saved).toHaveLength(1);
    expect(state().upPostFormUploading).toEqual({});
  });

  test("update<Model>InForm saves nothing until the upload lands", async () => {
    const { instance, uploads, saved } = makeInstance();
    instance.do.writeOnUpPost("id", "aaaaaaaaaaaaaaaaaaaaaaaa");
    const done = instance.do.uploadImageOnUpPost(picked);
    await instance.do.updateUpPostInForm();
    expect(saved).toEqual([]);
    uploads[0]?.resolve([fileOf("f1")]);
    await done;
    await instance.do.updateUpPostInForm();
    expect(saved).toHaveLength(1);
  });
});

describe("whole-form sets outside the generated actions", () => {
  test("an edit shell hydrating the form drops the upload", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    const hydrated = { ...state().upPostForm, title: "from server" };
    instance.set({ upPost: hydrated, upPostForm: hydrated, upPostFormLoading: false, upPostModal: "edit" });
    expect(state().upPostFormUploading).toEqual({});
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.image).toBeNull();
  });

  test("restoring a draft drops the upload", async () => {
    const { instance, uploads, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    const form = { ...state().upPostForm, title: "from draft" };
    instance.set({
      upPostFormDraft: {
        key: "k",
        baseHash: "",
        baseUpdatedAt: null,
        pending: { savedAt: new Date(), form },
        appliedAt: null,
      },
    });
    expect(state().upPostFormUploading.image).toHaveLength(1);
    await instance.do.restoreUpPostFormDraft();
    expect(state().upPostFormUploading).toEqual({});
    uploads[0]?.resolve([fileOf("late")]);
    await done;
    expect(state().upPostForm.title).toBe("from draft");
    expect(state().upPostForm.image).toBeNull();
  });
});

describe("formUploadOf", () => {
  test("answers the form's upload action for a generated File setter, and nothing for anything else", async () => {
    const { UpPostStore } = makeInstance();
    StoreRegistry.instance.addStore(StoreRegistry.merge(`uploadRegistryRoot${rootIndex}`, UpPostStore));
    const registry = StoreRegistry.instance as unknown as Instance;
    await registry.do.newUpPost({ title: "x" });
    const field = formUploadOf(registry.do.setImageOnUpPost);
    expect(field).not.toBeNull();
    void field?.upload(picked);
    expect(registry.get().upPostFormUploading.image).toHaveLength(1);
    expect(formUploadOf(registry.do.setTitleOnUpPost)).toBeNull();
    expect(formUploadOf(() => undefined)).toBeNull();
  });

  const registryWith = async () => {
    const made = makeInstance();
    StoreRegistry.instance.addStore(StoreRegistry.merge(`uploadRefreshRoot${rootIndex}`, made.UpPostStore));
    const registry = StoreRegistry.instance as unknown as Instance;
    await registry.do.newUpPost({ title: "x" });
    return { ...made, registry };
  };

  test("refresh keeps an array upload that landed while the refresh was in flight", async () => {
    const { registry, uploads } = await registryWith();
    await registry.do.setImagesOnUpPost([fileOf("a", "uploading")]);
    const field = formUploadOf(registry.do.setImagesOnUpPost);
    const landing = field?.upload(picked);
    uploads[uploads.length - 1]?.resolve([fileOf("b")]);
    await landing;
    field?.refresh([fileOf("a", "active")]);
    expect(registry.get().upPostForm.images.map((file: ProtoFile) => [file.id, file.status])).toEqual([
      ["a", "active"],
      ["b", "active"],
    ]);
  });

  test("refresh leaves a single field alone once it holds a newer pick", async () => {
    const { registry } = await registryWith();
    await registry.do.setImageOnUpPost(fileOf("a", "uploading"));
    const field = formUploadOf(registry.do.setImageOnUpPost);
    await registry.do.setImageOnUpPost(fileOf("b"));
    field?.refresh([fileOf("a", "active")]);
    expect(registry.get().upPostForm.image.id).toBe("b");
  });

  test("refresh updates the file the field still holds without releasing a pending upload", async () => {
    const { registry } = await registryWith();
    await registry.do.setImageOnUpPost(fileOf("a", "uploading"));
    const field = formUploadOf(registry.do.setImageOnUpPost);
    void field?.upload(picked);
    field?.refresh([fileOf("a", "active")]);
    expect(registry.get().upPostForm.image.status).toBe("active");
    expect(registry.get().upPostFormUploading.image).toHaveLength(1);
  });

  test("answers nothing for a custom setter beside a custom upload action", () => {
    class AvatarStore extends store("avatarOnly" as const, () => ({ avatar: null as unknown })) {
      setAvatar(value: unknown) {
        this.set({ avatar: value });
      }
      uploadAvatar() {}
    }
    StoreRegistry.register(AvatarStore);
    StoreRegistry.instance.addStore(StoreRegistry.merge(`avatarRoot${rootIndex}`, AvatarStore));
    const registry = StoreRegistry.instance as unknown as Instance;
    expect(formUploadOf(registry.do.setAvatar)).toBeNull();
  });
});

describe("submit<Model>", () => {
  test("stops loading when the save fails, and keeps what was decided about the button meanwhile", async () => {
    const { instance, saving, state } = makeInstance();
    await instance.do.setTitleOnUpPost("typed");
    await instance.do.checkUpPostSubmitable(false);
    expect(state().upPostSubmit).toEqual({ disabled: false, loading: false, times: 0 });

    saving.fails = true;
    const failing = instance.do.submitUpPost();
    expect(state().upPostSubmit.loading).toBe(true);
    await expect(failing).rejects.toThrow("the server is restarting");
    expect(state().upPostSubmit).toEqual({ disabled: false, loading: false, times: 0 });

    saving.fails = false;
    const landing = instance.do.submitUpPost();
    await instance.do.checkUpPostSubmitable(true);
    await landing;
    expect(state().upPostSubmit).toEqual({ disabled: true, loading: false, times: 1 });
  });
});

describe("upload status poll", () => {
  const flush = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };

  test("reads nothing once the field no longer holds the file, even while a read is pending", async () => {
    jest.useFakeTimers();
    const { instance, uploads, reads, reading, state } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await done;
    reading.hold = true;
    jest.advanceTimersByTime(3000);
    await flush();
    expect(reads).toEqual(["f1"]);
    await instance.do.setImageOnUpPost(fileOf("mine"));
    jest.advanceTimersByTime(9000);
    await flush();
    expect(reads).toEqual(["f1"]);
    expect(state().upPostForm.image.id).toBe("mine");
  });

  test("waits for a read that is still out, whatever its line, and asks for it until it is answered", async () => {
    jest.useFakeTimers();
    const { instance, uploads, reads, reading, policies } = makeInstance();
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await done;
    reading.hold = true;
    for (let tick = 0; tick < 50; tick += 1) {
      jest.advanceTimersByTime(3000);
      await flush();
    }
    expect(reads).toEqual(["f1"]);
    expect(policies).toEqual([{ untilAnswered: true }]);
  });

  test("keeps updating the file while the field still holds it", async () => {
    jest.useFakeTimers();
    const { instance, uploads, fileStatus, state } = makeInstance();
    fileStatus.set("f1", "active");
    const done = instance.do.uploadImagesOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await done;
    jest.advanceTimersByTime(3000);
    await flush();
    expect(state().upPostForm.images[0].status).toBe("active");
  });

  test("asks soon, since a small file is ready within a moment, and then every three seconds", async () => {
    jest.useFakeTimers();
    const { instance, uploads, reads, fileStatus } = makeInstance();
    fileStatus.set("f1", "uploading");
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await done;
    const askedAt: number[] = [];
    for (let at = 100; at <= 10_300; at += 100) {
      const before = reads.length;
      jest.advanceTimersByTime(100);
      await flush();
      if (reads.length > before) askedAt.push(at);
    }
    expect(askedAt).toEqual([300, 1300, 3000, 6000, 9000]);
  });

  test("finds a file ready no later than every three seconds would", async () => {
    jest.useFakeTimers();
    const { instance, uploads, fileStatus, state } = makeInstance();
    fileStatus.set("f1", "uploading");
    const done = instance.do.uploadImageOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await done;
    for (let at = 100; at <= 3_000; at += 100) {
      if (at === 2_000) fileStatus.set("f1", "active");
      jest.advanceTimersByTime(100);
      await flush();
    }
    expect(state().upPostForm.image.status).toBe("active");
  });

  test("asks again after a read that failed, and gives up only with its last attempt", async () => {
    jest.useFakeTimers();
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      const { instance, uploads, reads, reading, fileStatus, state } = makeInstance();
      fileStatus.set("f1", "active");
      reading.failures = 1;
      const done = instance.do.uploadImageOnUpPost(picked);
      uploads[0]?.resolve([fileOf("f1", "uploading")]);
      await done;
      for (let tick = 0; tick < 3; tick += 1) {
        jest.advanceTimersByTime(3000);
        await flush();
      }
      expect(state().upPostForm.image.status).toBe("active");
      expect(reads).toHaveLength(2);
      expect(warn).not.toHaveBeenCalled();

      reading.failures = Number.POSITIVE_INFINITY;
      const again = instance.do.uploadImageOnUpPost(picked);
      uploads[1]?.resolve([fileOf("f2", "uploading")]);
      await again;
      for (let tick = 0; tick < 50; tick += 1) {
        jest.advanceTimersByTime(3000);
        await flush();
      }
      expect(reads.filter((id) => id === "f2")).toHaveLength(42);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  test("a poll write keeps another field's upload in flight", async () => {
    jest.useFakeTimers();
    const { instance, uploads, fileStatus, state } = makeInstance();
    fileStatus.set("f1", "active");
    const first = instance.do.uploadImagesOnUpPost(picked);
    uploads[0]?.resolve([fileOf("f1", "uploading")]);
    await first;
    const second = instance.do.uploadImageOnUpPost(picked);
    jest.advanceTimersByTime(3000);
    await flush();
    expect(state().upPostForm.images[0].status).toBe("active");
    expect(state().upPostFormUploading.image).toHaveLength(1);
    uploads[1]?.resolve([fileOf("f2")]);
    await second;
    expect(state().upPostForm.image.id).toBe("f2");
    expect(state().upPostFormUploading).toEqual({});
  });
});
