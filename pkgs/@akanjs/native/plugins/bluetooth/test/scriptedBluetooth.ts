import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { AkanNativeError, type Platform } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import type { BluetoothService, CharacteristicAddress, CharacteristicProperty } from "../src/index.ts";
import { BluetoothLink, type LinkDriver, type LinkFailure, type LinkState } from "../src/link.ts";
import { fullUuid } from "../src/uuid.ts";
import type { WebBluetooth, WebCharacteristic, WebDevice, WebServer, WebService } from "../src/webBluetooth.ts";

export interface ScriptedCharacteristic {
  properties: CharacteristicProperty[];
  value?: number[];
}

export interface ScriptedDeviceOptions {
  id: string;
  name?: string;
  /** By short UUID: `{ "180d": { "2a37": { properties: ["notify"] } } }`. */
  services: Record<string, Record<string, ScriptedCharacteristic>>;
}

const long = (uuid: string) => fullUuid(uuid, "uuid");
const keyOf = (service: string, characteristic: string) => `${long(service)} ${long(characteristic)}`;

/** A device made of a script: what it offers, what it sends, and when its link is lost. */
export class ScriptedDevice {
  readonly id: string;
  readonly name: string | null;
  readonly services: BluetoothService[];
  readonly values = new Map<string, number[]>();
  readonly notifying = new Set<string>();
  /** Every write as it reached the device. */
  readonly writes: { bytes: number[]; response: boolean }[] = [];
  /** What the radio did with it, in order. */
  readonly log: string[] = [];
  inReach = true;
  onDrop: () => void = () => {};
  onBack: () => void = () => {};
  onValue: (service: string, characteristic: string, bytes: number[]) => void = () => {};

  constructor({ id, name, services }: ScriptedDeviceOptions) {
    this.id = id;
    this.name = name ?? null;
    this.services = Object.entries(services).map(([uuid, characteristics]) => ({
      uuid: long(uuid),
      characteristics: Object.entries(characteristics).map(([each, { properties, value }]) => {
        if (value) this.values.set(keyOf(uuid, each), value);
        return { uuid: long(each), properties };
      }),
    }));
  }

  has(key: string) {
    return this.services.some(({ uuid, characteristics }) =>
      characteristics.some((each) => `${uuid} ${each.uuid}` === key),
    );
  }

  /** The device sends a value by itself; whether anybody had asked for it. */
  send(service: string, characteristic: string, bytes: number[]): boolean {
    if (!this.notifying.has(keyOf(service, characteristic))) return false;
    this.onValue(long(service), long(characteristic), bytes);
    return true;
  }

  drop() {
    this.inReach = false;
    this.notifying.clear();
    this.onDrop();
  }

  back() {
    this.inReach = true;
    this.onBack();
  }
}

export const RATE = "180d";
export const MEASUREMENT = "2a37";
export const BATTERY = "180f";
export const LEVEL = "2a19";
export const UART = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
export const INTO = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

export const strap = (id = "strap") =>
  new ScriptedDevice({
    id,
    name: "Strap",
    services: {
      [RATE]: { [MEASUREMENT]: { properties: ["notify"] }, "2a39": { properties: ["write"] } },
      [BATTERY]: { [LEVEL]: { properties: ["read", "notify"], value: [87] } },
      [UART]: { [INTO]: { properties: ["write", "writeWithoutResponse"] } },
    },
  });

/** Lets what waits for an answer go on, without a timer. */
export const settled = async () => {
  for (let turn = 0; turn < 60; turn++) await Promise.resolve();
};

export const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  return error instanceof AkanNativeError ? `${error.code} ${error.message}` : error;
};

/** The native side of the plugin in the mock host, with scripted devices in place of a radio. */
export class ScriptedBluetooth {
  readonly links = new Map<string, BluetoothLink>();
  scanning: string[] | null = null;
  state: "on" | "off" | "prompt" | "denied" = "on";
  host!: MockHost;
  readonly #devices: Map<string, ScriptedDevice>;

  constructor(...devices: ScriptedDevice[]) {
    this.#devices = new Map(devices.map((device) => [device.id, device]));
  }

  install(platform: Platform): MockHost {
    this.host = installMockHost({
      platform,
      plugins: {
        bluetooth: {
          events: ["state", "devices", "scanError", "connection", "values"],
          methods: {
            getState: () => ({ state: this.state }),
            startScan: ({ services }: { services: string[] }) => {
              if (this.state === "denied") throw new AkanNativeError("PERMISSION_DENIED", "Bluetooth was refused");
              this.scanning = services;
            },
            stopScan: () => {
              this.scanning = null;
            },
            connect: (options: { id: string; reconnect: boolean }) => this.#connect(options),
            disconnect: ({ id }: { id: string }) => {
              this.links.get(id)?.close();
              this.links.delete(id);
            },
            read: (address: CharacteristicAddress) => ({
              value: bytesToBase64(new Uint8Array(this.#device(address).values.get(this.#key(address)) ?? [])),
            }),
            write: ({ value, response, ...address }: CharacteristicAddress & { value: string; response?: boolean }) => {
              this.#device(address).writes.push({ bytes: [...base64ToBytes(value)], response: response ?? true });
            },
            subscribe: (address: CharacteristicAddress) => {
              this.#device(address).notifying.add(this.#key(address));
              this.links.get(address.id)?.subscribed(this.#key(address));
            },
            unsubscribe: (address: CharacteristicAddress) => {
              this.#devices.get(address.id)?.notifying.delete(this.#key(address));
              this.links.get(address.id)?.unsubscribed(this.#key(address));
            },
          },
        },
      },
    });
    return this.host;
  }

  /** What the radio hears of its devices, as the native code tells it. */
  advertise(devices: { id: string; name?: string; rssi?: number; services: string[] }[]) {
    return this.host.emit("bluetooth", "devices", {
      devices: devices.map(({ id, name = null, rssi = -60, services }) => ({
        id,
        name,
        rssi,
        services: services.map(long),
      })),
    });
  }

  #key = ({ service, characteristic }: CharacteristicAddress) => `${service} ${characteristic}`;

  #device(address: CharacteristicAddress): ScriptedDevice {
    const device = this.#devices.get(address.id);
    if (!device || !this.links.get(address.id)?.connected)
      throw new AkanNativeError("NOT_FOUND", "the device is not connected now", { retryable: true });
    if (!device.has(this.#key(address)))
      throw new AkanNativeError("NOT_FOUND", `the device has no ${this.#key(address)}`);
    return device;
  }

  #connect({ id, reconnect }: { id: string; reconnect: boolean }) {
    const device = this.#devices.get(id);
    if (!device) throw new AkanNativeError("NOT_FOUND", "no device with this id");
    const answer = { name: device.name, services: device.services };
    if (this.links.get(id)?.connected) return answer;
    const { promise, resolve, reject } = Promise.withResolvers<typeof answer>();
    const link: BluetoothLink = new BluetoothLink(
      new ScriptedDriver(device, {
        link: () => link,
        answer: (failure) => {
          if (!failure) return resolve(answer);
          this.links.delete(id);
          reject(new AkanNativeError(failure.code, failure.message));
        },
        tell: (state) => {
          if (state === "disconnected") this.links.delete(id);
          this.host.emit("bluetooth", "connection", { id, state, services: device.services });
        },
      }),
      reconnect,
    );
    device.onValue = (service, characteristic, bytes) =>
      this.host.emit("bluetooth", "values", {
        values: [{ id, service, characteristic, value: bytesToBase64(new Uint8Array(bytes)) }],
      });
    this.links.set(id, link);
    link.start();
    return promise;
  }
}

interface DriverHost {
  link(): BluetoothLink;
  answer(failure: LinkFailure | null): void;
  tell(state: LinkState): void;
}

class ScriptedDriver implements LinkDriver {
  readonly answer: LinkDriver["answer"];
  readonly tell: LinkDriver["tell"];
  readonly #device: ScriptedDevice;
  readonly #host: DriverHost;

  constructor(device: ScriptedDevice, host: DriverHost) {
    this.#device = device;
    this.#host = host;
    this.answer = host.answer;
    this.tell = host.tell;
  }

  open(again: boolean) {
    this.#device.log.push(again ? "open again" : "open");
    this.#device.onDrop = () => this.#host.link().lost({ code: "NOT_FOUND", message: "the connection was lost" });
    this.#device.onBack = () => this.#host.link().opened();
    if (this.#device.inReach) queueMicrotask(() => this.#host.link().opened());
  }
  prepare() {
    this.#device.log.push("prepare");
    queueMicrotask(() => this.#host.link().prepared());
  }
  notify(key: string) {
    this.#device.log.push(`notify ${key.slice(4, 8)} ${key.slice(41, 45)}`);
    this.#device.notifying.add(key);
    queueMicrotask(() => this.#host.link().notified());
  }
  waitFor(ms: number) {
    this.#device.log.push(`wait ${ms}`);
  }
  shut() {
    this.#device.log.push("shut");
    this.#device.notifying.clear();
    this.#device.onDrop = this.#device.onBack = () => {};
  }
}

/** The same devices behind `navigator.bluetooth`. */
export class ScriptedBrowser extends EventTarget implements WebBluetooth {
  /** What requestDevice was asked, last. */
  asked: unknown;
  /** The id the person chooses; null closes the list. */
  chooses: string | null | undefined;
  /** The page gets the same object for a device each time, as the specification says. */
  readonly #devices: Map<ScriptedDevice, WebDevice>;

  constructor(...devices: ScriptedDevice[]) {
    super();
    this.#devices = new Map(devices.map((device) => [device, new BrowserDevice(device)]));
  }

  getAvailability = async () => true;

  async requestDevice(options: Parameters<WebBluetooth["requestDevice"]>[0]): Promise<WebDevice> {
    this.asked = options;
    if (this.chooses === null) throw new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
    const wanted = "filters" in options ? options.filters.flatMap((filter) => filter.services) : [];
    const chosen = [...this.#devices].find(
      ([{ id, services }]) =>
        (this.chooses === undefined || id === this.chooses) &&
        (wanted.length === 0 || services.some(({ uuid }) => wanted.includes(uuid))),
    );
    if (!chosen) throw new DOMException("No device", "NotFoundError");
    return chosen[1];
  }
}

class BrowserDevice extends EventTarget implements WebDevice {
  readonly id: string;
  readonly name?: string;
  readonly gatt: WebServer;

  constructor(device: ScriptedDevice) {
    super();
    this.id = device.id;
    if (device.name) this.name = device.name;
    let characteristics = new Map<string, BrowserCharacteristic>();
    const gatt = {
      connected: false,
      connect: async () => {
        device.log.push("open");
        if (!device.inReach) throw new DOMException("Bluetooth Device is no longer in range.", "NetworkError");
        gatt.connected = true;
        device.onDrop = () => {
          gatt.connected = false;
          this.dispatchEvent(new Event("gattserverdisconnected"));
        };
        return gatt;
      },
      disconnect: () => {
        device.log.push("shut");
        gatt.connected = false;
        device.notifying.clear();
      },
      getPrimaryServices: async (): Promise<WebService[]> => {
        device.log.push("prepare");
        //? As in Chrome: each connection brings new objects, and the old ones stay silent.
        characteristics = new Map();
        return device.services.map(({ uuid, characteristics: own }) => ({
          uuid,
          getCharacteristics: async () =>
            own.map((each) => {
              const made = new BrowserCharacteristic(device, uuid, each.uuid, each.properties);
              characteristics.set(`${uuid} ${each.uuid}`, made);
              return made;
            }),
        }));
      },
    };
    device.onValue = (service, characteristic, bytes) =>
      characteristics.get(`${service} ${characteristic}`)?.tell(bytes);
    this.gatt = gatt;
  }
}

class BrowserCharacteristic extends EventTarget implements WebCharacteristic {
  readonly uuid: string;
  readonly properties: Record<CharacteristicProperty, boolean>;
  value?: DataView;
  readonly #device: ScriptedDevice;
  readonly #key: string;

  constructor(device: ScriptedDevice, service: string, uuid: string, properties: CharacteristicProperty[]) {
    super();
    this.uuid = uuid;
    this.#device = device;
    this.#key = `${service} ${uuid}`;
    const has = (property: CharacteristicProperty) => properties.includes(property);
    this.properties = {
      read: has("read"),
      write: has("write"),
      writeWithoutResponse: has("writeWithoutResponse"),
      notify: has("notify"),
      indicate: has("indicate"),
    };
  }

  tell(bytes: number[]) {
    this.value = new DataView(new Uint8Array(bytes).buffer);
    this.dispatchEvent(new Event("characteristicvaluechanged"));
  }

  async readValue() {
    return new DataView(new Uint8Array(this.#device.values.get(this.#key) ?? []).buffer);
  }

  async writeValueWithResponse(value: BufferSource) {
    this.#write(value, true);
  }

  async writeValueWithoutResponse(value: BufferSource) {
    this.#write(value, false);
  }

  #write(value: BufferSource, response: boolean) {
    const bytes = ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value);
    if (bytes.length > 512) throw new DOMException("Value can't exceed 512 bytes.", "InvalidModificationError");
    this.#device.writes.push({ bytes: [...bytes], response });
  }

  async startNotifications() {
    this.#device.log.push(`notify ${this.#key.slice(4, 8)} ${this.uuid.slice(4, 8)}`);
    this.#device.notifying.add(this.#key);
    return this;
  }

  async stopNotifications() {
    this.#device.notifying.delete(this.#key);
    return this;
  }
}
