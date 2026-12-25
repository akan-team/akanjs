import { afterEach, describe, expect, test } from "bun:test";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { type PlaceEvent, places, type PlacesPermission } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const shop = { id: "shop", latitude: 37.5665, longitude: 126.978, radius: 150 };

describe("places", () => {
  test("a browser and the desktops watch no place, and say so", async () => {
    host = installMockHost({ platform: "web" });
    expect(places.isSupported("set")).toBe(false);
    for (const call of [() => places.set({ places: [shop] }), () => places.checkPermission()])
      expect(isAkanNativeError(await call().catch((e) => e), "UNSUPPORTED")).toBe(true);
  });

  test("a page sets them and hears what happened, also earlier", async () => {
    const allowed: PlacesPermission = { location: "granted", precise: true, always: "granted" };
    const set: unknown[] = [];
    host = installMockHost({
      platform: "android",
      plugins: {
        places: {
          methods: { requestPermission: () => allowed, set: (args: unknown) => void set.push(args) },
          events: ["place"],
        },
      },
    });
    const heard: PlaceEvent[] = [];
    const stop = places.listen("place", (event) => heard.push(event));
    expect(await places.requestPermission()).toEqual(allowed);
    await places.set({ places: [shop] });
    const event: PlaceEvent = { id: "shop", event: "enter", at: 1_798_000_000_000, late: true };
    host.emit("places", "place", event);
    expect(set).toEqual([{ places: [shop] }]);
    expect(heard).toEqual([event]);
    stop();
  });

  test("the manifest asks for the location at all times on Android and for no Google library", () => {
    expect(manifest.android.permissions).toContain("android.permission.ACCESS_BACKGROUND_LOCATION");
    expect(manifest.android).not.toHaveProperty("maven");
    //? The system starts the app for a region without a background mode; App Review refuses a mode nobody uses.
    expect(manifest.ios).not.toHaveProperty("infoPlist");
  });
});
