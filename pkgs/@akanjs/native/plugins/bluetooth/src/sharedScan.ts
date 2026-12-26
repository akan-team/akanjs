import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { BluetoothFinds } from "./finds.ts";
import type { BluetoothDevice } from "./index.ts";
import type { LinkFailure } from "./link.ts";

const TICK_MS = 5_000;

/** One page that looks for devices. */
export interface ScanUser {
  told(devices: BluetoothDevice[]): void;
  /** The system does not scan, and will not by itself. */
  failed(failure: LinkFailure): void;
}

/** The computer's one scan, for the services of every page that looks; each page is told its own part. */
export class SharedScan {
  readonly #shell: DesktopContext["shell"];
  /** The services each looks for, none for every device. */
  readonly #users = new Map<ScanUser, string[]>();
  readonly #finds = new BluetoothFinds();
  #ticking: ReturnType<typeof setInterval> | undefined;
  /** Counts what the system was asked: the answer to an earlier request says nothing about the last. */
  #runs = 0;

  constructor(shell: DesktopContext["shell"]) {
    this.#shell = shell;
  }

  start(user: ScanUser, services: string[]) {
    this.#users.set(user, services);
    this.#ticking ??= setInterval(() => {
      if (this.#finds.forget(performance.now())) this.#tell();
    }, TICK_MS);
    this.#run();
  }

  stop(user: ScanUser) {
    if (!this.#users.delete(user)) return;
    if (this.#users.size > 0) return this.#run();
    this.#runs++;
    clearInterval(this.#ticking);
    this.#ticking = undefined;
    this.#finds.clear();
    this.#shell("bluetooth.still").catch(() => {});
  }

  heard(device: BluetoothDevice) {
    if (this.#users.size === 0) return;
    this.#finds.heard(device, performance.now());
    this.#tell();
  }

  failed(failure: LinkFailure) {
    for (const user of [...this.#users.keys()]) user.failed(failure);
  }

  #run() {
    const run = ++this.#runs;
    const wanted = [...this.#users.values()];
    const services = wanted.some((each) => each.length === 0) ? [] : [...new Set(wanted.flat())];
    this.#shell("bluetooth.scan", { services }).catch((error: unknown) => {
      const failure = AkanNativeError.from(error);
      //? NOT_FOUND: Bluetooth is off, and the hub of each page starts the scan anew once it is on.
      if (failure.code !== "NOT_FOUND" && run === this.#runs) this.failed(failure);
    });
  }

  /** Many times a second: `devices` is merged on its way to the page (`coalesce` in native-plugin.json). */
  #tell() {
    const { list } = this.#finds;
    for (const [user, wanted] of this.#users)
      user.told(
        wanted.length === 0 ? list : list.filter(({ services }) => services.some((each) => wanted.includes(each))),
      );
  }
}
