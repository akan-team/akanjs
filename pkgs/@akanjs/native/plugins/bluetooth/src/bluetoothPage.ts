import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { ComputerRadio } from "./computerRadio.ts";
import { DeviceSession, refusal, type SessionPage } from "./deviceSession.ts";
import { BluetoothHub } from "./hub.ts";
import type { BluetoothEvents } from "./index.ts";
import type { DeviceOffer } from "./sharedDevice.ts";
import type { ScanUser } from "./sharedScan.ts";
import { fullUuids } from "./uuid.ts";

type Emit = <Event extends Exclude<keyof BluetoothEvents, "state">>(event: Event, data: BluetoothEvents[Event]) => void;

/** What one page of the app scans for and is connected to. Another window's page has its own, over the same radio. */
export class BluetoothPage implements SessionPage {
  readonly emit: Emit;
  readonly hub: BluetoothHub<DeviceSession>;
  readonly #radio: ComputerRadio;
  #scans = 0;

  constructor(radio: ComputerRadio, emit: Emit) {
    this.#radio = radio;
    this.emit = emit;
    const looker: ScanUser = {
      told: (devices) => emit("devices", { devices }),
      failed: ({ code, message }) => {
        this.hub.still();
        emit("scanError", { code, message });
      },
    };
    const scanner = {
      startScan: (services: string[]) => radio.scan.start(looker, services),
      stopScan: () => radio.scan.stop(looker),
    };
    this.hub = new BluetoothHub(scanner, radio.on);
  }

  device(id: string) {
    return this.#radio.device(id);
  }

  ended(id: string) {
    this.hub.ended(id);
  }

  async scan(services: string[], signal?: AbortSignal): Promise<void> {
    const wanted = fullUuids(services);
    const scan = ++this.#scans;
    await this.#radio.allowed();
    signal?.throwIfAborted();
    if (scan === this.#scans) this.hub.scan(wanted);
  }

  still() {
    this.#scans++;
    this.hub.still();
  }

  async connect(
    { id, ...wants }: { id: string; reconnect: boolean; bond: boolean },
    signal?: AbortSignal,
  ): Promise<DeviceOffer> {
    await this.#radio.allowed();
    const known = await this.#radio.knows(id);
    signal?.throwIfAborted();
    const existing = this.hub.session(id);
    if (existing) {
      if (wants.reconnect) existing.link.keep();
      return await existing.connect();
    }
    if (!this.hub.on) throw refusal({ code: "NOT_FOUND", message: "Bluetooth is off" });
    if (!known) throw new AkanNativeError("NOT_FOUND", "no device with this id was found on this computer");
    const session = new DeviceSession(id, wants, this);
    const connected = session.connect();
    this.hub.open(id, session);
    return await connected;
  }

  session(id: string): DeviceSession {
    const session = this.hub.session(id);
    if (!session) throw new AkanNativeError("NOT_FOUND", "the device is not connected");
    return session;
  }

  leave() {
    this.#scans++;
    this.hub.leave();
  }
}
