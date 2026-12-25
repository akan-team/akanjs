import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, createElement, type ReactNode } from "react";
import type { Root } from "react-dom/client";

const shown: Record<string, unknown> = {};
const take: Record<string, () => Promise<unknown>> = {};
//* What the phone keeps while the app is gone: the mark of the call, and which call it was.
const phone: { left: { restoreKey?: string; method: string } | null } = { left: null };
let host: import("@akanjs/native/core/testing").MockHost | undefined;
let root: Root | undefined;

beforeAll(() => {
  GlobalRegistrator.register({ url: "https://app.localhost/en/profile" });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  host?.uninstall();
});
afterAll(async () => await GlobalRegistrator.unregister());

const openApp = async (platform: "android" | "ios", children: ReactNode) => {
  const { installMockHost } = await import("@akanjs/native/core/testing");
  const { createRoot } = await import("react-dom/client");
  await act(async () => root?.unmount());
  host?.uninstall();
  const photo = { url: "data:image/jpeg;base64,AQID", mime: "image/jpeg", size: 3 };
  host = installMockHost({
    platform,
    plugins: {
      camera: {
        methods: {
          checkPermission: () => ({ camera: "granted" }),
          takePhoto: (args) => {
            phone.left = { restoreKey: args.restoreKey, method: "takePhoto" };
            return new Promise(() => undefined);
          },
          ...(platform === "android"
            ? {
                takeRestored: ({ restoreKey }) => {
                  if (phone.left?.restoreKey !== restoreKey) return { photos: [] };
                  phone.left = null;
                  return { method: "takePhoto", photos: [photo] };
                },
              }
            : {}),
        },
      },
    },
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root?.render(children));
  await act(async () => await Bun.sleep(20));
};
const press = async (id: string) => {
  await act(async () => {
    void take[id]?.();
    await Bun.sleep(10);
  });
};
const cameras = async (...fields: { id: string; restoreKey?: string }[]) => {
  const { useCamera } = await import("./useCamera");
  const Camera = ({ id, restoreKey }: { id: string; restoreKey?: string }) => {
    const { getPhoto, restored } = useCamera({ restoreKey });
    shown[id] = restored;
    take[id] = () => getPhoto("camera");
    return null;
  };
  return fields.map((field) => createElement(Camera, { ...field, key: field.id }));
};
const asked = () => host?.requests.filter(({ method }) => method === "takeRestored").length;
const restored = { call: "getPhoto", photos: [{ dataUrl: "data:image/jpeg;base64,AQID" }] };

test("a photo comes back once, to the camera with the name it was taken under, wherever that is", async () => {
  await openApp("android", await cameras({ id: "cover", restoreKey: "cover:1" }));
  await press("cover");
  await openApp("android", await cameras({ id: "other", restoreKey: "cover:2" }));
  expect(shown.other).toBeNull();
  await openApp("android", await cameras({ id: "a", restoreKey: "avatar" }, { id: "b", restoreKey: "cover:1" }));
  expect([shown.a, shown.b]).toEqual([null, restored]);
  await openApp("android", await cameras({ id: "cover", restoreKey: "cover:1" }));
  expect(shown.cover).toBeNull();
});

test("a page that shows its fields by step opens again on the first: a photo without a name goes to none of them", async () => {
  await openApp("android", await cameras({ id: "licence" }));
  await press("licence");
  expect(phone.left).toEqual({ restoreKey: undefined, method: "takePhoto" });
  await openApp("android", await cameras({ id: "portrait" }));
  expect([shown.portrait, asked()]).toEqual([null, 0]);
});

test("a name that two cameras carry counts for neither", async () => {
  await openApp("android", await cameras({ id: "a", restoreKey: "photo" }, { id: "b", restoreKey: "photo" }));
  await press("b");
  expect(phone.left?.restoreKey).toBeUndefined();
  await openApp("android", await cameras({ id: "a", restoreKey: "photo" }));
  await press("a");
  expect(phone.left?.restoreKey).toContain("photo");
  await openApp("android", await cameras({ id: "a", restoreKey: "photo" }, { id: "b", restoreKey: "photo" }));
  expect([shown.a, shown.b, asked()]).toEqual([null, null, 0]);
});

test("an iPhone is not asked", async () => {
  await openApp("ios", await cameras({ id: "a", restoreKey: "photo" }));
  expect(host?.requests.map(({ method }) => method)).toEqual(["checkPermission"]);
  expect(shown.a).toBeNull();
});
