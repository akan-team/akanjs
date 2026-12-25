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
  touched = false;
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
      <R extends object, E extends object>(result: R, nothing: E) =>
      ({ restoreKey }: { restoreKey: string }) => {
        if (this.left?.restoreKey !== restoreKey) return nothing;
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
            ...(keepsResults ? { takeRestored: take({ photos: [photo] }, { photos: [] }) } : {}),
          },
        },
        "file-picker": {
          methods: { pickFiles: call("pickFiles"), takeRestored: take({ files: [file] }, { files: [] }) },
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
    define("navigator", {
      userAgent: "test",
      userActivation: {
        get hasBeenActive() {
          return phone.touched;
        },
      },
    });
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
  const Files = () => {
    const { restored, pickFiles } = useFilePicker();
    screen.shown.files = restored;
    screen.take.files = () => void pickFiles();
    return null;
  };
  /** The app opens at a path with these on its page; `touched` when the person came there by hand. */
  const openAt = async (path: string, children: React.ReactNode, touched = false) => {
    await act(async () => screen.root?.unmount());
    screen.shown = {};
    phone.touched = touched;
    phone.open();
    define("location", new URL(path, "https://app.localhost"));
    screen.root = createRoot(document.createElement("div"));
    await act(async () => screen.root?.render(createElement(StrictMode, null, children)));
    await act(async () => await Bun.sleep(2));
  };
  const press = async (id: string) => await act(async () => screen.take[id]?.());
  const one = createElement(Camera, { id: "a" });

  test("the photo and the files come back to the page that asked for them", async () => {
    await openAt("/profile?tab=photo", one);
    expect(screen.shown.a).toBeNull();
    await press("a");
    await openAt("/profile?tab=photo", one);
    expect(screen.shown.a).toEqual(photo);
    await openAt("/profile?tab=photo", createElement(Files));
    await press("files");
    await openAt("/profile?tab=photo", createElement(Files));
    expect(screen.shown.files).toEqual({ method: "pickFiles", files: [file] });
  });

  test("another page gets nothing, nor a form the person opens later", async () => {
    await openAt("/user/5/edit", one);
    await press("a");
    await openAt("/user/7/edit", one);
    expect(screen.shown.a).toBeNull();
    await openAt("/user/5/edit", one, true);
    expect(screen.shown.a).toBeNull();
  });

  test("two cameras on a page cannot be told apart, unless the app names them", async () => {
    const two = (names: [string?, string?]) => [
      createElement(Camera, { id: "a", key: "a", restoreKey: names[0] }),
      createElement(Camera, { id: "b", key: "b", restoreKey: names[1] }),
    ];
    await openAt("/profile", two([]));
    await press("b");
    expect(phone.left).toEqual({ method: "takePhoto" });
    await openAt("/profile", two(["avatar", "cover"]));
    await press("b");
    await openAt("/settings", two(["avatar", "cover"]), true);
    expect(screen.shown).toEqual({ a: null, b: photo });
  });
});
