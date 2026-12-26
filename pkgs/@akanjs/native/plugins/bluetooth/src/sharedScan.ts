import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { BluetoothFinds } from "./finds.ts";
import type { BluetoothDevice } from "./index.ts";

const TICK_MS = 5_000;

type Tell = (devices: BluetoothDevice[]) => void;

/** The computer's one scan, for the services of every page that looks; each page is told its own part. */
export class SharedScan {
  readonly #shell: DesktopContext["shell"];
  /** By how the page is told: the services it looks for, none for every device. */
  readonly #pages = new Map<Tell, string[]>();
  readonly #finds = new BluetoothFinds();
  #ticking: ReturnType<typeof setInterval> | undefined;

  constructor(shell: DesktopContext["shell"]) {
    this.#shell = shell;
  }

  start(tell: Tell, services: string[]) {
    this.#pages.set(tell, services);
    this.#ticking ??= setInterval(() => {
      if (this.#finds.forget(performance.now())) this.#tell();
    }, TICK_MS);
    this.#run();
  }

  stop(tell: Tell) {
    if (!this.#pages.delete(tell)) return;
    if (this.#pages.size > 0) return this.#run();
    clearInterval(this.#ticking);
    this.#ticking = undefined;
    this.#finds.clear();
    this.#shell("bluetooth.still").catch(() => {});
  }

  heard(device: BluetoothDevice) {
    if (this.#pages.size === 0) return;
    this.#finds.heard(device, performance.now());
    this.#tell();
  }

  #run() {
    const wanted = [...this.#pages.values()];
    const services = wanted.some((each) => each.length === 0) ? [] : [...new Set(wanted.flat())];
    //? It fails only while Bluetooth is off, and the hub of each page starts it anew once it is on.
    this.#shell("bluetooth.scan", { services }).catch(() => {});
  }

  /** Many times a second: `devices` is merged on its way to the page (`coalesce` in native-plugin.json). */
  #tell() {
    const { list } = this.#finds;
    for (const [tell, wanted] of this.#pages)
      tell(wanted.length === 0 ? list : list.filter(({ services }) => services.some((each) => wanted.includes(each))));
  }
}
