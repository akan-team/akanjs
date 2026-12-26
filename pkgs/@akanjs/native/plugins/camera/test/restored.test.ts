import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Window } from "happy-dom";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { pageDecls, pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { resolvePlugins } from "../../../packages/cli/src/lib/project.ts";
import { akanNativeGlobal } from "../../../packages/core/src/boot.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { filePicker, useFilePicker } from "../../file-picker/src/index.ts";
import { camera, type Photo, useCamera } from "../src/index.ts";

const photo: Photo = { url: "/__akan_native/file/a.jpg", mime: "image/jpeg", size: 3 };
const file = { url: "/__akan_native/file/b.pdf", mime: "application/pdf", size: 5, name: "Contract.pdf" };

/** The phone: a call is left open when the app ends, and its result goes once to the same mark. */
class Phone {
  left: { restoreKey?: string; limit?: number; method: string } | null = null;
  host: MockHost | null = null;
  #asked = Promise.withResolvers<void>();

  /** The dialog of the next call is open. */
  async asked() {
    await this.#asked.promise;
    this.#asked = Promise.withResolvers();
  }

  open(keepsResults = true) {
    this.host?.uninstall();
    const call = (method: string) => (args: { restoreKey?: string } | undefined) => {
      this.left = { ...args, method };
      this.#asked.resolve();
      return new Promise(() => {});
    };
    const take =
      <R extends object, E extends object>(methods: string[], result: R, nothing: E) =>
      ({ restoreKey }: { restoreKey: string }) => {
        if (this.left?.restoreKey !== restoreKey || !methods.includes(this.left.method)) return nothing;
        const { method } = this.left;
        this.left = null;
        return { ...result, method };
      };
    this.host = installMockHost({
      platform: "android",
      plugins: {
        camera: {
          methods: {
            takePhoto: call("takePhoto"),
            pickImages: call("pickImages"),
            ...(keepsResults
              ? { takeRestored: take(["takePhoto", "pickImages"], { photos: [photo] }, { photos: [] }) }
              : {}),
          },
        },
        "file-picker": {
          methods: {
            pickFiles: call("pickFiles"),
            takeRestored: take(["pickFiles"], { files: [file] }, { files: [] }),
          },
        },
      },
    });
  }
}

let phone: Phone;
beforeEach(() => {
  phone = new Phone();
  phone.open();
});
afterEach(() => {
  phone.host?.uninstall();
  delete akanNativeGlobal().person;
});

describe("a call by name", () => {
  test("is handed out once, to the call's name", async () => {
    void camera.takePhoto({ source: "camera", restoreKey: "profile" });
    await phone.asked();
    phone.open();
    expect(await camera.takeRestored({ restoreKey: "cover" })).toEqual({ photos: [] });
    expect(await camera.takeRestored({ restoreKey: "profile" })).toEqual({ method: "takePhoto", photos: [photo] });
    expect(await camera.takeRestored({ restoreKey: "profile" })).toEqual({ photos: [] });
  });

  test("is not handed to another person", async () => {
    let person = "anna";
    akanNativeGlobal().person = () => person;
    void filePicker.pickFiles({ types: ["pdf"], restoreKey: "contract" });
    await phone.asked();
    person = "ben";
    expect(await filePicker.takeRestored({ restoreKey: "contract" })).toEqual({ files: [] });
    person = "anna";
    expect(await filePicker.takeRestored({ restoreKey: "contract" })).toEqual({ method: "pickFiles", files: [file] });
  });

  test("an app built before this is not sent the key, and says that it keeps nothing", async () => {
    phone.open(false);
    void camera.pickImages({ limit: 2, restoreKey: "listing" });
    await phone.asked();
    expect(phone.left).toEqual({ limit: 2, method: "pickImages" });
    expect(camera.isSupported("takeRestored")).toBe(false);
    expect(await camera.takeRestored({ restoreKey: "listing" }).catch((e: { code: string }) => e.code)).toBe(
      "UNSUPPORTED",
    );
  });

  test("Android alone keeps results, and installed apps go on taking web updates", () => {
    const plugins = resolvePlugins(join(import.meta.dir, ".."), [".", "../file-picker"]);
    for (const { manifest } of plugins) {
      const platforms = (["android", "ios", "macos", "windows", "linux"] as const).filter((platform) => {
        const decl = pageDecls(pluginDecls(plugins, platform), plugins, platform)[manifest.id];
        return typeof decl === "object" && decl.methods.includes("takeRestored");
      });
      expect(platforms).toEqual(["android"]);
      expect(manifest.optional).toEqual(["takeRestored"]);
    }
  });
});

describe("the hooks", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const screen: { root?: Root; shown: Record<string, unknown>; take: Record<string, () => void> } = {
    shown: {},
    take: {},
  };
  const define = (name: string, value: unknown) => {
    if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  beforeAll(() => {
    const window = new Window({ url: "https://app.localhost/profile?tab=photo" });
    define("window", window);
    define("document", window.document);
    define("IS_REACT_ACT_ENVIRONMENT", true);
    define("navigator", { userAgent: "test" });
  });
  afterAll(() => {
    for (const [name, descriptor] of saved)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete (globalThis as Record<string, unknown>)[name];
  });
  afterEach(async () => {
    await act(async () => screen.root?.unmount());
    screen.root = undefined;
  });

  const Camera = ({ id, restoreKey }: { id: string; restoreKey?: string }) => {
    const { photo, takePhoto } = useCamera({ restoreKey });
    screen.shown[id] = photo;
    screen.take[id] = () => void takePhoto();
    return null;
  };
  const Files = ({ restoreKey }: { restoreKey?: string }) => {
    const { restored, pickFiles } = useFilePicker({ restoreKey });
    screen.shown.files = restored;
    screen.take.files = () => void pickFiles();
    return null;
  };
  const openWith = async (...children: React.ReactNode[]) => {
    await act(async () => screen.root?.unmount());
    screen.shown = {};
    phone.open();
    screen.root = createRoot(document.createElement("div"));
    await act(async () => screen.root?.render(createElement(StrictMode, null, ...children)));
    await act(async () => await Bun.sleep(2));
  };
  const press = async (id: string) => await act(async () => screen.take[id]?.());

  test("the photo and the files come back to the hook with the name of the call", async () => {
    const cover = createElement(Camera, { id: "cover", restoreKey: "cover" });
    await openWith(cover);
    expect(screen.shown.cover).toBeNull();
    await press("cover");
    await openWith(
      createElement(Files, { restoreKey: "cover" }),
      createElement(Camera, { id: "a", restoreKey: "avatar" }),
    );
    expect(screen.shown).toEqual({ files: null, a: null });
    await openWith(createElement(Camera, { id: "a", restoreKey: "avatar" }), cover);
    expect(screen.shown).toEqual({ a: null, cover: photo });
    const contract = createElement(Files, { restoreKey: "contract" });
    await openWith(contract);
    await press("files");
    await openWith(contract);
    expect(screen.shown.files).toEqual({ method: "pickFiles", files: [file] });
  });

  test("without a name nothing is kept, so the only field of a page never gets another step's photo", async () => {
    await openWith(createElement(Camera, { id: "licence" }));
    await press("licence");
    expect(phone.left).toEqual({ method: "takePhoto" });
    await openWith(createElement(Camera, { id: "portrait" }));
    expect(screen.shown.portrait).toBeNull();
    await openWith(createElement(Files));
    await press("files");
    expect(phone.left).toEqual({ method: "pickFiles" });
  });

  test("a name that two hooks carry counts for neither", async () => {
    const [a, b] = ["a", "b"].map((id) => createElement(Camera, { id, key: id, restoreKey: "photo" }));
    await openWith(a, b);
    await press("b");
    expect(phone.left).toEqual({ method: "takePhoto" });
    await openWith(a);
    await press("a");
    await openWith(a, b);
    expect(screen.shown).toEqual({ a: null, b: null });
    await openWith(b);
    expect(screen.shown.b).toEqual(photo);
  });
});
