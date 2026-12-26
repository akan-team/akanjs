import { setImmediate } from "node:timers/promises";
import type { SerialDevice, SerialPortOptions } from "./serialDevice";
import { SerialPortError } from "./serialPortError";

export interface SerialLineOptions {
  /** Milliseconds; without it the call waits until a line comes or the port ends. */
  timeout?: number;
  /** What ends a line, "\n" by default. A "\r" before a "\n" is taken off too. */
  end?: string;
}

const MAX_LINE_BYTES = 65_536;

//* A device on a serial port of the computer the server runs on. Bun's event loop cannot wait for a Windows port, so
//* every system's port is asked on a timer, and only while a read or a write waits.
export class SerialPort {
  static async list(): Promise<string[]> {
    return (await (await SerialPort.#devices()).list()).sort();
  }

  static async open(path: string, options: SerialPortOptions): Promise<SerialPort> {
    const devices = await SerialPort.#devices();
    const settings = { dataBits: 8, parity: "none", stopBits: 1, flowControl: "none", ...options } as const;
    return new SerialPort(path, await devices.open(path, settings));
  }

  //? On demand: a server that opens no port loads neither these nor bun:ffi.
  static async #devices() {
    return process.platform === "win32"
      ? (await import("./comDevice")).ComDevice
      : (await import("./ttyDevice")).TtyDevice;
  }

  readonly #path: string;
  readonly #device: SerialDevice;
  #held: Buffer = Buffer.alloc(0);
  #ended: SerialPortError | null = null;
  #writing: Promise<void> = Promise.resolve();
  #busyUntil = 0;

  private constructor(path: string, device: SerialDevice) {
    this.#path = path;
    this.#device = device;
  }

  /** The bytes as they come. It ends when the port is closed, and throws when the device is gone. */
  get readable(): AsyncIterable<Uint8Array> {
    return { [Symbol.asyncIterator]: () => this.#chunks() };
  }

  async readLine({ timeout = Infinity, end = "\n" }: SerialLineOptions = {}): Promise<string> {
    const deadline = performance.now() + timeout;
    while (true) {
      const at = this.#held.indexOf(end);
      if (at >= 0) {
        const line = this.#held.toString("utf8", 0, at);
        this.#held = this.#held.subarray(at + Buffer.byteLength(end));
        return end === "\n" && line.endsWith("\r") ? line.slice(0, -1) : line;
      }
      if (this.#held.length >= MAX_LINE_BYTES)
        throw new SerialPortError("serialPortNoLine", `${this.#path} sent ${this.#held.length} bytes and no line end.`);
      if (this.#fill()) continue;
      const left = deadline - performance.now();
      if (left <= 0)
        throw new SerialPortError("serialPortNoLine", `${this.#path} sent no whole line within ${timeout} ms.`);
      await this.#pause(left);
    }
  }

  /** Resolves once the bytes have left the computer. Under flow control that is as long as the device holds them back. */
  async write(data: string | Uint8Array): Promise<void> {
    const bytes = typeof data === "string" ? Buffer.from(data) : Buffer.from(data);
    const written = this.#writing.then(async () => {
      await this.#send(bytes);
    });
    this.#writing = written.catch(() => undefined);
    await written;
  }

  /** Bytes that have not left yet are dropped, and what still waits for the port is refused. */
  async close(): Promise<void> {
    this.#ended ??= new SerialPortError("serialPortClosed", `${this.#path} was closed.`);
    await this.#device.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  async *#chunks(): AsyncGenerator<Uint8Array, void, undefined> {
    while (true) {
      if (this.#held.length > 0) {
        const chunk = this.#held;
        this.#held = Buffer.alloc(0);
        yield chunk;
        await setImmediate();
      } else if (this.#ended?.code === "serialPortClosed") return;
      else if (!this.#fill()) await this.#pause();
    }
  }

  async #send(bytes: Buffer) {
    let rest = bytes;
    while (true) {
      const taken = rest.length > 0 ? this.#ask(() => this.#device.write(rest)) : 0;
      if (taken > 0) this.#stayBusy();
      rest = rest.subarray(taken);
      //? Reading along finds a device that is gone, which macOS tells no writer, and keeps its answers from overflowing.
      if (this.#held.length < MAX_LINE_BYTES) this.#fill();
      if (rest.length === 0 && this.#ask(() => this.#device.drained())) return;
      await this.#pause();
    }
  }

  #fill(): boolean {
    const bytes = this.#ask(() => this.#device.read());
    if (!bytes) return false;
    this.#held = Buffer.concat([this.#held, bytes]);
    this.#stayBusy();
    return true;
  }

  #ask<Answer>(ask: () => Answer): Answer {
    if (this.#ended) throw this.#ended;
    try {
      return ask();
    } catch (cause) {
      this.#ended = new SerialPortError("serialPortUnplugged", `The device at ${this.#path} is gone.`, { cause });
      //? Linux gives a device that comes back another name for as long as its old port is held open.
      void this.#device.close().catch(() => undefined);
      throw this.#ended;
    }
  }

  #stayBusy() {
    this.#busyUntil = performance.now() + 1_000;
  }

  async #pause(most = Infinity) {
    await Bun.sleep(Math.min(performance.now() < this.#busyUntil ? 5 : 50, most));
  }
}
