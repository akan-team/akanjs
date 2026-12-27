import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { AkanNativeError, type Plugin } from "../../../packages/core/src/index.ts";
import type { BluetoothApi, BluetoothEvents, BluetoothService } from "./index.ts";
import { fullUuid, shortUuid } from "./uuid.ts";

/** - reconnecting: the link was lost and is looked for. - disconnected: it is over; connect again for a new one. */
export type ConnectionState = "connected" | "reconnecting" | "disconnected";

export interface ConnectOptions {
  /** Look for the device again each time it is lost, until `disconnect`. Default false. */
  reconnect?: boolean;
  /** Pair first. iOS and macOS leave it out: they ask by themselves when a protected value is read. Default false. */
  bond?: boolean;
  signal?: AbortSignal;
}

export interface WriteOptions {
  /**
   * Whether the device confirms. Default: yes where the characteristic can. Without, a value goes faster and in pieces
   * of the packet size (20 bytes in a browser, which does not tell it); with, up to 512 bytes reach the device as one.
   */
  response?: boolean;
  signal?: AbortSignal;
}

/** A device that is connected. Services and characteristics are named as in `services`, "180d" and "2a37". */
export interface BluetoothConnection {
  readonly id: string;
  readonly name: string | null;
  /** What the device offers now: it may change over a reconnect. */
  readonly services: BluetoothService[];
  read(service: string, characteristic: string): Promise<DataView>;
  /** Any length. Resolves once the whole value is sent, and confirmed where the device does that. */
  write(
    service: string,
    characteristic: string,
    value: ArrayBuffer | ArrayBufferView,
    options?: WriteOptions,
  ): Promise<void>;
  /** Every value the device sends, in order. Resolves once the device sends them, with the function that ends it. */
  subscribe(service: string, characteristic: string, onValue: (value: DataView) => void): Promise<() => void>;
  /** Calls back with the state now and with each new one. After "connected" the subscriptions are set again already. */
  onState(onState: (state: ConnectionState) => void): () => void;
  disconnect(): Promise<void>;
}

interface Subscription {
  listeners: Set<(value: DataView) => void>;
  on: Promise<void>;
}

const keyOf = (service: string, characteristic: string) => `${service} ${characteristic}`;

const shortServices = (services: BluetoothService[]): BluetoothService[] =>
  services.map(({ uuid, characteristics }) => ({
    uuid: shortUuid(uuid),
    characteristics: characteristics.map((each) => ({ ...each, uuid: shortUuid(each.uuid) })),
  }));

const bytesOf = (value: ArrayBuffer | ArrayBufferView) =>
  ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value);

/** One device, however many connectDevice calls share it: an effect that React runs twice must not end the second. */
interface SharedLink {
  users: number;
  state: ConnectionState;
  services: BluetoothService[];
  subscriptions: Map<string, Subscription>;
  /** One for each connection the page holds of this device. */
  tells: Set<(state: ConnectionState) => void>;
}

export class DeviceConnections {
  readonly #plugin: Plugin<BluetoothApi, BluetoothEvents>;
  readonly #links = new Map<string, SharedLink>();
  #listeners: (() => void)[] = [];

  constructor(plugin: Plugin<BluetoothApi, BluetoothEvents>) {
    this.#plugin = plugin;
  }

  async connect(id: string, { reconnect = false, bond = false, signal }: ConnectOptions): Promise<BluetoothConnection> {
    const link = this.#join(id);
    try {
      const options = { id, reconnect, bond };
      const { name, services } = await (signal
        ? this.#plugin.connect(options, { signal })
        : this.#plugin.connect(options));
      link.services = shortServices(services);
      return this.#connection(id, name, link);
    } catch (error) {
      if (this.#leave(id, link) && signal?.aborted) await this.#plugin.disconnect({ id });
      throw error;
    }
  }

  #join(id: string): SharedLink {
    const existing = this.#links.get(id);
    if (existing) {
      existing.users++;
      return existing;
    }
    //? Before the first connect goes out: what the device sends right after it is not lost then.
    if (this.#links.size === 0) this.#listen();
    const link: SharedLink = {
      users: 1,
      state: "connected",
      services: [],
      subscriptions: new Map(),
      tells: new Set(),
    };
    this.#links.set(id, link);
    return link;
  }

  /** Whether that was the last user of the link. */
  #leave(id: string, link: SharedLink): boolean {
    link.users--;
    if (link.users > 0 || this.#links.get(id) !== link) return false;
    this.#links.delete(id);
    if (this.#links.size === 0) {
      for (const stop of this.#listeners) stop();
      this.#listeners = [];
    }
    return true;
  }

  #listen() {
    this.#listeners = [
      this.#plugin.listen("connection", ({ id, state, services }) => {
        const link = this.#links.get(id);
        if (!link) return;
        link.state = state;
        if (state === "connected") link.services = shortServices(services);
        if (state === "disconnected") {
          link.users = 0;
          this.#leave(id, link);
        }
        for (const tell of [...link.tells]) tell(state);
      }),
      this.#plugin.listen("values", ({ values }) => {
        for (const { id, service, characteristic, value } of values) {
          const subscription = this.#links.get(id)?.subscriptions.get(keyOf(service, characteristic));
          if (!subscription) continue;
          const view = new DataView(base64ToBytes(value).buffer);
          for (const listener of [...subscription.listeners]) listener(view);
        }
      }),
    ];
  }

  #connection(id: string, name: string | null, link: SharedLink): BluetoothConnection {
    let closed = false;
    const stops = new Set<() => void>();
    const listeners = new Set<(state: ConnectionState) => void>();
    const tell = (state: ConnectionState) => {
      for (const listener of [...listeners]) listener(state);
    };
    link.tells.add(tell);
    const state = () => (closed ? "disconnected" : link.state);
    const address = (service: string, characteristic: string) => {
      //? The same id may be connected anew by now, and this connection must not reach into that one.
      if (state() === "disconnected") throw new AkanNativeError("NOT_FOUND", "the device is disconnected");
      return {
        id,
        service: fullUuid(service, "service"),
        characteristic: fullUuid(characteristic, "characteristic"),
      };
    };
    return {
      id,
      name,
      get services() {
        return link.services;
      },
      read: async (service, characteristic) => {
        const { value } = await this.#plugin.read(address(service, characteristic));
        return new DataView(base64ToBytes(value).buffer);
      },
      write: async (service, characteristic, value, { response, signal } = {}) => {
        const args = { ...address(service, characteristic), value: bytesToBase64(bytesOf(value)), response };
        await (signal ? this.#plugin.write(args, { signal }) : this.#plugin.write(args));
      },
      subscribe: async (service, characteristic, onValue) => {
        const stop = await this.#subscribe(link, address(service, characteristic), (value) => {
          if (!closed) onValue(value);
        });
        //? disconnect() came first and has gone through the stops already.
        if (closed) stop();
        else stops.add(stop);
        return stop;
      },
      onState: (onState) => {
        const listener = (next: ConnectionState) => onState(next);
        listeners.add(listener);
        onState(state());
        return () => listeners.delete(listener);
      },
      disconnect: async () => {
        if (state() === "disconnected") return;
        closed = true;
        link.tells.delete(tell);
        const last = this.#leave(id, link);
        for (const stop of stops) stop();
        const ended = last ? this.#plugin.disconnect({ id }) : Promise.resolve();
        tell("disconnected");
        await ended;
      },
    };
  }

  async #subscribe(
    link: SharedLink,
    address: { id: string; service: string; characteristic: string },
    onValue: (value: DataView) => void,
  ): Promise<() => void> {
    const key = keyOf(address.service, address.characteristic);
    const listener = (value: DataView) => onValue(value);
    let subscription = link.subscriptions.get(key);
    if (!subscription) {
      subscription = { listeners: new Set(), on: this.#plugin.subscribe(address) };
      link.subscriptions.set(key, subscription);
    }
    const { listeners, on } = subscription;
    listeners.add(listener);
    const stop = () => {
      if (!listeners.delete(listener) || listeners.size > 0 || link.subscriptions.get(key)?.listeners !== listeners)
        return;
      link.subscriptions.delete(key);
      if (this.#links.get(address.id) !== link) return;
      this.#plugin
        .unsubscribe(address)
        .catch((error: unknown) => console.warn("[akan-native] unsubscribe failed", error));
    };
    try {
      await on;
      return stop;
    } catch (error) {
      listeners.delete(listener);
      if (link.subscriptions.get(key)?.listeners === listeners) link.subscriptions.delete(key);
      throw error;
    }
  }
}
