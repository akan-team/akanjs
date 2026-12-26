import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { ComDevice } from "./comDevice";
import type { SerialSettings } from "./serialDevice";
import { SerialPort } from "./serialPort";

const settings: SerialSettings = {
  baudRate: 9600,
  dataBits: 8,
  parity: "none",
  stopBits: 1,
  flowControl: "none",
};
const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");
const openKernel = () =>
  dlopen("kernel32.dll", {
    BuildCommDCBW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    DefineDosDeviceW: { args: [FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  }).symbols;

describe.skipIf(process.platform !== "win32")("ComDevice", () => {
  const rtsBits = 0x3000;
  const flowBits = 0x334;
  const partsOf = (dcb: Uint8Array) => {
    const view = new DataView(dcb.buffer);
    return { rate: view.getUint32(4, true), flow: view.getUint32(8, true) & flowBits, frame: [...dcb.slice(18, 21)] };
  };

  test.each<[string, Partial<SerialSettings>]>([
    ["baud=9600 parity=N data=8 stop=1 xon=off octs=off dtr=on", {}],
    [
      "baud=19200 parity=E data=7 stop=2 xon=off octs=on dtr=on",
      { baudRate: 19_200, parity: "even", dataBits: 7, stopBits: 2, flowControl: "hardware" },
    ],
    [
      "baud=115200 parity=O data=8 stop=1 xon=on octs=off dtr=on",
      { baudRate: 115_200, parity: "odd", flowControl: "software" },
    ],
  ])("writes the settings where Windows itself writes %s", (text, asked) => {
    const theirs = new Uint8Array(new ArrayBuffer(28));
    const ours = new Uint8Array(new ArrayBuffer(28));
    expect(openKernel().BuildCommDCBW(wide(text), theirs)).not.toBe(0);
    ComDevice.fillDcb(ours, { ...settings, ...asked });
    expect(partsOf(ours)).toEqual(partsOf(theirs));
    //? RTS_CONTROL_HANDSHAKE and RTS_CONTROL_ENABLE of winbase.h.
    const rts = new DataView(ours.buffer).getUint32(8, true) & rtsBits;
    expect(rts).toBe(asked.flowControl === "hardware" ? 0x2000 : 0x1000);
  });

  test("lists the names Windows has, and tells one without a serial port behind it", async () => {
    const [rawTarget, remove] = [1, 2];
    const kernel = openKernel();
    expect(kernel.DefineDosDeviceW(rawTarget, wide("COM250"), wide("\\Device\\Null"))).not.toBe(0);
    try {
      expect(await SerialPort.list()).toContain("COM250");
      await expect(SerialPort.open("COM250", settings)).rejects.toMatchObject({ code: "serialPortNotFound" });
    } finally {
      kernel.DefineDosDeviceW(remove, wide("COM250"), null);
    }
    expect(await SerialPort.list()).not.toContain("COM250");
    await expect(SerialPort.open("COM250", settings)).rejects.toMatchObject({ code: "serialPortNotFound" });
  });
});
