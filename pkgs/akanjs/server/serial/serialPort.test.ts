import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";
import { PseudoTerminal } from "./pseudoTerminal.fixture";
import { SerialPort } from "./serialPort";

const isMac = process.platform === "darwin";
const everyByte = Uint8Array.from({ length: 256 }, (_, idx) => idx);

const collect = async (port: SerialPort, length: number) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of port.readable) {
    chunks.push(chunk);
    if (chunks.reduce((sum, { length }) => sum + length, 0) >= length) break;
  }
  return Buffer.concat(chunks);
};

const linkOf = (file: string) => {
  try {
    return readlinkSync(file);
  } catch {
    return "";
  }
};

const codeOf = async (work: Promise<unknown>) =>
  await work.then(
    () => "resolved",
    (error: { code?: string }) => error.code ?? String(error),
  );

describe.skipIf(process.platform === "win32")("SerialPort", () => {
  test("carries every byte both ways as it is", async () => {
    const device = new PseudoTerminal();
    await using port = await SerialPort.open(device.path, { baudRate: 9600 });

    const write = port.write(everyByte);
    expect(await device.receive(256)).toEqual(Buffer.from(everyByte));
    await write;

    await device.send(everyByte);
    expect(await collect(port, 256)).toEqual(Buffer.from(everyByte));
  });

  test("a write waits for a device that takes nothing, while the server goes on", async () => {
    const device = new PseudoTerminal();
    await using port = await SerialPort.open(device.path, { baudRate: 115_200 });
    const sent = Buffer.alloc(300_000, everyByte);
    let isDone = false;
    const write = port.write(sent).then(() => {
      isDone = true;
    });

    for (let turn = 0; turn < 50; turn++) await Bun.sleep(1);
    expect(isDone).toBe(false);

    expect((await device.receive(sent.length)).equals(sent)).toBe(true);
    await write;
  });

  test("two writes at once do not mix", async () => {
    const device = new PseudoTerminal();
    await using port = await SerialPort.open(device.path, { baudRate: 9600 });
    const [first, second] = [Buffer.alloc(20_000, "a"), Buffer.alloc(20_000, "b")];
    const writes = Promise.all([port.write(first), port.write(second)]);
    expect((await device.receive(40_000)).equals(Buffer.concat([first, second]))).toBe(true);
    await writes;
  });

  test("reads line by line, whatever pieces the bytes come in", async () => {
    const device = new PseudoTerminal();
    await using port = await SerialPort.open(device.path, { baudRate: 9600 });

    await device.send("ST,GS,+  1.2");
    expect(await codeOf(port.readLine({ timeout: 100 }))).toBe("serialPortNoLine");
    await device.send("34 kg\r\nST,GS,+  2.000 kg\nrest");
    expect(await port.readLine({ timeout: 1000 })).toBe("ST,GS,+  1.234 kg");
    expect(await port.readLine({ timeout: 1000 })).toBe("ST,GS,+  2.000 kg");
    expect((await collect(port, 4)).toString()).toBe("rest");

    await device.send("8801234567893\r");
    expect(await port.readLine({ timeout: 1000, end: "\r" })).toBe("8801234567893");

    const flood = device.send(Buffer.alloc(65_536, "x"));
    expect(await codeOf(port.readLine())).toBe("serialPortNoLine");
    await flood;
  });

  test("the port takes the settings", async () => {
    const device = new PseudoTerminal();
    //? The stty of Linux reads the speed codes of old, not the plain number the port is given.
    const rate = (value: string) => (isMac ? [value] : []);
    const settingsOf = async () =>
      await Bun.$`/bin/stty -a ${isMac ? "-f" : "-F"} ${device.path}`.text().then((text) => text.split(/[\s;]+/));

    await using port = await SerialPort.open(device.path, {
      baudRate: 19_200,
      stopBits: 2,
      flowControl: "software",
    });
    expect(await settingsOf()).toEqual(
      expect.arrayContaining([
        ...rate("19200"),
        "cs8",
        "-parenb",
        "cstopb",
        "cread",
        "clocal",
        "ixon",
        "ixoff",
        "-crtscts",
      ]),
    );
    await port.close();

    await using hardware = await SerialPort.open(device.path, { baudRate: 57_600, flowControl: "hardware" });
    expect(await settingsOf()).toEqual(
      expect.arrayContaining([
        ...rate("57600"),
        "-cstopb",
        "-ixon",
        "-ixoff",
        "crtscts",
        "-icanon",
        "-echo",
        "-isig",
        "-opost",
      ]),
    );
    await hardware.close();

    const framed = SerialPort.open(device.path, { baudRate: 250_000, dataBits: 7, parity: "odd" });
    //? A pseudo terminal of Linux knows eight bits without parity only, and says "done" to the rest.
    if (!isMac) return expect(await codeOf(framed)).toBe("serialPortSettingRefused");
    await using _port = await framed;
    expect(await settingsOf()).toEqual(expect.arrayContaining(["250000", "cs7", "parenb", "parodd"]));
  });

  test("a port that is open is refused until it is closed", async () => {
    const device = new PseudoTerminal();
    const port = await SerialPort.open(device.path, { baudRate: 9600 });
    expect(await codeOf(SerialPort.open(device.path, { baudRate: 9600 }))).toBe("serialPortInUse");
    await port.close();
    await using again = await SerialPort.open(device.path, { baudRate: 9600 });
    const write = again.write("ok");
    expect((await device.receive(2)).toString()).toBe("ok");
    await write;
  });

  test("a close ends what waits, and does not wait for a device that takes nothing", async () => {
    const device = new PseudoTerminal();
    const port = await SerialPort.open(device.path, { baudRate: 9600 });
    const reading = collect(port, 1);
    const line = codeOf(port.readLine());
    const write = codeOf(port.write(Buffer.alloc(300_000)));
    await Bun.sleep(20);

    await port.close();
    await port.close();
    expect(await reading).toHaveLength(0);
    expect(await line).toBe("serialPortClosed");
    expect(await write).toBe("serialPortClosed");
    expect(await codeOf(port.write("late"))).toBe("serialPortClosed");
  });

  test("a device that is unplugged ends what waits with an error, after what it sent", async () => {
    const device = new PseudoTerminal();
    const port = await SerialPort.open(device.path, { baudRate: 9600 });
    await device.send("last");
    expect((await collect(port, 4)).toString()).toBe("last");
    const waiting = [codeOf(collect(port, 1)), codeOf(port.readLine()), codeOf(port.write(Buffer.alloc(300_000)))];
    await Bun.sleep(20);
    device.unplug();
    expect(await Promise.all(waiting)).toEqual(["serialPortUnplugged", "serialPortUnplugged", "serialPortUnplugged"]);
    expect(await codeOf(port.write("more"))).toBe("serialPortUnplugged");
    await port.close();
    //? Linux gives a device that comes back its old name only if nobody holds the port any more.
    if (isMac) return;
    const held = readdirSync("/proc/self/fd").map((fd) => linkOf(`/proc/self/fd/${fd}`).split(" ")[0]);
    expect(held).not.toContain(device.path);
  });

  test("a process whose device is unplugged ends by itself", async () => {
    const device = new PseudoTerminal();
    const script = `import { SerialPort } from ${JSON.stringify(path.join(import.meta.dir, "serialPort.ts"))};
const port = await SerialPort.open(${JSON.stringify(device.path)}, { baudRate: 9600 });
console.info("open");
try { for await (const _bytes of port.readable); } catch (error) { console.info(error.code); }`;
    await using child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "inherit" });
    const reader = child.stdout.getReader();
    await reader.read();
    device.unplug();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value).trim()).toBe("serialPortUnplugged");
    expect(await Promise.race([child.exited, Bun.sleep(4_000)])).toBe(0);
  }, 15_000);

  test("says why a port cannot be opened", async () => {
    expect(await codeOf(SerialPort.open("/dev/cu.not-there", { baudRate: 9600 }))).toBe("serialPortNotFound");
    expect(await codeOf(SerialPort.open(import.meta.path, { baudRate: 9600 }))).toBe("serialPortNotFound");
    if (process.getuid?.() === 0) return;
    const device = new PseudoTerminal();
    chmodSync(device.path, 0);
    const refusal = SerialPort.open(device.path, { baudRate: 9600 });
    await expect(refusal).rejects.toMatchObject({ code: "serialPortDenied" });
    await expect(refusal).rejects.toThrow(isMac ? "com.apple.security.device.serial" : "usermod -aG dialout");
  });

  test("lists the ports of this computer", async () => {
    const ports = await SerialPort.list();
    expect(ports.filter((port) => !existsSync(port))).toEqual([]);
    if (isMac) expect(ports.filter((port) => !port.startsWith("/dev/cu."))).toEqual([]);
  });
});
