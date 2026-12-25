import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Location } from "akanjs/client";
import { act, createElement, type ReactNode } from "react";
import type { Root } from "react-dom/client";

const shown: Record<string, unknown> = {};
const take: Record<string, () => Promise<unknown>> = {};
//* What the phone keeps while the app is gone: the mark of the call, and which call it was.
const phone: { left: { restoreKey?: string; method: string } | null; touched: boolean } = {
  left: null,
  touched: false,
};
let host: import("@akanjs/native/core/testing").MockHost | undefined;
let root: Root | undefined;

beforeAll(() => {
  GlobalRegistrator.register({ url: "https://app.localhost/en/profile" });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: {
      get hasBeenActive() {
        return phone.touched;
      },
    },
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  host?.uninstall();
});
afterAll(async () => await GlobalRegistrator.unregister());

const openApp = async (platform: "android" | "ios", children: ReactNode, touched = false) => {
  const { installMockHost } = await import("@akanjs/native/core/testing");
  const { createRoot } = await import("react-dom/client");
  await act(async () => root?.unmount());
  host?.uninstall();
  phone.touched = touched;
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
const pageWith = async (href: string, cameras: { id: string; restoreKey?: string | null }[]) => {
  const { pathContext } = await import("../client/csrTypes");
  const { useCamera } = await import("./useCamera");
  const Camera = ({ id, restoreKey }: { id: string; restoreKey?: string | null }) => {
    const { getPhoto, restored } = useCamera({ restoreKey });
    shown[id] = restored;
    take[id] = () => getPhoto("camera");
    return null;
  };
  const value = { location: { href } as Location } as Parameters<typeof pathContext.Provider>[0]["value"];
  return createElement(
    pathContext.Provider,
    { value, key: href },
    cameras.map((camera) => createElement(Camera, { ...camera, key: camera.id })),
  );
};
const restored = { call: "getPhoto", photos: [{ dataUrl: "data:image/jpeg;base64,AQID" }] };

test("the photo comes back to the page that asked, not to another or to one opened by hand", async () => {
  const profile = await pageWith("/en/profile", [{ id: "a" }]);
  await openApp("android", profile);
  await press("a");
  await openApp("android", await pageWith("/en/cover", [{ id: "a" }]));
  expect(shown.a).toBeNull();
  await openApp("android", profile, true);
  expect(shown.a).toBeNull();
  await openApp("android", profile);
  expect(shown.a).toEqual(restored);
});

test("a page kept under this one does not count, a second camera on it does unless it is named or keeps nothing", async () => {
  const under = await pageWith("/en/profile", [{ id: "under" }]);
  await openApp("android", [under, await pageWith("/en/post", [{ id: "a" }, { id: "tile", restoreKey: null }])]);
  await press("a");
  expect(phone.left?.restoreKey).toContain("/en/post");
  await openApp("android", await pageWith("/en/post", [{ id: "a" }, { id: "b" }]));
  await press("a");
  expect(phone.left?.restoreKey).toBeUndefined();
  await openApp("android", await pageWith("/en/post", [{ id: "a", restoreKey: "photo" }, { id: "b" }]));
  await press("a");
  await openApp("android", await pageWith("/en/other", [{ id: "a", restoreKey: "photo" }]), true);
  expect(shown.a).toEqual(restored);
});

test("an iPhone is not asked", async () => {
  await openApp("ios", await pageWith("/en/profile", [{ id: "a" }]));
  expect(host?.requests.map(({ method }) => method)).toEqual(["checkPermission"]);
  expect(shown.a).toBeNull();
});
