import { mkdirSync } from "node:fs";
import { aptInstall, type Fixture, run } from "../fixture.ts";

const PRINTER = "akan-selftest";
/** One printer for the element, one for a PDF and one for raw bytes: the self-test sends each its own job. */
const PRINTERS = [PRINTER, `${PRINTER}-file`, `${PRINTER}-raw`];
const windowsPaper = (printer: string) => `C:\\akan-selftest\\${printer}.out`;

const received = new Map<string, Uint8Array[]>();

/** CUPS queues for network printers, which are this process: what the app sends arrives here unchanged. */
async function linuxPrinters(): Promise<string> {
  await aptInstall("cups", "cups-client", "poppler-utils");
  for (const name of PRINTERS) {
    const bytes: Uint8Array[] = [];
    received.set(name, bytes);
    const printer = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data: (_, chunk) => void bytes.push(new Uint8Array(chunk)) },
    });
    await run(["sudo", "lpadmin", "-p", name, "-E", "-v", `socket://127.0.0.1:${printer.port}`]);
  }
  return run(["lpstat", "-v"]);
}

/**
 * Printers on a port that is a file, so none asks for a name. Microsoft's PDF printer, whose driver a server edition may
 * lack, and for raw bytes the driver that draws nothing.
 */
async function windowsPrinters(): Promise<string> {
  mkdirSync("C:\\akan-selftest", { recursive: true });
  const driver = (name: string) => (name.endsWith("-raw") ? "Generic / Text Only" : "Microsoft Print To PDF");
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
Add-PrinterDriver -Name 'Generic / Text Only'
${PRINTERS.map(
  (name) => `Add-PrinterPort -Name '${windowsPaper(name)}'
Add-Printer -Name '${name}' -DriverName '${driver(name)}' -PortName '${windowsPaper(name)}'`,
).join("\n")}
Get-Printer | Format-Table Name, DriverName, PortName`,
  ]);
}

async function paper(printer: string): Promise<Uint8Array> {
  if (process.platform !== "win32") return Buffer.concat(received.get(printer) ?? []);
  const file = Bun.file(windowsPaper(printer));
  return (await file.exists()) ? file.bytes() : new Uint8Array();
}

const queue = (printer: string) =>
  process.platform === "win32"
    ? run(["powershell", "-NoProfile", "-Command", `Get-PrintJob -PrinterName '${printer}' | Format-List`])
    : run(["bash", "-c", "lpstat -W all -o; lpstat -p; sudo tail -n 40 /var/log/cups/error_log"]);

/** The page only hears that the queue took the job, and the queue writes on its own. */
async function printed(printer: string): Promise<Uint8Array> {
  let before = -1;
  for (let i = 0; i < 60; i++) {
    const bytes = await paper(printer).catch(() => new Uint8Array());
    if (bytes.length > 0 && bytes.length === before) return bytes;
    before = bytes.length;
    await Bun.sleep(1000);
  }
  throw new Error(`${printer} printed nothing within a minute\n${await queue(printer)}`);
}

/** The words of a printed PDF. Windows draws a page as a picture, so there it is only looked at whether it is a PDF. */
async function wordsOf(printer: string): Promise<string | null> {
  const bytes = await printed(printer);
  const head = new TextDecoder().decode(bytes.subarray(0, 5));
  if (head !== "%PDF-") throw new Error(`${printer} got ${JSON.stringify(head)}, not a PDF`);
  if (process.platform === "win32") return null;
  await Bun.write(`/tmp/${printer}.pdf`, bytes);
  return run(["pdftotext", "-layout", `/tmp/${printer}.pdf`, "-"]);
}

export default {
  platforms: ["linux", "win32"],
  async prepare() {
    console.info(await (process.platform === "win32" ? windowsPrinters() : linuxPrinters()));
    return { AKAN_NATIVE_PUBLIC_SELFTEST_PRINTER: PRINTER };
  },
  async verify() {
    const element = await wordsOf(PRINTER);
    if (element !== null && !element.includes("Receipt 1042"))
      throw new Error(`the element is not on paper: ${element.slice(0, 400)}`);
    if (element?.includes("Not on paper")) throw new Error("more than the element is on paper");
    const file = await wordsOf(`${PRINTER}-file`);
    if (file !== null && file.trim() !== "Invoice 7") throw new Error(`the PDF is not on paper as it is: ${file}`);
    const raw = await printed(`${PRINTER}-raw`);
    if (raw.length !== 256 || raw.some((byte, i) => byte !== i))
      throw new Error(`the raw bytes arrived changed: ${raw.length} bytes, ${raw.subarray(0, 32).toHex()}`);
    return "the element alone, the PDF as it is and the raw bytes unchanged";
  },
} satisfies Fixture;
