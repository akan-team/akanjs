import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopContext, NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import type { BluetoothDevice, BluetoothState } from "./index.ts";
import type { LinkFailure } from "./link.ts";
import { type CharacteristicOf, SharedDevice } from "./sharedDevice.ts";
import { SharedScan } from "./sharedScan.ts";

/** CBManagerAuthorization and CBManagerState; null before the first question. */
interface ShellState {
  authorization: number;
  state: number | null;
}

type RadioEvent = NativeEvent &
  (
    | ({ event: "state" } & ShellState)
    | ({ event: "found" } & BluetoothDevice)
    | ({ event: "scanError" } & LinkFailure)
    | ({ event: "lost"; id: string } & LinkFailure)
    | { event: "changed"; id: string }
    | ({ event: "value"; id: string; value: string } & CharacteristicOf)
  );

type Settled = Exclude<BluetoothState, "prompt">;

const NOT_ASKED = 0;
const ALLOWED = 3;
/** By CBManagerState; what is left out, unknown and resetting, passes by itself. */
const STATES: Partial<Record<number, Settled>> = { 2: "unsupported", 3: "denied", 4: "off", 5: "on" };

/** undefined: the person has not answered yet, or the system does not know yet. */
const settled = ({ authorization, state }: ShellState): Settled | undefined => {
  if (authorization === NOT_ASKED) return undefined;
  return authorization === ALLOWED ? STATES[state ?? 0] : "denied";
};

/** The Bluetooth of the computer, which every window's page uses (native/desktop/src/bluetooth.rs). */
export class ComputerRadio {
  readonly scan: SharedScan;
  readonly #shell: DesktopContext["shell"];
  readonly #devices = new Map<string, SharedDevice>();
  /** What the system said last; it comes later than the answer to any question before it. */
  #now: ShellState | null = null;
  #waiting: ((state: Settled) => void)[] = [];
  #on = true;

  constructor(shell: DesktopContext["shell"]) {
    this.#shell = shell;
    this.scan = new SharedScan(shell);
  }

  get on() {
    return this.#on;
  }

  /** Asks nobody. */
  async state(): Promise<BluetoothState> {
    const now = (await this.#shell("bluetooth.state")) as ShellState;
    if (now.authorization === NOT_ASKED) return "prompt";
    return now.authorization === ALLOWED ? await this.#settled() : "denied";
  }

  /** Has the system tell of each change, where the person allowed Bluetooth before. */
  async watch(): Promise<void> {
    const { authorization } = (await this.#shell("bluetooth.state")) as ShellState;
    if (authorization === ALLOWED) await this.#shell("bluetooth.open");
  }

  /** Asks the person who was never asked. */
  async allowed(): Promise<void> {
    const state = await this.#settled();
    if (state === "denied") throw new AkanNativeError("PERMISSION_DENIED", "Bluetooth was refused");
    if (state === "unsupported") throw new AkanNativeError("UNSUPPORTED", "this computer has no Bluetooth LE");
  }

  async knows(id: string): Promise<boolean> {
    return (await this.#shell("bluetooth.knows", { id })) === true;
  }

  device(id: string): SharedDevice {
    const existing = this.#devices.get(id);
    if (existing) return existing;
    const device = new SharedDevice(id, this.#shell, () => this.#devices.delete(id));
    this.#devices.set(id, device);
    return device;
  }

  /** No page is left that could name a device it found. */
  forget() {
    this.#shell("bluetooth.forget").catch(() => {});
  }

  /** `told` hears whether Bluetooth is on, and the state once it is known. */
  heard(news: NativeEvent, told: (on: boolean, state: Settled | undefined) => void) {
    const event = news as RadioEvent;
    if (event.event === "found") return this.scan.heard(event);
    if (event.event === "scanError") return this.scan.failed(event);
    if (event.event !== "state") {
      const device = this.#devices.get(event.id);
      if (event.event === "lost") device?.lost(event);
      else if (event.event === "changed") device?.changed();
      else device?.value(event, event.value);
      return;
    }
    this.#now = event;
    this.#on = STATES[event.state ?? 0] === "on";
    const state = settled(event);
    told(this.#on, state);
    if (state) for (const go of this.#waiting.splice(0)) go(state);
  }

  /** Once the system knows the state: a moment after the first question, or after the person's answer. */
  async #settled(): Promise<Settled> {
    const opened = (await this.#shell("bluetooth.open")) as ShellState;
    const state = settled(this.#now ?? opened);
    return state ?? (await new Promise<Settled>((resolve) => this.#waiting.push(resolve)));
  }
}
