import { afterEach, describe, expect, jest, test } from "bun:test";
import { type BluetoothDevice, connectDevice, pickDevice, scanDevices } from "../src/index.ts";
import {
  BATTERY,
  failure,
  INTO,
  LEVEL,
  MEASUREMENT,
  RATE,
  type ScriptedDevice,
  settled,
  strap,
  UART,
} from "./scriptedBluetooth.ts";
import { ROOM, ScriptedMac } from "./scriptedMac.ts";

const long = (uuid: string) => (uuid.length === 4 ? `0000${uuid}-0000-1000-8000-00805f9b34fb` : uuid);
const of = (id: string, service: string, characteristic: string) => ({
  id,
  service: long(service),
  characteristic: long(characteristic),
});
const [rate, level] = [of("strap", RATE, MEASUREMENT), of("strap", BATTERY, LEVEL)];
const connect = (id = "strap", reconnect = false) => ({ id, reconnect, bond: false });

let mac: ScriptedMac;
const start = (...devices: ScriptedDevice[]) => {
  mac = new ScriptedMac(...devices);
  mac.install();
  return mac;
};
/** Two windows, each with a page that listens. */
const two = (...devices: ScriptedDevice[]) => {
  start(...devices).listen(2);
  return { window: 2 };
};

afterEach(() => {
  jest.useRealTimers();
  mac.close(1);
  mac.close(2);
  mac.host.uninstall();
});

describe("the permission of a Mac", () => {
  test("getState asks nobody", async () => {
    start().authorization = 0;
    expect(await mac.call("getState")).toEqual({ state: "prompt" });
    mac.authorization = 2;
    expect(await mac.call("getState")).toEqual({ state: "denied" });
    expect(mac.asked).not.toContain("open");
    mac.authorization = 3;
    mac.state = 4;
    expect(await mac.call("getState")).toEqual({ state: "off" });
  });

  test("the first scan asks, and starts with the answer", async () => {
    start();
    mac.turn(0, 0);
    const stop = scanDevices({ services: [RATE] }, () => {});
    await settled();
    expect(mac.asked).toContain("open");
    expect(mac.scanning).toBeNull();
    mac.turn(5, 3);
    await settled();
    expect(mac.scanning).toEqual([long(RATE)]);
    stop();
    await settled();
    expect(mac.scanning).toBeNull();
  });

  test("a refusal is PERMISSION_DENIED for the call that asked and for the next", async () => {
    start(strap());
    mac.turn(0, 0);
    const asked = failure(mac.call("startScan", { services: [] }));
    await settled();
    mac.turn(3, 2);
    expect(await asked).toBe("PERMISSION_DENIED Bluetooth was refused");
    expect(await failure(connectDevice("strap"))).toBe("PERMISSION_DENIED Bluetooth was refused");
    expect(mac.told(1, "state")).toEqual([{ state: "denied" }]);
    expect(mac.scanning).toBeNull();
  });

  test("a scan that ended while the person was asked does not start", async () => {
    start();
    mac.turn(0, 0);
    const late = mac.call("startScan", { services: [] });
    await settled();
    await mac.call("stopScan");
    mac.turn(5, 3);
    await late;
    expect(mac.scanning).toBeNull();
  });

  test("a call the page gave up on by the answer starts nothing", async () => {
    start();
    mac.turn(0, 0);
    const controller = new AbortController();
    const asked = failure(mac.call("startScan", { services: [] }, { signal: controller.signal }));
    await settled();
    controller.abort();
    mac.turn(5, 3);
    expect(await asked).toBe("CANCELLED cancelled by the page");
    await settled();
    expect(mac.scanning).toBeNull();
  });

  test("the state that comes right behind the answer to the first question is not waited for", async () => {
    start();
    await settled();
    mac.state = 0;
    const scan = mac.call("startScan", { services: [] });
    mac.turn(5);
    await scan;
    expect(mac.scanning).toEqual([]);
  });

  test("a page that is gone by the answer starts nothing", async () => {
    const device = strap();
    start(device);
    mac.turn(0, 0);
    const calls = [mac.call("startScan", { services: [] }), mac.call("connect", connect())].map(failure);
    await settled();
    mac.close(1);
    mac.turn(5, 3);
    expect(await Promise.all(calls)).toEqual(Array(2).fill("CANCELLED the page that made this call is gone"));
    await settled();
    expect([mac.scanning, device.log]).toEqual([null, []]);
    const connecting = failure(mac.call("connect", connect(), { doc: "second-page" }));
    mac.close(1);
    expect(await connecting).toStartWith("CANCELLED");
    await settled();
    expect(device.log).toEqual([]);
  });

  test("without the usage text it says which one is missing; no Bluetooth LE is UNSUPPORTED", async () => {
    start().usageText = false;
    expect(await failure(mac.call("startScan", { services: [] }))).toBe(
      "INTERNAL Info.plist has no NSBluetoothAlwaysUsageDescription",
    );
    mac.usageText = true;
    mac.state = 2;
    expect(await failure(mac.call("startScan", { services: [] }))).toBe(
      "UNSUPPORTED this computer has no Bluetooth LE",
    );
    expect(await mac.call("getState")).toEqual({ state: "unsupported" });
    expect(await failure(pickDevice())).toStartWith("UNSUPPORTED");
  });
});

describe("Bluetooth switched off, and a Mac that sleeps", () => {
  test("off: nothing connects, a scan waits, and each change is told", async () => {
    start(strap());
    await settled();
    mac.turn(4);
    expect(await failure(connectDevice("strap"))).toBe("NOT_FOUND Bluetooth is off");
    await mac.call("startScan", { services: [] });
    expect(mac.scanning).toBeNull();
    mac.turn(5);
    expect(mac.scanning).toEqual([]);
    expect(mac.told(1, "state")).toEqual([{ state: "off" }, { state: "on" }]);
  });

  test("a sleep that resets Bluetooth: a connection ends, one that reconnects comes back with its values", async () => {
    const [device, lamp] = [strap(), strap("lamp")];
    start(device, lamp);
    const connection = await connectDevice("strap", { reconnect: true });
    const once = await connectDevice("lamp");
    const heard: (string | number)[] = [];
    connection.onState((state) => heard.push(state));
    once.onState((state) => heard.push(`lamp ${state}`));
    await connection.subscribe(RATE, MEASUREMENT, (value) => heard.push(value.getUint8(0)));
    device.notifying.clear();
    mac.turn(1);
    expect(heard).toEqual(["connected", "lamp connected", "reconnecting", "lamp disconnected"]);
    expect(await failure(mac.call("read", level))).toBe("NOT_FOUND the device is not connected now");
    mac.turn(5);
    await settled();
    device.send(RATE, MEASUREMENT, [64]);
    expect(heard.slice(4)).toEqual(["connected", 64]);
    expect(lamp.log).toEqual(["open", "prepare", "shut"]);
    await connection.disconnect();
  });
});

describe("a connection of a Mac", () => {
  test("comes back by itself, and sets its subscription again", async () => {
    const device = strap();
    start(device);
    const connection = await connectDevice("strap", { reconnect: true });
    const heard: (string | number)[] = [];
    connection.onState((state) => heard.push(state));
    await connection.subscribe(RATE, MEASUREMENT, (value) => heard.push(value.getUint8(0)));
    device.drop();
    expect(await failure(connection.read(BATTERY, LEVEL))).toBe("NOT_FOUND the device is not connected now");
    device.back();
    await settled();
    device.send(RATE, MEASUREMENT, [63]);
    expect(heard).toEqual(["connected", "reconnecting", "connected", 63]);
    expect(device.log).toEqual(["open", "prepare", "notify 180d 2a37", "open", "prepare", "notify 180d 2a37"]);
    await connection.disconnect();
    expect(device.log.at(-1)).toBe("shut");
  });

  test("a device out of reach at first ends the try after 30 seconds, and an aborted one at once", async () => {
    const device = strap();
    device.inReach = false;
    start(device);
    jest.useFakeTimers();
    const failed = failure(connectDevice("strap"));
    await settled();
    jest.advanceTimersByTime(29_999);
    await settled();
    expect(device.log).toEqual(["open"]);
    jest.advanceTimersByTime(1);
    expect(await failed).toBe("NOT_FOUND the device did not answer");
    expect(device.log).toEqual(["open", "shut"]);
    const controller = new AbortController();
    const aborted = failure(connectDevice("strap", { signal: controller.signal }));
    await settled();
    controller.abort();
    expect(await aborted).toStartWith("CANCELLED");
    await settled();
    expect(device.log).toEqual(["open", "shut", "open", "shut"]);
  });

  test("what waits for the device ends with the connection", async () => {
    const device = strap();
    start(device);
    await mac.call("connect", connect());
    const calls = [mac.call("read", level), mac.call("write", { ...of("strap", UART, INTO), value: "AQ==" })];
    device.drop();
    expect(await Promise.all(calls.map(failure))).toEqual(Array(2).fill("NOT_FOUND the connection was lost"));
    expect(await failure(mac.call("read", level))).toBe("NOT_FOUND the device is not connected");
    expect(await failure(mac.call("connect", connect("nobody")))).toBe(
      "NOT_FOUND no device with this id was found on this computer",
    );
  });

  test("a device that comes back does not answer what it was asked before", async () => {
    const device = strap();
    start(device);
    const connection = await connectDevice("strap", { reconnect: true });
    mac.holds.add("read");
    const read = failure(connection.read(BATTERY, LEVEL));
    await settled();
    device.drop();
    expect(await read).toBe("NOT_FOUND the connection was lost");
    device.back();
    await settled();
    mac.holds.add("discover");
    mac.renew("strap");
    device.drop();
    device.back();
    await settled();
    expect((await connection.read(BATTERY, LEVEL)).getUint8(0)).toBe(87);
    await connection.disconnect();
  });

  test("a write that waited for its turn does not go to the device that came back", async () => {
    const device = strap();
    start(device);
    await mac.call("connect", connect("strap", true));
    mac.holds.add("write");
    const write = { ...of("strap", UART, INTO), value: "AQ==" };
    const calls = [mac.call("write", write), mac.call("write", write)].map(failure);
    await settled();
    device.drop();
    device.back();
    expect(await Promise.all(calls)).toEqual(Array(2).fill("NOT_FOUND the connection was lost"));
    await settled();
    expect(mac.told(1, "connection").map(({ state }) => state)).toEqual(["reconnecting", "connected"]);
    expect(device.writes).toEqual([]);
  });

  test("an answer that Bluetooth switched off and on overtook is not taken for the next one's", async () => {
    const device = strap();
    start(device);
    await mac.call("connect", connect("strap", true));
    device.drop();
    await settled();
    device.log.length = 0;
    device.back();
    mac.turn(4);
    device.drop();
    mac.turn(5);
    await settled();
    device.back();
    await settled();
    expect(device.log).toEqual(["shut", "open", "prepare"]);
    expect(mac.told(1, "connection").map(({ state }) => state)).toEqual(["reconnecting", "connected"]);
  });

  test("services that cannot be read: a new connection, one for both pages", async () => {
    const device = strap();
    const second = two(device);
    jest.useFakeTimers();
    mac.fails.add("discover");
    const first = mac.call("connect", connect("strap", true));
    await settled();
    jest.advanceTimersByTime(500);
    await first;
    expect(device.log).toEqual(["open", "open", "prepare"]);
    await mac.call("connect", connect("strap", true), second);
    mac.fails.add("discover");
    mac.renew("strap");
    await settled();
    expect(device.log.slice(3)).toEqual(["open", "prepare"]);
    expect(mac.told(2, "connection").map(({ state }) => state)).toEqual(["reconnecting", "connected"]);
  });

  test("bond: paired before its services are read, and the person has more time than a device to answer", async () => {
    const device = strap();
    start(device);
    jest.useFakeTimers();
    mac.holds.add("pair");
    const asked = failure(mac.call("connect", { ...connect("strap", true), bond: true }));
    await settled();
    jest.advanceTimersByTime(59_000);
    device.drop();
    device.back();
    await settled();
    jest.advanceTimersByTime(500);
    expect(await asked).toBeNull();
    expect(device.log).toEqual(["open", "open", "pair", "prepare"]);
    device.drop();
    device.back();
    await settled();
    expect(device.log.slice(4)).toEqual(["open", "pair", "prepare"]);
  });

  test("bond: a person who refuses is not asked again", async () => {
    const device = strap();
    start(device).pairs = false;
    const asked = failure(mac.call("connect", { ...connect("strap", true), bond: true }));
    expect(await asked).toBe("PERMISSION_DENIED the device was not paired");
    expect(device.log).toEqual(["open", "pair", "shut"]);
  });

  test("a subscription that fails after a loss: a new connection, unless another page uses this one", async () => {
    for (const shared of [false, true]) {
      const device = strap();
      const second = two(device);
      jest.useFakeTimers();
      await mac.call("connect", connect("strap", true));
      await mac.call("subscribe", rate);
      if (shared) await mac.call("connect", connect("strap", true), second);
      device.log.length = 0;
      device.drop();
      mac.fails.add("notify");
      device.back();
      await settled();
      jest.advanceTimersByTime(500);
      await settled();
      const again = shared ? [] : ["open", "prepare"];
      expect(device.log).toEqual(["open", "prepare", ...again, "notify 180d 2a37"]);
      expect(mac.told(1, "connection").map(({ state }) => state)).toEqual(["reconnecting", "connected"]);
      jest.useRealTimers();
      mac.close(1);
      mac.close(2);
      mac.host.uninstall();
    }
  });

  test("a long value goes in pieces of what one write takes, 512 bytes at most", async () => {
    const device = strap();
    start(device);
    const connection = await connectDevice("strap");
    const bytes = Uint8Array.from({ length: 1030 }, (_, index) => index % 251);
    await connection.write(UART, INTO, bytes);
    await connection.write(UART, INTO, bytes.subarray(0, ROOM + 1), { response: false });
    expect(device.writes.map((write) => [write.bytes.length, write.response])).toEqual([
      [512, true],
      [512, true],
      [6, true],
      [ROOM, false],
      [1, false],
    ]);
    expect(device.writes.slice(0, 3).flatMap((write) => write.bytes)).toEqual([...bytes]);
    expect(await failure(connection.write(RATE, "2a39", bytes, { response: false }))).toBe(
      `INVALID_ARGS ${long("2a39")} takes no write without a response`,
    );
    expect(await failure(connection.subscribe(UART, INTO, () => {}))).toBe(
      `INVALID_ARGS ${INTO} sends no values by itself`,
    );
    await connection.disconnect();
  });

  test("new services are read again, and the subscription set again, on the same connection", async () => {
    const device = strap();
    start(device);
    const connection = await connectDevice("strap");
    const values: number[] = [];
    await connection.subscribe(RATE, MEASUREMENT, (value) => values.push(value.getUint8(0)));
    device.services.splice(1, 1);
    mac.renew("strap");
    await settled();
    expect(connection.services.map(({ uuid }) => uuid)).toEqual([RATE, UART]);
    device.send(RATE, MEASUREMENT, [1]);
    expect(values).toEqual([1]);
    expect(device.log).toEqual(["open", "prepare", "notify 180d 2a37", "prepare", "notify 180d 2a37"]);
    await connection.disconnect();
  });

  test("a device that comes back with new services is heard while its subscriptions are set again", async () => {
    const device = strap();
    start(device);
    const connection = await connectDevice("strap", { reconnect: true });
    const heard: (string | number)[] = [];
    connection.onState((state) => heard.push(state));
    await connection.subscribe(RATE, MEASUREMENT, (value) => heard.push(value.getUint8(0)));
    device.drop();
    mac.holds.add("notify");
    device.back();
    await settled();
    device.services.splice(1, 1);
    mac.renew("strap");
    await settled();
    device.send(RATE, MEASUREMENT, [1]);
    expect(heard).toEqual(["connected", "reconnecting", "connected", 1]);
    expect(connection.services.map(({ uuid }) => uuid)).toEqual([RATE, UART]);
    await connection.disconnect();
  });
});

describe("the pages of two windows", () => {
  test("a device both use is connected once, and each page gets its own values", async () => {
    const device = strap();
    const second = two(device);
    const offer = await mac.call("connect", connect());
    expect(await mac.call("connect", connect(), second)).toEqual(offer);
    await mac.call("subscribe", rate);
    await mac.call("subscribe", rate, second);
    await mac.call("subscribe", level, second);
    device.send(RATE, MEASUREMENT, [1]);
    device.send(BATTERY, LEVEL, [2]);
    expect(device.log).toEqual(["open", "prepare", "notify 180d 2a37", "notify 180f 2a19"]);
    expect([mac.told(1, "values").length, mac.told(2, "values").length]).toEqual([1, 2]);
    await mac.call("unsubscribe", rate);
    expect(device.send(RATE, MEASUREMENT, [3])).toBe(true);
    expect([mac.told(1, "values").length, mac.told(2, "values").length]).toEqual([1, 3]);
  });

  test("a closed window lets go of its own and leaves the other's", async () => {
    const [device, lamp] = [strap(), strap("lamp")];
    const second = two(device, lamp);
    await mac.call("connect", connect());
    await mac.call("connect", connect(), second);
    await mac.call("connect", connect("lamp"), second);
    await mac.call("subscribe", rate);
    await mac.call("subscribe", level, second);
    mac.close(2);
    await settled();
    expect(lamp.log.at(-1)).toBe("shut");
    expect(device.log).not.toContain("shut");
    expect([...device.notifying]).toEqual([`${rate.service} ${rate.characteristic}`]);
    expect(await mac.call("read", level)).toEqual({ value: "Vw==" });
    expect(mac.told(1, "connection")).toEqual([]);
    mac.close(1);
    expect(device.log.at(-1)).toBe("shut");
    await settled();
    expect(mac.asked.at(-1)).toBe("forget");
  });

  test("a reload is a new page: it has none of the old one's devices, and hears nothing of them", async () => {
    const device = strap();
    start(device);
    await mac.call("connect", connect());
    await mac.call("subscribe", rate);
    await mac.call("startScan", { services: [] });
    mac.listen(1, "second-page");
    await settled();
    expect([mac.scanning, device.log.at(-1), device.notifying.size]).toEqual([null, "shut", 0]);
    expect(await failure(mac.call("read", level, { doc: "second-page" }))).toBe(
      "NOT_FOUND the device is not connected",
    );
    expect([mac.told(1, "connection"), mac.told(1, "values")]).toEqual([[], []]);
  });

  test("a lost device: the page that wants it back has it, the other is told that it is over", async () => {
    const device = strap();
    const second = two(device);
    await mac.call("connect", connect());
    await mac.call("connect", connect("strap", true), second);
    await mac.call("subscribe", rate, second);
    device.drop();
    device.back();
    await settled();
    expect(mac.told(1, "connection").map(({ state }) => state)).toEqual(["disconnected"]);
    expect(mac.told(2, "connection").map(({ state }) => state)).toEqual(["reconnecting", "connected"]);
    expect(device.send(RATE, MEASUREMENT, [1])).toBe(true);
    expect([mac.told(1, "values").length, mac.told(2, "values").length]).toEqual([0, 1]);
  });

  test("their writes do not mix", async () => {
    const device = strap();
    const second = two(device);
    await mac.call("connect", connect());
    await mac.call("connect", connect(), second);
    const write = (byte: number) => ({
      ...of("strap", UART, INTO),
      value: Buffer.alloc(ROOM * 2 + 1, byte).toString("base64"),
      response: false,
    });
    await Promise.all([mac.call("write", write(1)), mac.call("write", write(2), second)]);
    expect(device.writes.map(({ bytes }) => bytes[0])).toEqual([1, 1, 1, 2, 2, 2]);
  });

  test("a scan that the system refuses is over for both, and says why", async () => {
    const second = two();
    await mac.call("startScan", { services: [] }, second);
    mac.fails.add("scan");
    await mac.call("startScan", { services: [] });
    await settled();
    for (const window of [1, 2])
      expect(mac.told(window, "scanError")).toEqual([{ code: "INTERNAL", message: "scan failed" }]);
    expect(mac.scanning).toBeNull();
    await mac.call("startScan", { services: [] });
    expect(mac.scanning).toEqual([]);
  });

  test("a scan that the system ends is over for both, and starts again when a page asks", async () => {
    const second = two();
    await mac.call("startScan", { services: [] });
    await mac.call("startScan", { services: [long(RATE)] }, second);
    mac.endsScan("the radio was taken");
    for (const window of [1, 2])
      expect(mac.told(window, "scanError")).toEqual([{ code: "INTERNAL", message: "the radio was taken" }]);
    expect(mac.scanning).toBeNull();
    await mac.call("startScan", { services: [long(RATE)] }, second);
    expect(mac.scanning).toEqual([long(RATE)]);
  });

  test("the scan is for both, each hears its own part, and it ends with the last", async () => {
    const second = two();
    const ids = (window: number) =>
      mac
        .told(window, "devices")
        .at(-1)
        ?.devices.map(({ id }: BluetoothDevice) => id);
    await mac.call("startScan", { services: [long(RATE)] });
    await mac.call("startScan", { services: [long(BATTERY)] }, second);
    expect(mac.scanning).toEqual([long(RATE), long(BATTERY)]);
    mac.advertise("strap", [long(RATE)], { name: "Strap" });
    mac.advertise("lamp", [long(BATTERY)]);
    expect([ids(1), ids(2)]).toEqual([["strap"], ["lamp"]]);
    await mac.call("startScan", { services: [] });
    expect(mac.scanning).toEqual([]);
    mac.advertise("other", []);
    expect([ids(1), ids(2)]).toEqual([["strap", "lamp", "other"], ["lamp"]]);
    mac.close(1);
    expect(mac.scanning).toEqual([long(BATTERY)]);
    await mac.call("stopScan", undefined, second);
    expect(mac.scanning).toBeNull();
  });
});

test("a UUID that is none never reaches Core Bluetooth, which would end the app over it", async () => {
  start();
  expect(await failure(mac.call("startScan", { services: ["heart_rate"] }))).toStartWith("INVALID_ARGS");
  expect(mac.asked).not.toContain("scan");
});
