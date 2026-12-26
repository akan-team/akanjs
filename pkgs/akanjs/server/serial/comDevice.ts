import { dlopen, FFIType } from "bun:ffi";
import type { SerialDevice, SerialSettings } from "./serialDevice";
import { SerialPortError } from "./serialPortError";

const GENERIC_READ_WRITE = 0xc000_0000;
const OPEN_EXISTING = 3;
const FILE_FLAG_OVERLAPPED = 0x4000_0000;
const INVALID_HANDLE_VALUE = -1n;
const STATUS_PENDING = 0x103n;
const STATUS_SEVERITY_ERROR = 0xc000_0000n;
const PURGE_CLEAR = 12;
const MAXDWORD = 0xffff_ffff;
const DOS_NAMES_LENGTH = 1 << 19;
const QUEUE_SIZE = 65_536;
const CHUNK_SIZE = 4_096;
const CANCEL_WAIT_MS = 1_000;

const FLAGS = { binary: 0x1, ctsFlow: 0x4, dtrEnable: 0x10, xonXoff: 0x300, rtsEnable: 0x1000, rtsHandshake: 0x2000 };
const PARITY = { none: 0, odd: 1, even: 2 };
const XON = 0x11;
const XOFF = 0x13;

const { i32, i64, ptr, u32 } = FFIType;
const openKernel = () =>
  dlopen("kernel32.dll", {
    CancelIoEx: { args: [i64, ptr], returns: i32 },
    ClearCommError: { args: [i64, ptr, ptr], returns: i32 },
    CloseHandle: { args: [i64], returns: i32 },
    CreateFileW: { args: [ptr, u32, u32, ptr, u32, u32, i64], returns: i64 },
    GetCommState: { args: [i64, ptr], returns: i32 },
    PurgeComm: { args: [i64, u32], returns: i32 },
    QueryDosDeviceW: { args: [ptr, ptr, u32], returns: u32 },
    ReadFile: { args: [i64, ptr, u32, ptr, ptr], returns: i32 },
    SetCommState: { args: [i64, ptr], returns: i32 },
    SetCommTimeouts: { args: [i64, ptr], returns: i32 },
    SetupComm: { args: [i64, u32, u32], returns: i32 },
    WriteFile: { args: [i64, ptr, u32, ptr, ptr], returns: i32 },
  }).symbols;

type Kernel = ReturnType<typeof openKernel>;

/** A call Windows works on by itself: it writes into `buffer` and `overlapped` until the status is no longer pending. */
interface ComCall {
  readonly buffer: Uint8Array;
  readonly overlapped: BigUint64Array;
}

//* A serial port of Windows.
export class ComDevice implements SerialDevice {
  static #loaded: Kernel | null = null;
  static readonly #abandoned: ComCall[] = [];

  static async list(): Promise<string[]> {
    const names = Buffer.alloc(DOS_NAMES_LENGTH * 2);
    const length = ComDevice.#symbols().QueryDosDeviceW(null, names, DOS_NAMES_LENGTH);
    return names
      .toString("utf16le", 0, length * 2)
      .split("\0")
      .filter((name) => /^COM\d+$/.test(name));
  }

  static async open(path: string, settings: SerialSettings): Promise<ComDevice> {
    const kernel = ComDevice.#symbols();
    const name = path.replace(/^\\\\\.\\/, "");
    //? From COM10 on only the \\.\ form names a port.
    const file = Buffer.from(`\\\\.\\${name}\0`, "utf16le");
    const handle = kernel.CreateFileW(file, GENERIC_READ_WRITE, 0, null, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, 0n);
    if (handle === INVALID_HANDLE_VALUE) {
      const isThere = (await ComDevice.list()).includes(name.toUpperCase());
      throw isThere
        ? new SerialPortError("serialPortInUse", `${path} is open already, here or in another program.`)
        : new SerialPortError("serialPortNotFound", `There is no serial port at ${path}.`);
    }
    const dcb = new Uint8Array(new ArrayBuffer(28));
    if (!kernel.GetCommState(handle, dcb)) {
      kernel.CloseHandle(handle);
      throw new SerialPortError("serialPortNotFound", `${path} is not a serial port.`);
    }
    ComDevice.fillDcb(dcb, settings);
    //? These values make a read end at once with what has arrived, and a write wait as long as it takes.
    const timeouts = new Uint32Array([MAXDWORD, 0, 0, 0, 0]);
    kernel.SetupComm(handle, QUEUE_SIZE, CHUNK_SIZE);
    if (!kernel.SetCommState(handle, dcb) || !kernel.SetCommTimeouts(handle, timeouts)) {
      kernel.CloseHandle(handle);
      throw new SerialPortError("serialPortSettingRefused", `${path} does not take ${JSON.stringify(settings)}.`);
    }
    kernel.PurgeComm(handle, PURGE_CLEAR);
    return new ComDevice(kernel, handle);
  }

  static fillDcb(dcb: Uint8Array, { baudRate, dataBits, parity, stopBits, flowControl }: SerialSettings) {
    const view = new DataView(dcb.buffer, dcb.byteOffset, dcb.byteLength);
    const flow = {
      none: FLAGS.rtsEnable,
      hardware: FLAGS.rtsHandshake + FLAGS.ctsFlow,
      software: FLAGS.rtsEnable + FLAGS.xonXoff,
    }[flowControl];
    view.setUint32(0, dcb.byteLength, true);
    view.setUint32(4, baudRate, true);
    view.setUint32(8, FLAGS.binary + FLAGS.dtrEnable + flow, true);
    dcb.set([dataBits, PARITY[parity], stopBits === 2 ? 2 : 0, XON, XOFF], 18);
  }

  static #symbols(): Kernel {
    ComDevice.#loaded ??= openKernel();
    return ComDevice.#loaded;
  }

  readonly #kernel: Kernel;
  readonly #handle: bigint;
  #reading: ComCall | null = null;
  #writing: ComCall | null = null;
  #closing: Promise<void> | null = null;

  private constructor(kernel: Kernel, handle: bigint) {
    this.#kernel = kernel;
    this.#handle = handle;
  }

  read(): Uint8Array | null {
    if (!this.#reading) {
      const size = Math.min(this.#queued(), CHUNK_SIZE);
      if (size === 0) return null;
      this.#reading = ComDevice.#call(size);
      this.#kernel.ReadFile(this.#handle, this.#reading.buffer, size, null, this.#reading.overlapped);
    }
    const { buffer } = this.#reading;
    const length = this.#moved(this.#reading);
    if (length === null) return null;
    this.#reading = null;
    return length > 0 ? buffer.subarray(0, length) : null;
  }

  write(bytes: Uint8Array): number {
    if (!this.#writing) {
      const size = Math.min(bytes.length, CHUNK_SIZE);
      this.#writing = ComDevice.#call(size);
      this.#writing.buffer.set(bytes.subarray(0, size));
      this.#kernel.WriteFile(this.#handle, this.#writing.buffer, size, null, this.#writing.overlapped);
    }
    const length = this.#moved(this.#writing);
    if (length === null) return 0;
    this.#writing = null;
    return length;
  }

  drained(): boolean {
    return this.#writing === null;
  }

  async close(): Promise<void> {
    this.#closing ??= (async () => {
      this.#kernel.CancelIoEx(this.#handle, null);
      const calls = [this.#reading, this.#writing].filter((call) => call !== null);
      const isPending = (call: ComCall) => call.overlapped[0] === STATUS_PENDING;
      const until = performance.now() + CANCEL_WAIT_MS;
      while (calls.some(isPending) && performance.now() < until) await Bun.sleep(1);
      //? Memory a driver may still write into is never given back.
      ComDevice.#abandoned.push(...calls.filter(isPending));
      this.#kernel.CloseHandle(this.#handle);
    })();
    await this.#closing;
  }

  //? The status in the OVERLAPPED structure says how a call went. GetLastError may be another call's by the time it is
  //? asked, and a call that failed at once leaves the status pending, which only #queued tells apart.
  #moved({ overlapped: [status = 0n, length = 0n] }: ComCall): number | null {
    if (status !== STATUS_PENDING && status >= STATUS_SEVERITY_ERROR)
      throw new SerialPortError("serialPortUnplugged", `Windows ended the call with status 0x${status.toString(16)}.`);
    if (status !== STATUS_PENDING) return Number(length);
    this.#queued();
    return null;
  }

  /** How many bytes wait to be read. */
  #queued(): number {
    const state = new Uint32Array(3);
    if (!this.#kernel.ClearCommError(this.#handle, new Uint32Array(1), state))
      throw new SerialPortError("serialPortUnplugged", "Windows no longer answers for the port.");
    return state[1] ?? 0;
  }

  static #call(size: number): ComCall {
    return { buffer: new Uint8Array(new ArrayBuffer(size)), overlapped: new BigUint64Array(new ArrayBuffer(32)) };
  }
}
