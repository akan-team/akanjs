import { env, fileBlob, isAkanNativeError, platform } from "@akanjs/native/core";
import { appState } from "@akanjs/native/plugins/app-state";
import { print } from "@akanjs/native/plugins/print";

const assert = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message);
};

const code = (call: Promise<unknown>) =>
  call.then(
    () => "resolved",
    (error: unknown) => (isAkanNativeError(error) ? error.code : String(error)),
  );

/** A page as an app has one: fixed, scrolling, and the element deep inside, with a picture no one scrolled to. */
function receipt(): () => void {
  const page = document.createElement("div");
  page.style.cssText = "position:fixed;inset:0;overflow:auto;transform:translateX(0);opacity:0;pointer-events:none";
  page.innerHTML = `<p>Not on paper</p><main style="height:40px;overflow:auto"><section id="selftest-receipt">
<h2>Receipt 1042</h2>${Array.from({ length: 30 }, (_, i) => `<p>Line ${i + 1}</p>`).join("")}<img src="/tray.png" loading="lazy" alt="" /></section></main>`;
  document.body.append(page);
  return () => page.remove();
}

const RECEIPT = { element: "#selftest-receipt", title: "Receipt 1042", paper: { width: 80, height: 200 } };

/** The media box of the first page in points, where the writer leaves page objects readable (Quartz and Skia do). */
const mediaBox = (pdf: string) =>
  /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf)?.slice(1).map(Number) ?? null;

async function pdfOf(options?: Parameters<typeof print.toPdf>[0]): Promise<{ size: number; text: string }> {
  const { file } = await print.toPdf(options);
  assert(file.mime === "application/pdf", `mime ${file.mime}`);
  const bytes = new Uint8Array(await (await fileBlob(file)).arrayBuffer());
  const text = new TextDecoder("latin1").decode(bytes);
  assert(text.startsWith("%PDF-"), "the file is not a PDF");
  return { size: bytes.length, text };
}

/** The print sheet of a phone, closed by the page: no one is there to do it. */
async function checkSheet(): Promise<string> {
  const closing = new AbortController();
  const closed = code(print.open(RECEIPT, { signal: closing.signal }));
  const early = await Promise.race([closed, new Promise<null>((resolve) => setTimeout(resolve, 2500, null))]);
  assert(early === null, `the sheet did not stay open: ${early}`);
  closing.abort();
  assert((await closed) === "CANCELLED", "a sheet the page closes answers CANCELLED");
  if (platform === "android") {
    let state = "";
    for (let i = 0; i < 25 && state !== "active"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      ({ state } = await appState.getState());
    }
    assert(state === "active", `the dialog is still over the app, which is ${state}`);
  }
  return "open: closed by the page";
}

async function checkPdfs(): Promise<string> {
  const one = await pdfOf(RECEIPT);
  const box = mediaBox(one.text);
  const [width, height] = [RECEIPT.paper.width, RECEIPT.paper.height].map((mm) => (mm / 25.4) * 72);
  const near = (side = 0, wanted = 0) => Math.abs(side - wanted) < 1.5;
  assert(!box || (near(box[0], width) && near(box[1], height)), `paper ${box} points, not ${width},${height}`);
  assert(/\/Subtype\s*\/Image/.test(one.text), "the lazy picture is not on paper");
  const page = await pdfOf();
  return `element ${one.size} bytes${box ? ` on ${box.join("×")} points` : ""}, page ${page.size} bytes`;
}

async function checkPrinters(): Promise<string> {
  const { printers } = await print.printers();
  assert(printers.filter((p) => p.isDefault).length <= 1, "more than one default printer");
  assert((await code(print.send({ ...RECEIPT, printer: "no such printer" }))) === "NOT_FOUND", "no such printer");
  assert((await code(print.send({ copies: 0 }))) === "INVALID_ARGS", "no copies");
  //? `akan-native test` ends a dialog by a timer. WebView2's own ends by a click alone.
  if (platform !== "windows") await print.open(RECEIPT);
  const wanted = env.PUBLIC_SELFTEST_PRINTER;
  if (wanted) {
    assert(
      printers.some((p) => p.name === wanted),
      `no ${wanted} among ${printers.map((p) => p.name).join(", ") || "no printers"}`,
    );
    await print.send({ ...RECEIPT, printer: wanted });
  }
  return `${printers.length} printers${wanted ? `, sent to ${wanted}` : ""}`;
}

export async function checkPrint(): Promise<string> {
  if (platform === "web") return `open: ${print.implementation("open")}`;
  const phone = platform === "ios" || platform === "android";
  const remove = receipt();
  try {
    const done: string[] = [];
    if (platform === "android") assert((await code(print.toPdf())) === "UNSUPPORTED", "toPdf: expected UNSUPPORTED");
    else done.push(await checkPdfs());
    if (phone) assert((await code(print.send(RECEIPT))) === "UNSUPPORTED", "send: expected UNSUPPORTED");
    //? iOS takes half a second to close a sheet, and refuses the next until then: the second call comes at once.
    if (phone) await checkSheet();
    done.push(await (phone ? checkSheet() : checkPrinters()));
    assert(document.querySelector("[data-akan-native-print]") === null, "the page keeps a mark");
    return done.join(", ");
  } finally {
    remove();
  }
}

/** What scripts/vm/phone-print-check.ts reads back: the element, then the page, as PDFs or in the system's dialog. */
export async function probePrint(tag: string): Promise<void> {
  receipt();
  for (const [name, options] of Object.entries({ element: RECEIPT, page: {} })) {
    const job = { ...options, title: `${name} ${tag}` };
    const said = platform === "ios" ? `${(await pdfOf(job)).size} bytes` : await code(print.open(job));
    console.info(`AKAN_NATIVE_PRINT_PROBE ${name} ${said}`);
  }
}
