import { errorMessage } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { BluetoothService, CharacteristicProperty } from "./index.ts";
import { BluetoothLink, type LinkDriver, type LinkFailure, type LinkState, LONGEST_VALUE, pieces } from "./link.ts";
import type { WebCharacteristic, WebDevice, WebServer } from "./webBluetooth.ts";

const FIRST_CONNECTION_MS = 30_000;
/** A browser does not tell the packet size, so without a response a piece is what every device takes in one. */
const SMALLEST_PACKET = 20;
const PROPERTIES: readonly CharacteristicProperty[] = ["read", "write", "writeWithoutResponse", "notify", "indicate"];

const keyOf = (service: string, characteristic: string) => `${service} ${characteristic}`;

interface Events {
  state(state: LinkState, services: BluetoothService[]): void;
  value(service: string, characteristic: string, value: DataView): void;
}

interface Waiting {
  resolve(): void;
  reject(error: AkanNativeError): void;
}

/** A device of Web Bluetooth, driven by the link: the browser itself neither reconnects nor notifies again. */
export class WebLink implements LinkDriver {
  readonly link: BluetoothLink;
  readonly #device: WebDevice;
  readonly #server: WebServer;
  readonly #events: Events;
  readonly #characteristics = new Map<string, { of: WebCharacteristic; listener: () => void }>();
  #services: BluetoothService[] = [];
  #waiting: Waiting[] = [];
  /** Counts open and shut: what an earlier attempt still answers belongs to nobody. */
  #attempt = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #deadline: ReturnType<typeof setTimeout> | undefined;
  /** Chrome refuses a second call to a device while one runs. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(device: WebDevice, server: WebServer, reconnect: boolean, events: Events) {
    this.#device = device;
    this.#server = server;
    this.#events = events;
    this.link = new BluetoothLink(this, reconnect);
  }

  get services() {
    return this.#services;
  }

  start() {
    this.#device.addEventListener("gattserverdisconnected", this.#onLost);
    this.#deadline = setTimeout(() => this.link.late(), FIRST_CONNECTION_MS);
    this.link.start();
  }

  /** Resolves once the device is connected: now, or after what is under way. */
  up(): Promise<void> {
    if (this.link.connected) return Promise.resolve();
    return new Promise((resolve, reject) => this.#waiting.push({ resolve, reject }));
  }

  find(service: string, characteristic: string): WebCharacteristic {
    if (!this.link.connected)
      throw new AkanNativeError("NOT_FOUND", "the device is not connected now", { retryable: true });
    const found = this.#characteristics.get(keyOf(service, characteristic));
    if (!found) throw new AkanNativeError("NOT_FOUND", `the device has no ${characteristic} in ${service}`);
    return found.of;
  }

  read(service: string, characteristic: string): Promise<DataView> {
    const of = this.find(service, characteristic);
    return this.#next(() => of.readValue());
  }

  write(
    service: string,
    characteristic: string,
    value: Uint8Array<ArrayBuffer>,
    response: boolean | undefined,
    signal?: AbortSignal,
  ) {
    const of = this.find(service, characteristic);
    const confirmed = response ?? of.properties.write;
    if (!(confirmed ? of.properties.write : of.properties.writeWithoutResponse))
      throw new AkanNativeError(
        "INVALID_ARGS",
        `${characteristic} takes no write with${confirmed ? "" : "out"} a response`,
      );
    return this.#next(async () => {
      for (const [start, end] of pieces(value.length, confirmed ? LONGEST_VALUE : SMALLEST_PACKET)) {
        signal?.throwIfAborted();
        const piece = value.subarray(start, end);
        await (confirmed ? of.writeValueWithResponse(piece) : of.writeValueWithoutResponse(piece));
      }
    });
  }

  async subscribe(service: string, characteristic: string) {
    const of = this.find(service, characteristic);
    if (!of.properties.notify && !of.properties.indicate)
      throw new AkanNativeError("INVALID_ARGS", `${characteristic} sends no values by itself`);
    await this.#next(() => of.startNotifications());
    this.link.subscribed(keyOf(service, characteristic));
  }

  async unsubscribe(service: string, characteristic: string) {
    const key = keyOf(service, characteristic);
    this.link.unsubscribed(key);
    const found = this.link.connected ? this.#characteristics.get(key) : undefined;
    if (found) await this.#next(() => found.of.stopNotifications());
  }

  open() {
    const attempt = this.#begin();
    this.#server.connect().then(
      () => attempt === this.#attempt && this.link.opened(),
      (error: unknown) => attempt === this.#attempt && this.link.lost(this.#failure(error)),
    );
  }

  prepare() {
    const attempt = this.#attempt;
    this.#find().then(
      () => attempt === this.#attempt && this.link.prepared(),
      (error: unknown) => attempt === this.#attempt && this.link.lost(this.#failure(error)),
    );
  }

  notify(key: string) {
    const attempt = this.#attempt;
    const found = this.#characteristics.get(key);
    if (!found) return this.link.notified();
    this.#next(() => found.of.startNotifications()).then(
      () => attempt === this.#attempt && this.link.notified(),
      (error: unknown) => attempt === this.#attempt && this.link.lost(this.#failure(error)),
    );
  }

  waitFor(ms: number) {
    this.#timer = setTimeout(() => this.link.waited(), ms);
  }

  shut() {
    this.#begin();
    clearTimeout(this.#deadline);
    this.#device.removeEventListener("gattserverdisconnected", this.#onLost);
    this.#forget();
    this.#server.disconnect();
  }

  answer(failure: LinkFailure | null) {
    clearTimeout(this.#deadline);
    this.#settle(failure);
  }

  tell(state: LinkState) {
    if (state === "connected") this.#settle(null);
    if (state === "disconnected") this.#settle({ code: "NOT_FOUND", message: "the device is disconnected" });
    this.#events.state(state, this.#services);
  }

  readonly #onLost = () => this.link.lost({ code: "NOT_FOUND", message: "the connection was lost" });

  #failure(error: unknown): LinkFailure {
    return { code: "NOT_FOUND", message: errorMessage(error) };
  }

  #settle(failure: LinkFailure | null) {
    for (const { resolve, reject } of this.#waiting.splice(0))
      if (failure)
        reject(new AkanNativeError(failure.code, failure.message, { retryable: failure.code === "NOT_FOUND" }));
      else resolve();
  }

  #begin(): number {
    clearTimeout(this.#timer);
    this.#queue = Promise.resolve();
    return ++this.#attempt;
  }

  #next<T>(run: () => Promise<T>): Promise<T> {
    const attempt = this.#attempt;
    const result = this.#queue.then(() => {
      if (attempt !== this.#attempt)
        throw new AkanNativeError("NOT_FOUND", "the connection was lost", { retryable: true });
      return run();
    });
    this.#queue = result.catch(() => {});
    return result;
  }

  #forget() {
    for (const { of, listener } of this.#characteristics.values())
      of.removeEventListener("characteristicvaluechanged", listener);
    this.#characteristics.clear();
  }

  /** Each time the device connects: the characteristics of an earlier connection answer nothing any more. */
  async #find() {
    const attempt = this.#attempt;
    this.#forget();
    const services: BluetoothService[] = [];
    for (const service of await this.#server.getPrimaryServices()) {
      const characteristics = await service.getCharacteristics();
      if (attempt !== this.#attempt) return;
      services.push({
        uuid: service.uuid,
        characteristics: characteristics.map((of) => ({
          uuid: of.uuid,
          properties: PROPERTIES.filter((property) => of.properties[property]),
        })),
      });
      for (const of of characteristics) this.#hear(service.uuid, of);
    }
    this.#services = services;
  }

  #hear(service: string, of: WebCharacteristic) {
    const key = keyOf(service, of.uuid);
    if (this.#characteristics.has(key)) return;
    const listener = () => {
      if (of.value) this.#events.value(service, of.uuid, of.value);
    };
    of.addEventListener("characteristicvaluechanged", listener);
    this.#characteristics.set(key, { of, listener });
  }
}
