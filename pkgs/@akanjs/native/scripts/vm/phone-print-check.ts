// What a phone puts on paper, read back:
//
//   bun scripts/vm/phone-print-check.ts ios|android [simulator or avd]
//
// The sample prints one element of a scrolling page, then the page. An iPhone writes both with toPdf. On Android the
// print dialog saves both with "Save as PDF", pressed through uiautomator, and then a PDF the app has. The element's PDF must hold its lines and
// nothing else of the page, on white paper although the phone is in night mode (Android prints backgrounds, iOS does
// not). Printing to a printer is tried by hand. macOS reads a PDF with PDFKit, Linux needs poppler-utils.

import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { androidTools } from "../../packages/cli/src/platforms/android.ts";
import { until } from "./harness.ts";

const [platform, device] = process.argv.slice(2);
if (platform !== "ios" && platform !== "android")
  throw new Error("usage: phone-print-check.ts ios|android [simulator or avd]");
const appId = "com.akanjs.sample";
const root = resolve(import.meta.dir, "../..");
const tag = Date.now().toString(36);
const scratch = mkdtempSync(join(tmpdir(), "akan-native-phone-print-"));

const run = (cmd: string[], timeout = 60_000) => {
  const p = Bun.spawnSync(cmd, { timeout });
  if (p.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed:\n${p.stdout.toString()}${p.stderr.toString()}`);
  return p.stdout.toString().trim();
};

const READ = `ObjC.import("Quartz");
function run([path]) {
  const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
  const title = ObjC.unwrap(pdf.documentAttributes.objectForKey("Title")) ?? "";
  return title + "\\n" + ObjC.unwrap(pdf.string);
}`;
/** The PDF's title on the first line, then its text. */
const read = (path: string) =>
  process.platform === "darwin"
    ? run(["osascript", "-l", "JavaScript", "-e", READ, path])
    : `\n${run(["pdftotext", "-layout", path, "-"])}`;

/** The colour of the first page's last corner, where nothing is printed. */
async function paper(path: string): Promise<string> {
  if (process.platform !== "darwin") {
    run(["pdftoppm", "-r", "20", "-f", "1", "-l", "1", "-singlefile", path, path]);
    return (await Bun.file(`${path}.ppm`).bytes()).slice(-3).join(" ");
  }
  run(["sips", "-s", "format", "bmp", path, "--out", `${path}.bmp`]);
  const bmp = await Bun.file(`${path}.bmp`).bytes();
  const first = new DataView(bmp.buffer).getUint32(10, true);
  return [...bmp.slice(first, first + 3)].reverse().join(" ");
}

const { adb } = platform === "android" ? androidTools() : { adb: "" };

/** Presses the first thing on the screen that `wanted` matches, once it is there. */
async function press(what: string, wanted: RegExp): Promise<void> {
  const at = await until(what, () => {
    run([adb, "shell", "uiautomator", "dump", "/sdcard/akan-native-print.xml"]);
    const nodes = run([adb, "shell", "cat", "/sdcard/akan-native-print.xml"]).match(/<node [^>]*>/g) ?? [];
    const node = nodes.find((node) => wanted.test(node) && node.includes('enabled="true"'));
    return /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/
      .exec(node ?? "")
      ?.slice(1)
      .map(Number);
  });
  const [left = 0, top = 0, right = 0, bottom = 0] = at;
  run([adb, "shell", "input", "tap", String((left + right) / 2), String((top + bottom) / 2)]);
}

async function saveAsPdf(name: string): Promise<string> {
  await press("the list of printers", /resource-id="com\.android\.printspooler:id\/destination_spinner"/);
  await press("the PDF printer", /text="Save as PDF"/);
  await press("the print dialog's button", /resource-id="com\.android\.printspooler:id\/print_button"/);
  await press("the button that saves the file", /resource-id="android:id\/button1"/);
  const file = join(scratch, `${name}.pdf`);
  await until(`the end of ${name}.pdf`, async () => {
    run([adb, "pull", `/sdcard/Download/${name} ${tag}.pdf`, file]);
    return (await Bun.file(file).slice(-16).text()).trimEnd().endsWith("%%EOF");
  });
  if (name === "element" && (await paper(file)) !== "255 255 255")
    throw new Error(`the element's paper is not white but ${await paper(file)}`);
  return read(file);
}

function writtenByPhone(name: string): string {
  const tmp = join(run(["xcrun", "simctl", "get_app_container", device ?? "booted", appId, "data"]), "tmp");
  const folder = join(tmp, "akan-native-files");
  const texts = readdirSync(folder)
    .filter((file) => file.endsWith(".pdf"))
    .map((file) => read(join(folder, file)));
  const text = texts.find((text) => text.startsWith(`${name} ${tag}\n`));
  if (text === undefined) throw new Error(`no PDF called ${name} ${tag} among ${texts.length} in ${folder}`);
  return text;
}

const [appearance, dark] =
  platform === "android"
    ? [[adb, "shell", "cmd", "uimode", "night"], "yes"]
    : [["xcrun", "simctl", "ui", device ?? "booted", "appearance"], "dark"];
const before = run(appearance).split(" ").at(-1) ?? "";
run([...appearance, dark]);

const cli = ["bun", join(root, "packages/cli/src/index.ts"), "run", platform, "--headless"];
const app = Bun.spawn(
  [
    ...cli,
    "--app",
    join(root, "examples/sample"),
    ...(device ? [platform === "ios" ? "--device" : "--avd", device] : []),
  ],
  { env: { ...process.env, AKAN_NATIVE_PUBLIC_PRINT_PROBE: tag }, stdout: "pipe", stderr: "inherit" },
);
let log = "";
void (async () => {
  const decoder = new TextDecoder();
  for await (const chunk of app.stdout) log += decoder.decode(chunk, { stream: true });
})();
const said = (name: string) => new RegExp(`AKAN_NATIVE_PRINT_PROBE ${name} (.*)`).exec(log)?.[1];

try {
  await until("the app", () => /logs below/.test(log), 900_000);
  const pages: Record<string, string> = {};
  for (const name of ["element", "page", ...(platform === "android" ? ["file"] : [])]) {
    if (platform === "android") pages[name] = await saveAsPdf(name);
    const answer = await until(`the page's answer for the ${name}`, () => said(name));
    pages[name] ??= writtenByPhone(name);
    console.info(`${name}: ${answer}, ${pages[name]?.length} characters`);
  }
  const { element = "", page = "", file } = pages;
  if (file !== undefined && file.trim() !== "Invoice 7") throw new Error(`the PDF is not on paper as it is: ${file}`);
  const lines = ["Receipt 1042", "Line 1\n", "Line 30"];
  const missing = lines.filter((line) => !element.includes(line));
  if (missing.length) throw new Error(`the element lacks ${JSON.stringify(missing)}:\n${element}`);
  if (element.includes("Not on paper") || element.includes("Akan Native Sample"))
    throw new Error(`more than the element is on paper:\n${element}`);
  if (!page.includes("Akan Native Sample")) throw new Error(`the page is not on paper:\n${page.slice(0, 800)}`);
  console.info("ok");
} catch (error) {
  console.error(log.split("\n").slice(-40).join("\n"));
  throw error;
} finally {
  app.kill();
  run([...appearance, before]);
}
