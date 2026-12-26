import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { BRIDGE_PLUGIN, CANCEL, LISTEN } from "../../../packages/core/src/protocol.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { createDispatcher, type Dispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import type { NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import manifest from "../native-plugin.json";
import { createDesktopBluetooth } from "../src/desktop.ts";
import type { BluetoothEvents } from "../src/index.ts";
import type { ScriptedDevice } from "./scriptedBluetooth.ts";

interface ShellArgs {
  id: string;
  services: string[];
  service: string;
  characteristic: string;
  value: string;
  response: boolean;
  on: boolean;
}

const EVENTS = manifest.events;
const LOST = "the connection was lost";
/** What one write without a response takes here. */
export const ROOM = 182;

/** A Mac whose shell is a script (the answers of native/desktop/src/bluetooth.rs), with the plugin's own code over it. */
export class ScriptedMac {
  /** The calls to the shell that a device does not log itself. */
  readonly asked: string[] = [];
  readonly heard: { window: number; event: string; data: unknown }[] = [];
  scanning: string[] | null = null;
  authorization = 3;
  state = 5;
  usageText = true;
  /** Ops that the next device call gets no answer to until its connection ends, and ops that fail once. */
  readonly holds = new Set<string>();
  readonly fails = new Set<string>();
  /** The person's answer to the system's question whether to pair, where a test does not leave it open. */
  pairs = true;
  host!: MockHost;
  readonly #devices: Map<string, ScriptedDevice>;
  readonly #linked = new Set<string>();
  readonly #opening = new Map<string, PromiseWithResolvers<null>>();
  readonly #held: PromiseWithResolvers<null>[] = [];
  readonly #dispatcher: Dispatcher;
  #news: (event: NativeEvent) => void = () => {};
  #calls = 0;

  constructor(...devices: ScriptedDevice[]) {
    this.#devices = new Map(devices.map((device) => [device.id, device]));
    this.#dispatcher = createDispatcher([createDesktopBluetooth()], {
      app: { id: "dev.test", name: "Test", version: "1.0.0" },
      appDataDir: "/nonexistent",
      registerFile: () => ({ url: "", mime: "", size: 0 }),
      emit: (window, { event, data }) => {
        this.heard.push({ window, event, data });
        if (window === 1) this.host?.emit("bluetooth", event, data);
      },
      shell: async (op, args) => this.#shell(op.replace("bluetooth.", ""), args as unknown as ShellArgs),
      onNativeEvent: (_type, listener) => {
        this.#news = listener;
        return () => {};
      },
    });
  }

  /** The page of window 1 is the one that the tested functions run in. */
  install(): MockHost {
    const method =
      (name: string) =>
      (args: unknown, _host: MockHost, _scope: unknown, signal?: AbortSignal): Promise<unknown> =>
        this.call(name, args, { signal });
    this.host = installMockHost({
      platform: "macos",
      plugins: {
        bluetooth: {
          events: EVENTS,
          methods: Object.fromEntries(manifest.desktop.methods.map((name) => [name, method(name)])),
        },
      },
    });
    this.listen(1);
    return this.host;
  }

  listen(window: number, doc?: string) {
    for (const event of EVENTS) void this.call(LISTEN, { event }, { window, doc });
  }

  /** `doc`: the page load of the window that calls; another one is a reload. */
  async call(
    method: string,
    args?: unknown,
    { window = 1, doc = "first-page", signal }: { window?: number; doc?: string; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const id = ++this.#calls;
    signal?.addEventListener("abort", () => {
      const cancel = { v: 1, id: ++this.#calls, doc, plugin: BRIDGE_PLUGIN, method: CANCEL, args: { id } };
      void this.#dispatcher.handle(JSON.stringify(cancel), window);
    });
    const request = { v: 1, id, doc, plugin: "bluetooth", method, args };
    const response = await this.#dispatcher.handle(JSON.stringify(request), window);
    if (response.ok) return response.result;
    throw AkanNativeError.fromBody(response.error);
  }

  /** The window is closed. */
  close(window: number) {
    this.#dispatcher.reset(window);
  }

  /** What the page of a window was told of one event. */
  told<Event extends keyof BluetoothEvents>(window: number, event: Event): BluetoothEvents[Event][] {
    return this.heard
      .filter((each) => each.window === window && each.event === event)
      .map(({ data }) => data as BluetoothEvents[Event]);
  }

  /** CBManagerState 4 is off, 1 a reset of the system's Bluetooth, 5 on. */
  turn(state: number, authorization = this.authorization) {
    this.state = state;
    this.authorization = authorization;
    if (state !== 5) {
      this.scanning = null;
      this.#linked.clear();
      this.#opening.clear();
    }
    this.#news({ type: "bluetooth", event: "state", authorization, state });
  }

  advertise(id: string, services: string[], { name = null, rssi = -60 }: { name?: string | null; rssi?: number } = {}) {
    if (this.scanning) this.#news({ type: "bluetooth", event: "found", id, name, rssi, services });
  }

  /** The system gives the scan up. */
  endsScan(message: string) {
    this.scanning = null;
    this.#news({ type: "bluetooth", event: "scanError", code: "INTERNAL", message });
  }

  /** The device has other services now. */
  renew(id: string) {
    this.#news({ type: "bluetooth", event: "changed", id });
  }

  #shell(op: string, args: ShellArgs): unknown {
    const device = this.#devices.get(args?.id);
    if (device) return this.#deviceOp(op, args, device);
    this.asked.push(op);
    switch (op) {
      case "open":
        if (!this.usageText)
          throw new AkanNativeError("INTERNAL", "Info.plist has no NSBluetoothAlwaysUsageDescription");
        return { authorization: this.authorization, state: this.state };
      case "state":
        return { authorization: this.authorization, state: null };
      case "scan":
        if (this.fails.delete(op)) throw new AkanNativeError("INTERNAL", `${op} failed`);
        this.scanning = args.services;
        return null;
      case "still":
        this.scanning = null;
        return null;
      case "knows":
        return false;
      default:
        return null;
    }
  }

  #deviceOp(op: string, args: ShellArgs, device: ScriptedDevice): unknown {
    if (op === "knows") return true;
    if (op === "connect") return this.#connect(device);
    if (op === "cancel") {
      device.log.push("shut");
      device.notifying.clear();
      this.#linked.delete(device.id);
      this.#opening.get(device.id)?.reject(new AkanNativeError("NOT_FOUND", LOST));
      this.#opening.delete(device.id);
      return null;
    }
    if (!this.#linked.has(device.id)) throw new AkanNativeError("NOT_FOUND", LOST);
    if (this.fails.delete(op)) throw new AkanNativeError("INTERNAL", `${op} failed`);
    if (this.holds.delete(op)) {
      const held = Promise.withResolvers<null>();
      this.#held.push(held);
      return held.promise;
    }
    const key = `${args.service} ${args.characteristic}`;
    switch (op) {
      case "pair":
        device.log.push("pair");
        if (!this.pairs) throw new AkanNativeError("PERMISSION_DENIED", "the device was not paired");
        return null;
      case "discover":
        device.log.push("prepare");
        return { name: device.name, services: device.services };
      case "read":
        return { value: bytesToBase64(new Uint8Array(device.values.get(key) ?? [])) };
      case "room":
        return args.response ? 600 : ROOM;
      case "write":
        device.writes.push({ bytes: [...base64ToBytes(args.value)], response: args.response });
        return null;
      case "notify":
        if (args.on) device.log.push(`notify ${key.slice(4, 8)} ${key.slice(41, 45)}`);
        if (args.on) device.notifying.add(key);
        else device.notifying.delete(key);
        return null;
      default:
        throw new Error(`no op bluetooth.${op}`);
    }
  }

  #connect(device: ScriptedDevice): unknown {
    const { id } = device;
    if (this.state !== 5) throw new AkanNativeError("NOT_FOUND", "Bluetooth is off");
    device.log.push("open");
    device.onDrop = () => {
      if (!this.#linked.delete(id)) return;
      this.#news({ type: "bluetooth", event: "lost", id, code: "NOT_FOUND", message: LOST });
      for (const { reject } of this.#held.splice(0)) reject(new AkanNativeError("NOT_FOUND", LOST));
    };
    device.onBack = () => {
      const opening = this.#opening.get(id);
      if (!opening) return;
      this.#opening.delete(id);
      this.#linked.add(id);
      opening.resolve(null);
    };
    device.onValue = (service, characteristic, bytes) => {
      const value = bytesToBase64(new Uint8Array(bytes));
      this.#news({ type: "bluetooth", event: "value", id, service, characteristic, value });
    };
    if (device.inReach) {
      this.#linked.add(id);
      return null;
    }
    const opening = Promise.withResolvers<null>();
    this.#opening.set(id, opening);
    return opening.promise;
  }
}
