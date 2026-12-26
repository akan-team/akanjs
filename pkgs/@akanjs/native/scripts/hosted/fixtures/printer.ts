import { mkdirSync } from "node:fs";
import { aptInstall, type Fixture, run } from "../fixture.ts";

const PRINTER = "akan-selftest";
const WINDOWS_PAPER = "C:\\akan-selftest\\out.pdf";

const received: Uint8Array[] = [];

/** A CUPS queue for a network printer, which is this process: what the app sends arrives here unchanged. */
async function linuxPrinter(): Promise<string> {
  await aptInstall("cups", "cups-client", "poppler-utils");
  const printer = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: (_, bytes) => void received.push(new Uint8Array(bytes)) },
  });
  await run(["sudo", "lpadmin", "-p", PRINTER, "-E", "-v", `socket://127.0.0.1:${printer.port}`]);
  return run(["lpstat", "-v", "-p", PRINTER]);
}

/** Microsoft's PDF printer on a port that is a file, so it asks for no name. A server edition may lack its driver. */
async function windowsPrinter(): Promise<string> {
  mkdirSync("C:\\akan-selftest", { recursive: true });
  return run([
    "powershell",
    "-NoProfile",
    "-Command",
    `$ErrorActionPreference = 'Stop'
Set-Service Spooler -StartupType Automatic
Start-Service Spooler
if (-not (Get-PrinterDriver -Name 'Microsoft Print To PDF' -ErrorAction SilentlyContinue)) {
  Enable-WindowsOptionalFeature -Online -FeatureName Printing-PrintToPDFServices-Features -All -NoRestart | Out-Null
  Add-PrinterDriver -Name 'Microsoft Print To PDF'
}
Add-PrinterPort -Name '${WINDOWS_PAPER}'
Add-Printer -Name '${PRINTER}' -DriverName 'Microsoft Print To PDF' -PortName '${WINDOWS_PAPER}'
Get-Printer | Format-Table Name, DriverName, PortName`,
  ]);
}

async function paper(): Promise<Uint8Array> {
  if (process.platform !== "win32") return Buffer.concat(received);
  const file = Bun.file(WINDOWS_PAPER);
  return (await file.exists()) ? file.bytes() : new Uint8Array();
}

const queue = () =>
  process.platform === "win32"
    ? run(["powershell", "-NoProfile", "-Command", `Get-PrintJob -PrinterName '${PRINTER}' | Format-List`])
    : run(["bash", "-c", "lpstat -W all -o; lpstat -p; sudo tail -n 40 /var/log/cups/error_log"]);

/** The page only hears that the queue took the job, and the queue writes on its own. */
async function printed(): Promise<Uint8Array> {
  let before = -1;
  for (let i = 0; i < 60; i++) {
    const bytes = await paper().catch(() => new Uint8Array());
    if (bytes.length > 0 && bytes.length === before) return bytes;
    before = bytes.length;
    await Bun.sleep(1000);
  }
  throw new Error(`nothing was printed within a minute\n${await queue()}`);
}

export default {
  platforms: ["linux", "win32"],
  async prepare() {
    console.info(await (process.platform === "win32" ? windowsPrinter() : linuxPrinter()));
    return { AKAN_NATIVE_PUBLIC_SELFTEST_PRINTER: PRINTER };
  },
  async verify() {
    const bytes = await printed();
    const head = new TextDecoder().decode(bytes.subarray(0, 5));
    if (head !== "%PDF-") throw new Error(`the printer got ${JSON.stringify(head)}, not a PDF`);
    if (process.platform === "win32") return `${bytes.length} bytes on paper`;
    await Bun.write("/tmp/akan-selftest.pdf", bytes);
    const words = await run(["pdftotext", "-layout", "/tmp/akan-selftest.pdf", "-"]);
    if (!words.includes("Receipt 1042")) throw new Error(`the element is not on paper: ${words.slice(0, 400)}`);
    if (words.includes("Not on paper")) throw new Error("more than the element is on paper");
    return `${bytes.length} bytes on paper, the element alone`;
  },
} satisfies Fixture;
