import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { AkanNativeError, type Platform } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import {
  bluetooth,
  type BluetoothConnection,
  type BluetoothDevice,
  connectDevice,
  type ConnectionState,
  pickDevice,
  scanDevices,
} from "../src/index.ts";
import { ScriptedBluetooth, ScriptedBrowser, ScriptedDevice } from "./scriptedBluetooth.ts";

const RATE = "180d";
const MEASUREMENT = "2a37";
const BATTERY = "180f";
const LEVEL = "2a19";
const strap = (id = "strap") =>
  new ScriptedDevice({
    id,
    name: "Strap",
    services: {
      [RATE]: { [MEASUREMENT]: { properties: ["notify"] }, "2a39": { properties: ["write"] } },
      [BATTERY]: { [LEVEL]: { properties: ["read", "notify"], value: [87] } },
      "6e400001-b5a3-f393-e0a9-e50e24dcca9e": {
        "6e400002-b5a3-f393-e0a9-e50e24dcca9e": { properties: ["write", "writeWithoutResponse"] },
      },
    },
  });

let host: MockHost;
let radio: ScriptedBluetooth;
let browser: ScriptedBrowser;
const browserNavigator = navigator as Navigator & { bluetooth?: ScriptedBrowser };

const app = (...devices: ScriptedDevice[]) => {
  radio = new ScriptedBluetooth(...devices);
  host = radio.install("ios");
  return (id: string, options?: Parameters<typeof connectDevice>[1]) => connectDevice(id, options);
};
const page = (...devices: ScriptedDevice[]) => {
  host = installMockHost({ platform: "web" });
  browser = new ScriptedBrowser(...devices);
  browserNavigator.bluetooth = browser;
  return async (id: string, options?: Parameters<typeof connectDevice>[1]) => {
    browser.chooses = id;
    await pickDevice({ services: [RATE], optionalServices: [BATTERY] });
    return await connectDevice(id, options);
  };
};

const until = (connection: BluetoothConnection, wanted: ConnectionState) =>
  new Promise<void>((resolve) => connection.onState((state) => state === wanted && resolve()));
const settled = async () => {
  for (let turn = 0; turn < 40; turn++) await Promise.resolve();
};
const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  return error instanceof AkanNativeError ? `${error.code} ${error.message}` : error;
};

afterEach(() => {
  host.uninstall();
  delete browserNavigator.bluetooth;
});

for (const [world, open] of [
  ["an app", app],
  ["a browser", page],
] as const)
  describe(`a connection in ${world}`, () => {
    test("says what the device offers, and reads", async () => {
      const connection = await open(strap())("strap");
      expect(connection.name).toBe("Strap");
      expect(connection.services.map(({ uuid }) => uuid)).toEqual([
        "180d",
        "180f",
        "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
      ]);
      expect(connection.services[1]?.characteristics).toEqual([{ uuid: "2a19", properties: ["read", "notify"] }]);
      expect((await connection.read(BATTERY, LEVEL)).getUint8(0)).toBe(87);
      expect(await failure(connection.read(RATE, "180d"))).toStartWith("NOT_FOUND");
      expect(await failure(connection.read("heart_rate", LEVEL))).toStartWith("INVALID_ARGS service must be a UUID");
      await connection.disconnect();
    });

    test("1,000 values of one second all arrive, in order", async () => {
      const device = strap();
      const connection = await open(device)("strap");
      const values: number[] = [];
      await connection.subscribe(RATE, MEASUREMENT, (value) => values.push(value.getUint16(0)));
      for (let index = 0; index < 1000; index++) device.send(RATE, MEASUREMENT, [index >> 8, index & 255]);
      expect(values).toEqual(Array.from({ length: 1000 }, (_, index) => index));
      await connection.disconnect();
    });

    test("two devices with the same characteristic: no value under the wrong one", async () => {
      const [left, right] = [strap("left"), strap("right")];
      const connect = open(left, right);
      const [one, two] = [await connect("left"), await connect("right")];
      const values: string[] = [];
      await one.subscribe(RATE, MEASUREMENT, (value) => values.push(`left ${value.getUint8(0)}`));
      await two.subscribe(RATE, MEASUREMENT, (value) => values.push(`right ${value.getUint8(0)}`));
      left.send(RATE, MEASUREMENT, [1]);
      right.send(RATE, MEASUREMENT, [2]);
      left.send(RATE, MEASUREMENT, [3]);
      expect(values).toEqual(["left 1", "right 2", "left 3"]);
      await one.disconnect();
      expect([left.send(RATE, MEASUREMENT, [4]), right.send(RATE, MEASUREMENT, [5])]).toEqual([false, true]);
      expect(values.at(-1)).toBe("right 5");
      await two.disconnect();
    });

    test("a lost link without reconnect is over", async () => {
      const device = strap();
      const connection = await open(device)("strap");
      const states: ConnectionState[] = [];
      connection.onState((state) => states.push(state));
      device.drop();
      expect(states).toEqual(["connected", "disconnected"]);
      expect(await failure(connection.read(BATTERY, LEVEL))).toBe("NOT_FOUND the device is disconnected");
      expect(device.log.at(-1)).toBe("shut");
    });

    test("a subscription ends with its last listener", async () => {
      const device = strap();
      const connection = await open(device)("strap");
      const values: string[] = [];
      const [first, second] = [
        await connection.subscribe(BATTERY, LEVEL, () => values.push("first")),
        await connection.subscribe(BATTERY, LEVEL, () => values.push("second")),
      ];
      first();
      first();
      device.send(BATTERY, LEVEL, [1]);
      expect(values).toEqual(["second"]);
      second();
      await settled();
      expect(device.send(BATTERY, LEVEL, [2])).toBe(false);
      await connection.disconnect();
    });

    test("two connections to one device: the first to go leaves the other its values", async () => {
      const device = strap();
      const connect = open(device);
      const [one, two] = [await connect("strap"), await connect("strap")];
      const values: number[] = [];
      const states: ConnectionState[] = [];
      one.onState((state) => states.push(state));
      await one.subscribe(RATE, MEASUREMENT, () => values.push(-1));
      await two.subscribe(RATE, MEASUREMENT, (value) => values.push(value.getUint8(0)));
      await one.disconnect();
      expect(states).toEqual(["connected", "disconnected"]);
      device.send(RATE, MEASUREMENT, [7]);
      expect(values).toEqual([7]);
      expect(device.log).toEqual(["open", "prepare", "notify 180d 2a37"].slice(0, device.log.length));
      await two.disconnect();
      expect(device.log.at(-1)).toBe("shut");
    });

    test("a connection closed while it subscribes gets no value, and the other one keeps its own", async () => {
      const device = strap();
      const connect = open(device);
      const [one, two] = [await connect("strap"), await connect("strap")];
      const values: string[] = [];
      await two.subscribe(BATTERY, LEVEL, () => values.push("two"));
      const pending = one.subscribe(RATE, MEASUREMENT, () => values.push("one"));
      const closing = one.disconnect();
      for (let turn = 0; turn < 40; turn++) {
        device.send(RATE, MEASUREMENT, [turn]);
        await Promise.resolve();
      }
      await closing;
      const stop = await pending;
      stop();
      expect(device.send(RATE, MEASUREMENT, [1])).toBe(false);
      device.send(BATTERY, LEVEL, [1]);
      expect(values).toEqual(["two"]);
      await two.disconnect();
    });

    test("a link lost during a subscribe: its listener hears nothing of the next connection", async () => {
      const device = strap();
      const connect = open(device);
      const lost = await connect("strap");
      const values: string[] = [];
      const pending = lost.subscribe(RATE, MEASUREMENT, () => values.push("lost")).catch(() => () => {});
      device.drop();
      const stop = await pending;
      device.back();
      const next = await connect("strap");
      await next.subscribe(RATE, MEASUREMENT, () => values.push("next"));
      stop();
      await settled();
      expect(device.send(RATE, MEASUREMENT, [1])).toBe(true);
      expect(values).toEqual(["next"]);
      await next.disconnect();
    });
  });

describe("reconnecting", () => {
  test("in an app: the link drops, onState says so, and values come again without a call of the app", async () => {
    const device = strap();
    const connection = await app(device)("strap", { reconnect: true });
    const heard: (string | number)[] = [];
    connection.onState((state) => heard.push(state));
    await connection.subscribe(RATE, MEASUREMENT, (value) => heard.push(value.getUint8(0)));
    device.send(RATE, MEASUREMENT, [61]);
    const calls = host.requests.length;
    device.drop();
    expect(device.send(RATE, MEASUREMENT, [62])).toBe(false);
    expect(await failure(connection.read(BATTERY, LEVEL))).toBe("NOT_FOUND the device is not connected now");
    device.back();
    await until(connection, "connected");
    device.send(RATE, MEASUREMENT, [63]);
    expect(heard).toEqual(["connected", 61, "reconnecting", "connected", 63]);
    expect(device.log).toEqual(["open", "prepare", "open again", "prepare", "notify 180d 2a37"]);
    expect(host.requests.slice(calls).map(({ method }) => method)).toEqual(["read"]);
    await connection.disconnect();
  });

  test("in a browser: it asks again after half a second, then after one, and sets the subscription again", async () => {
    const device = strap();
    const connection = await page(device)("strap", { reconnect: true });
    const heard: (string | number)[] = [];
    connection.onState((state) => heard.push(state));
    await connection.subscribe(RATE, MEASUREMENT, (value) => heard.push(value.getUint8(0)));
    jest.useFakeTimers();
    try {
      device.log.length = 0;
      device.drop();
      await settled();
      jest.advanceTimersByTime(500);
      await settled();
      expect(device.log).toEqual(["open", "open"]);
      device.back();
      jest.advanceTimersByTime(999);
      await settled();
      expect(heard).toEqual(["connected", "reconnecting"]);
      jest.advanceTimersByTime(1);
      await settled();
      device.send(RATE, MEASUREMENT, [64]);
      expect(heard).toEqual(["connected", "reconnecting", "connected", 64]);
      expect(device.log.slice(2)).toEqual(["open", "prepare", "notify 180d 2a37"]);
    } finally {
      jest.useRealTimers();
    }
    await connection.disconnect();
  });

  test("a device out of reach at first ends the try after 30 seconds", async () => {
    const device = strap();
    device.inReach = false;
    const connect = page(device);
    jest.useFakeTimers();
    try {
      const failed = failure(connect("strap"));
      await settled();
      jest.advanceTimersByTime(30_000);
      expect(await failed).toBe("NOT_FOUND Bluetooth Device is no longer in range.");
      expect(device.log.at(-1)).toBe("shut");
    } finally {
      jest.useRealTimers();
    }
  });

  test("an aborted connect leaves nothing behind", async () => {
    const device = strap();
    device.inReach = false;
    const connect = app(device);
    const controller = new AbortController();
    const failed = failure(connect("strap", { reconnect: true, signal: controller.signal }));
    await settled();
    controller.abort();
    expect(await failed).toStartWith("CANCELLED");
    await settled();
    expect(radio.links.size).toBe(0);
    expect(device.log).toEqual(["open", "shut"]);
    expect([host.subscriptions("bluetooth", "values"), host.subscriptions("bluetooth", "connection")]).toEqual([0, 0]);
  });
});

describe("writing", () => {
  const bytes = (length: number) => Uint8Array.from({ length }, (_, index) => index % 251);
  const UART = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
  const INTO = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

  test("an app hands native code the whole value in one call", async () => {
    const device = strap();
    const connection = await app(device)("strap");
    await connection.write(UART, INTO, bytes(16_384), { response: false });
    expect(host.requests.filter(({ method }) => method === "write")).toHaveLength(1);
    expect(device.writes).toEqual([{ bytes: [...bytes(16_384)], response: false }]);
    await connection.disconnect();
  });

  test("a browser cuts it: 512 bytes with a response, 20 without", async () => {
    const device = strap();
    const connection = await page(device)("strap");
    await connection.write(UART, INTO, bytes(1030));
    expect(device.writes.map((write) => [write.bytes.length, write.response])).toEqual([
      [512, true],
      [512, true],
      [6, true],
    ]);
    device.writes.length = 0;
    await connection.write(UART, INTO, bytes(50).subarray(5), { response: false });
    expect(device.writes.map((write) => [write.bytes.length, write.response])).toEqual([
      [20, false],
      [20, false],
      [5, false],
    ]);
    expect(device.writes.flatMap((write) => write.bytes)).toEqual([...bytes(50).subarray(5)]);
    expect(await failure(connection.write(RATE, "2a39", bytes(1), { response: false }))).toStartWith("INVALID_ARGS");
    await connection.disconnect();
  });

  test("two writes at once do not mix", async () => {
    const device = strap();
    const connection = await page(device)("strap");
    await Promise.all([
      connection.write(UART, INTO, new Uint8Array(45).fill(1), { response: false }),
      connection.write(UART, INTO, new Uint8Array(45).fill(2), { response: false }),
    ]);
    expect(device.writes.map((write) => write.bytes[0])).toEqual([1, 1, 1, 2, 2, 2]);
    await connection.disconnect();
  });
});

describe("scanning", () => {
  let lists: BluetoothDevice[][];
  beforeEach(() => {
    lists = [];
  });
  const hear = (devices: BluetoothDevice[]) => void lists.push(devices);

  test("the whole list each time, with short UUIDs; the returned function ends it", async () => {
    app();
    const stop = scanDevices({ services: ["180D"] }, hear);
    await settled();
    expect(radio.scanning).toEqual(["0000180d-0000-1000-8000-00805f9b34fb"]);
    radio.advertise([{ id: "a", name: "Strap", services: [RATE] }]);
    radio.advertise([
      { id: "a", name: "Strap", services: [RATE, BATTERY] },
      { id: "b", services: [RATE], rssi: -80 },
    ]);
    expect(lists).toEqual([
      [{ id: "a", name: "Strap", rssi: -60, services: ["180d"] }],
      [
        { id: "a", name: "Strap", rssi: -60, services: ["180d", "180f"] },
        { id: "b", name: null, rssi: -80, services: ["180d"] },
      ],
    ]);
    stop();
    await settled();
    expect([radio.scanning, host.subscriptions("bluetooth", "devices")]).toEqual([null, 0]);
    expect(radio.advertise([])).toBe(false);
  });

  test("an effect that runs twice starts one scan", async () => {
    app();
    scanDevices({ services: [RATE] }, hear)();
    const stop = scanDevices({ services: [RATE] }, hear);
    await settled();
    expect(host.requests.filter(({ method }) => /Scan$/.test(method)).map(({ method }) => method)).toEqual([
      "startScan",
    ]);
    stop();
  });

  test("two scans share the radio, and each sees its own devices", async () => {
    app();
    const batteries: BluetoothDevice[][] = [];
    const stops = [
      scanDevices({ services: [RATE] }, hear),
      scanDevices({ services: [BATTERY] }, (devices) => void batteries.push(devices)),
    ];
    await settled();
    expect(radio.scanning).toHaveLength(2);
    radio.advertise([
      { id: "a", services: [RATE] },
      { id: "b", services: [BATTERY] },
    ]);
    expect([lists.at(-1)?.map(({ id }) => id), batteries.at(-1)?.map(({ id }) => id)]).toEqual([["a"], ["b"]]);
    stops.push(scanDevices({}, hear));
    await settled();
    expect(radio.scanning).toEqual([]);
    for (const stop of stops) stop();
    await settled();
    expect(radio.scanning).toBeNull();
  });

  test("a refusal reaches onError, and the scan is over", async () => {
    app();
    radio.state = "denied";
    const errors: string[] = [];
    scanDevices({ onError: ({ code }) => errors.push(code) }, hear);
    await settled();
    expect(errors).toEqual(["PERMISSION_DENIED"]);
    expect(host.subscriptions("bluetooth", "devices")).toBe(0);
    radio.state = "on";
    scanDevices({ onError: ({ code }) => errors.push(code) }, hear);
    await settled();
    expect(radio.scanning).toEqual([]);
    host.emit("bluetooth", "scanError", { code: "INTERNAL", message: "the system ended the scan" });
    expect(errors).toEqual(["PERMISSION_DENIED", "INTERNAL"]);
  });
});

describe("the browser's own list", () => {
  test("offers what announces one of the services, and may be closed", async () => {
    page(strap());
    expect(await pickDevice({ services: [RATE, BATTERY], optionalServices: ["180a"] })).toEqual({
      id: "strap",
      name: "Strap",
      rssi: null,
      services: [],
    });
    expect(browser.asked).toEqual({
      filters: [
        { services: ["0000180d-0000-1000-8000-00805f9b34fb"] },
        { services: ["0000180f-0000-1000-8000-00805f9b34fb"] },
      ],
      optionalServices: ["0000180a-0000-1000-8000-00805f9b34fb"],
    });
    await pickDevice();
    expect(browser.asked).toEqual({ acceptAllDevices: true, optionalServices: [] });
    browser.chooses = null;
    expect(await pickDevice({ services: [RATE] })).toBeNull();
  });

  test("an id the page did not choose is not connected", async () => {
    page(strap());
    expect(await failure(connectDevice("somebody"))).toBe("NOT_FOUND choose the device with pickDevice first");
  });
});

describe("where it works", () => {
  const calls = ["getState", "startScan", "pickDevice", "connect"] as const;
  const supported = () => calls.filter((call) => bluetooth.isSupported(call));
  const as = (platform: Platform, declared: { methods: string[] } | null) => {
    const methods = Object.fromEntries((declared?.methods ?? []).map((method) => [method, () => null]));
    host = installMockHost({ platform, plugins: declared ? { bluetooth: { methods } } : {} });
  };

  test("phones scan, Chrome has its list, and desktops, Safari and Firefox have neither yet", async () => {
    as("ios", manifest.ios);
    expect(supported()).toEqual(["getState", "startScan", "connect"]);
    host.uninstall();
    as("android", manifest.android);
    expect(supported()).toEqual(["getState", "startScan", "connect"]);
    host.uninstall();
    for (const desktop of ["macos", "windows", "linux"] as const) {
      as(desktop, manifest.desktop);
      expect(supported()).toEqual([]);
      host.uninstall();
    }
    page(strap());
    expect(supported()).toEqual(["getState", "pickDevice", "connect"]);
    expect(await bluetooth.getState()).toEqual({ state: "on" });
    delete browserNavigator.bluetooth;
    expect(supported()).toEqual(["getState"]);
    expect(await bluetooth.getState()).toEqual({ state: "unsupported" });
  });

  test("only the list of a scan may be merged", () => {
    expect(manifest.coalesce).toEqual(["devices"]);
    expect(manifest.events).toEqual([...bluetooth.events]);
    expect(manifest.methods).toEqual([...bluetooth.methods]);
  });
});
