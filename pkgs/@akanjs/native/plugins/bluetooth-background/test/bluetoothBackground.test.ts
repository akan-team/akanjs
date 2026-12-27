import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import bluetooth from "../../bluetooth/native-plugin.json";
import manifest from "../native-plugin.json";
import {
  bluetoothBackground,
  keepDevice,
  type KeptDeviceEvent,
  keptDeviceEvent,
  keptDevices,
  onKeptDevice,
  releaseDevice,
  toldDeviceEvent,
} from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const [heartRate, measurement] = ["0000180d-0000-1000-8000-00805f9b34fb", "00002a37-0000-1000-8000-00805f9b34fb"];
const told = {
  id: "strap",
  name: "HR strap",
  connected: true,
  values: [{ service: heartRate, characteristic: measurement, value: "AEg=", at: 1_798_000_000_000 }],
  lost: 3,
};
const options = { title: "Your run", subscribe: [{ service: "180D", characteristic: "2a37" }] };

/** A phone with one strap, which answers as DeviceKeeper does. */
const phone = () => {
  const asked: unknown[] = [];
  const devices = new Map<string, { id: string; name: string | null; title: string; connected: boolean }>();
  host = installMockHost({
    platform: "ios",
    plugins: {
      "bluetooth-background": {
        methods: {
          keep: (args: { id: string; title: string }) => {
            asked.push(args);
            devices.set(args.id, { id: args.id, name: null, title: args.title, connected: false });
          },
          release: ({ id }: { id: string }) => void devices.delete(id),
          list: () => ({ devices: [...devices.values()] }),
        },
        events: ["device"],
      },
    },
  });
  return asked;
};

describe("a device kept out of sight", () => {
  test("a browser and the desktops keep none, and say so", async () => {
    host = installMockHost({ platform: "web" });
    expect(bluetoothBackground.isSupported("keep")).toBe(false);
    for (const call of [() => keepDevice("strap", options), () => releaseDevice("strap"), () => keptDevices()])
      expect(isAkanNativeError(await call().catch((e) => e), "UNSUPPORTED")).toBe(true);
  });

  test("a page keeps one, hears its values as bytes, and lets go of it", async () => {
    const asked = phone();
    const heard: KeptDeviceEvent[] = [];
    const stop = onKeptDevice((event) => heard.push(event));
    await keepDevice("strap", options);
    expect(asked).toEqual([
      { id: "strap", title: "Your run", subscribe: [{ service: heartRate, characteristic: measurement }] },
    ]);
    expect(await keptDevices()).toEqual([{ id: "strap", name: null, title: "Your run", connected: false }]);

    host?.emit("bluetooth-background", "device", told);
    const [event] = heard;
    expect(event).toMatchObject({ id: "strap", name: "HR strap", connected: true, lost: 3 });
    expect(event?.values[0]).toMatchObject({ service: "180d", characteristic: "2a37", at: 1_798_000_000_000 });
    expect(event?.values[0]?.value.getUint8(1)).toBe(72);

    await releaseDevice("strap");
    expect(await keptDevices()).toEqual([]);
    stop();
  });

  test("a call that names nothing to hear, or nothing the user knows it by, does not reach the phone", async () => {
    const asked = phone();
    const wrong = [
      { ...options, title: " " },
      { ...options, subscribe: [] },
      { ...options, subscribe: [{ service: "180d", characteristic: "heart rate" }] },
    ];
    for (const each of wrong)
      expect(isAkanNativeError(await keepDevice("strap", each).catch((e) => e), "INVALID_ARGS")).toBe(true);
    expect(asked).toEqual([]);
  });

  test("an event goes to the shell as it came from it, for background.run", () => {
    expect(toldDeviceEvent(keptDeviceEvent(told))).toEqual(told);
  });

  test("it stands beside bluetooth, so that an app which connects on the screen alone carries none of it", () => {
    const { methods, events } = manifest;
    for (const platform of ["ios", "android"] as const)
      expect(pluginDecls([{ spec: "", dir: "", manifest: manifest as never }], platform)).toEqual({
        "bluetooth-background": { methods, events },
      });
    expect(manifest.dependencies).toContain("bluetooth");
    expect(JSON.stringify(bluetooth)).not.toMatch(/UIBackgroundModes|FOREGROUND_SERVICE|<service/);
  });
});
