import { dlopen, FFIType } from "bun:ffi";
import { close, constants, open, readSync, writeSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { errorCodeOf } from "../../common/errorCodeOf";
import type { SerialDevice, SerialSettings } from "./serialDevice";
import { SerialPortError } from "./serialPortError";

const isMac = process.platform === "darwin";
const LOCK_EX_NB = 6;
const READ_SIZE = 65_536;

//* `struct termios` of 64-bit macOS and `struct termios2` of Linux on x64 and arm64. Linux goes by the kernel's own
//* structure, as glibc 2.42 gave the speeds of its functions another meaning, and only this one takes any baud rate.
const TERMIOS = isMac
  ? { size: 72, word: 8, vmin: 48, vtime: 49, speeds: [56, 64], get: 0x4048_7413, setFlush: 0x8048_7416 }
  : { size: 44, word: 4, vmin: 23, vtime: 22, speeds: [36, 40], get: 0x802c_542a, setFlush: 0x402c_542d };
const FLAGS = isMac
  ? { ixon: 0x200, ixoff: 0x400, bit: 0x100, cstopb: 0x400, cread: 0x800, parenb: 0x1000, parodd: 0x2000 }
  : { ixon: 0x400, ixoff: 0x1000, bit: 0x10, cstopb: 0x40, cread: 0x80, parenb: 0x100, parodd: 0x200 };
const HUPCL = isMac ? 0x4000 : 0x400;
const CLOCAL = isMac ? 0x8000 : 0x800;
const CRTSCTS = isMac ? 0x3_0000 : 0x8000_0000;
const BOTHER = isMac ? 0 : 0x1000;
const TIOCOUTQ = isMac ? 0x4004_7473 : 0x5411;
const TCOFLUSH = isMac ? 2 : 1;

const openLibc = () =>
  dlopen(isMac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    tcflush: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    ioctl: {
      args: [
        FFIType.i32,
        FFIType.u64,
        FFIType.ptr,
        ...([FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64] as const),
        FFIType.ptr,
      ],
      returns: FFIType.i32,
    },
  }).symbols;

let libc: ReturnType<typeof openLibc> | null = null;

//* A serial port of macOS or Linux.
export class TtyDevice implements SerialDevice {
  static async list(): Promise<string[]> {
    if (isMac) return (await readdir("/dev")).filter((name) => name.startsWith("cu.")).map((name) => `/dev/${name}`);
    const present = new Set(await readdir("/dev"));
    const names = (await readdir("/sys/class/tty").catch(() => [])).filter((name) => present.has(name));
    const real = await Promise.all(names.map(async (name) => await TtyDevice.#hasHardware(name)));
    return names.filter((_, idx) => real[idx]).map((name) => `/dev/${name}`);
  }

  static async open(path: string, settings: SerialSettings): Promise<TtyDevice> {
    libc ??= openLibc();
    //? Without O_NONBLOCK, opening a port waits until the device raises its carrier line, which most never do.
    const flags = constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK;
    const fd = await promisify(open)(path, flags).catch((cause: unknown) => {
      throw TtyDevice.#refusal(path, cause);
    });
    try {
      if (libc.flock(fd, LOCK_EX_NB) !== 0) throw TtyDevice.#inUse(path);
      TtyDevice.#configure(fd, path, settings);
      return new TtyDevice(fd);
    } catch (error) {
      await promisify(close)(fd);
      throw error;
    }
  }

  readonly #fd: number;
  readonly #buffer = Buffer.allocUnsafeSlow(READ_SIZE);
  #closing: Promise<void> | null = null;

  private constructor(fd: number) {
    this.#fd = fd;
  }

  read(): Uint8Array | null {
    try {
      const length = readSync(this.#fd, this.#buffer);
      //? With VMIN at 1 "nothing yet" is EAGAIN, so 0 is the end the system gives a port whose device is gone.
      if (length === 0) throw new SerialPortError("serialPortUnplugged", "The system ended the port.");
      return this.#buffer.subarray(0, length);
    } catch (error) {
      if (errorCodeOf(error) === "EAGAIN") return null;
      throw error;
    }
  }

  write(bytes: Uint8Array): number {
    try {
      return writeSync(this.#fd, bytes);
    } catch (error) {
      if (errorCodeOf(error) === "EAGAIN") return 0;
      throw error;
    }
  }

  drained(): boolean {
    const unsent = this.#unsent();
    if (unsent === null) throw new SerialPortError("serialPortUnplugged", "The system no longer answers for the port.");
    return unsent === 0;
  }

  async close(): Promise<void> {
    this.#closing ??= (async () => {
      //? A close waits for unsent bytes, forever when the device holds them back by flow control.
      if (this.#unsent()) libc?.tcflush(this.#fd, TCOFLUSH);
      await promisify(close)(this.#fd);
    })();
    await this.#closing;
  }

  #unsent(): number | null {
    const count = new Int32Array(1);
    return TtyDevice.#ioctl(this.#fd, TIOCOUTQ, count) === 0 ? (count[0] ?? 0) : null;
  }

  static #configure(fd: number, path: string, settings: SerialSettings) {
    const asked = new Uint8Array(new ArrayBuffer(TERMIOS.size));
    if (TtyDevice.#ioctl(fd, TERMIOS.get, asked) !== 0)
      throw new SerialPortError("serialPortNotFound", `${path} is not a serial port, or has no device behind it.`);
    const { input, control } = TtyDevice.#flagsOf(settings);
    [input, 0, control, 0].forEach((flags, idx) => {
      TtyDevice.#set(asked, idx * TERMIOS.word, flags);
    });
    asked[TERMIOS.vmin] = 1;
    asked[TERMIOS.vtime] = 0;
    for (const at of TERMIOS.speeds) TtyDevice.#set(asked, at, settings.baudRate);
    //? The kernel answers "done" for a setting the port cannot do and keeps another, so what it holds is read back.
    const held = new Uint8Array(new ArrayBuffer(TERMIOS.size));
    const done = TtyDevice.#ioctl(fd, TERMIOS.setFlush, asked) === 0 && TtyDevice.#ioctl(fd, TERMIOS.get, held) === 0;
    const heldControl = TtyDevice.#get(held, 2 * TERMIOS.word);
    const heldRate = TtyDevice.#get(held, TERMIOS.speeds[1] ?? 0);
    const mask = FLAGS.bit * 3 + FLAGS.cstopb + FLAGS.parenb + FLAGS.parodd + CRTSCTS;
    const sameFrame = (BigInt(heldControl) & BigInt(mask)) === (BigInt(control) & BigInt(mask));
    if (!done || !sameFrame || Math.abs(heldRate - settings.baudRate) > settings.baudRate * 0.03)
      throw new SerialPortError("serialPortSettingRefused", `${path} does not take ${JSON.stringify(settings)}.`);
  }

  static #flagsOf({ dataBits, parity, stopBits, flowControl }: SerialSettings) {
    return {
      input: flowControl === "software" ? FLAGS.ixon + FLAGS.ixoff : 0,
      control:
        FLAGS.cread +
        CLOCAL +
        HUPCL +
        BOTHER +
        FLAGS.bit * (dataBits - 5) +
        (stopBits === 2 ? FLAGS.cstopb : 0) +
        (parity === "none" ? 0 : FLAGS.parenb) +
        (parity === "odd" ? FLAGS.parodd : 0) +
        (flowControl === "hardware" ? CRTSCTS : 0),
    };
  }

  static #view(termios: Uint8Array) {
    return new DataView(termios.buffer, termios.byteOffset, termios.byteLength);
  }

  static #set(termios: Uint8Array, at: number, value: number) {
    if (isMac) TtyDevice.#view(termios).setBigUint64(at, BigInt(value), true);
    else TtyDevice.#view(termios).setUint32(at, value, true);
  }

  static #get(termios: Uint8Array, at: number): number {
    return isMac
      ? Number(TtyDevice.#view(termios).getBigUint64(at, true))
      : TtyDevice.#view(termios).getUint32(at, true);
  }

  //? ioctl takes its third argument as "...": Apple silicon reads that from the stack, where the ninth argument lies,
  //? every other system from the third register. So the pointer goes to both places.
  static #ioctl(fd: number, request: number, data: NodeJS.TypedArray): number {
    return libc?.ioctl(fd, request, data, 0, 0, 0, 0, 0, data) ?? -1;
  }

  //? Linux names 32 `ttyS` ports whether they exist or not; the type of a missing one is 0.
  static async #hasHardware(name: string): Promise<boolean> {
    const entries = await readdir(`/sys/class/tty/${name}`).catch((): string[] => []);
    if (!entries.includes("device")) return false;
    if (!entries.includes("type")) return true;
    return (
      (
        await Bun.file(`/sys/class/tty/${name}/type`)
          .text()
          .catch(() => "0")
      ).trim() !== "0"
    );
  }

  static #inUse(path: string, cause?: unknown) {
    return new SerialPortError("serialPortInUse", `${path} is open already, here or in another program.`, { cause });
  }

  static #refusal(path: string, cause: unknown): SerialPortError {
    const code = errorCodeOf(cause);
    if (code === "EBUSY") return TtyDevice.#inUse(path, cause);
    if (code !== "EACCES" && code !== "EPERM")
      return new SerialPortError("serialPortNotFound", `There is no serial port at ${path}.`, { cause });
    const remedy = isMac
      ? "A sandboxed app needs com.apple.security.device.serial in native.desktop.entitlements."
      : "Add the account to the group that owns the port, `sudo usermod -aG dialout <account>` (the group is uucp on Arch), and sign in again.";
    return new SerialPortError("serialPortDenied", `This account may not open ${path}. ${remedy}`, { cause });
  }
}
