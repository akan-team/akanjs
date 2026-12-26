import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { track, type TrackPoint } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const seoul: TrackPoint = {
  latitude: 37.5665,
  longitude: 126.978,
  accuracy: 8,
  altitude: 38.2,
  altitudeAccuracy: null,
  heading: null,
  speed: 1.4,
  timestamp: 1_798_000_000_000,
};

describe("track", () => {
  test("a browser and the desktops record no track, and say so", async () => {
    host = installMockHost({ platform: "web" });
    expect(track.isSupported("start")).toBe(false);
    for (const call of [() => track.start({ title: "Your run" }), () => track.stop(), () => track.points()])
      expect(isAkanNativeError(await call().catch((e) => e), "UNSUPPORTED")).toBe(true);
  });

  test("a page starts one, draws its points and reads what came without it", async () => {
    const started: unknown[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: {
        track: {
          methods: { start: (options: unknown) => void started.push(options), points: () => ({ points: [seoul] }) },
          events: ["point"],
        },
      },
    });
    const drawn: TrackPoint[] = [];
    const stop = track.listen("point", (point) => drawn.push(point));
    await track.start({ title: "Your run", distance: 20 });
    host.emit("track", "point", seoul);
    expect(started).toEqual([{ title: "Your run", distance: 20 }]);
    expect(drawn).toEqual([seoul]);
    expect(await track.points({ after: 0 })).toEqual({ points: [seoul] });
    stop();
  });

  test("it stands beside geolocation, so that an app which only asks for a place carries no service", () => {
    const plugin = { spec: "track", dir: "", manifest: manifest as never };
    const { methods, events } = manifest;
    for (const platform of ["ios", "android"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({ track: { methods, events } });
    expect(pluginDecls([plugin], "macos")).toEqual({});
    expect(manifest.ios.infoPlist.UIBackgroundModes).toEqual(["location"]);
    expect(manifest.android.applicationXml).toContain('android:foregroundServiceType="location"');
    expect(manifest.android.permissions).not.toContain("android.permission.ACCESS_BACKGROUND_LOCATION");
  });

  //? A backup carries the settings and not the points, and no build here runs the shells' own code.
  test("a store that opens without its points counts none of them as handed over", () => {
    const sourceOf = (file: string) => readFileSync(join(import.meta.dir, "..", file), "utf8");
    expect(sourceOf("android/TrackStore.kt")).toMatch(
      /var count = [\s\S]*\n {4}init \{[^}]*\n {8}if \(handed > count\) handed = count\n {4}\}/,
    );
    expect(sourceOf("ios/TrackStore.swift")).toMatch(
      /\n {8}count = lines\(\)\.count\n[^}]*if handed > count \{ handed = count \}\n {4}\}/,
    );
  });
});
