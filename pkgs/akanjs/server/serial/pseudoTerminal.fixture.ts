import { dlopen, FFIType } from "bun:ffi";
import { closeSync, constants, openSync, readSync, writeSync } from "node:fs";
import { errorCodeOf } from "../../common/errorCodeOf";

const openLibc = () =>
  dlopen(process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    grantpt: { args: [FFIType.i32], returns: FFIType.i32 },
    unlockpt: { args: [FFIType.i32], returns: FFIType.i32 },
    ptsname: { args: [FFIType.i32], returns: FFIType.cstring },
  }).symbols;

//* Stands in for the device at the other end of a serial port, whose own end is `path`.
export class PseudoTerminal {
  readonly path: string;
  readonly #device: number;

  constructor() {
    const libc = openLibc();
    this.#device = openSync("/dev/ptmx", constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK);
    if (libc.grantpt(this.#device) !== 0 || libc.unlockpt(this.#device) !== 0) throw new Error("no pseudo terminal");
    this.path = String(libc.ptsname(this.#device));
  }

  async send(data: string | Uint8Array): Promise<void> {
    let rest = Buffer.from(data as Uint8Array);
    while (rest.length > 0) {
      const taken = PseudoTerminal.#whenReady(() => writeSync(this.#device, rest));
      rest = rest.subarray(taken);
      if (taken === 0) await Bun.sleep(1);
    }
  }

  async receive(length: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const buffer = Buffer.alloc(65_536);
    const until = performance.now() + 5_000;
    let had = 0;
    while (had < length && performance.now() < until) {
      const count = PseudoTerminal.#whenReady(() => readSync(this.#device, buffer));
      if (count > 0) chunks.push(Buffer.from(buffer.subarray(0, count)));
      else await Bun.sleep(1);
      had += count;
    }
    return Buffer.concat(chunks);
  }

  unplug(): void {
    closeSync(this.#device);
  }

  static #whenReady(call: () => number): number {
    try {
      return call();
    } catch (error) {
      if (errorCodeOf(error) === "EAGAIN") return 0;
      throw error;
    }
  }
}
