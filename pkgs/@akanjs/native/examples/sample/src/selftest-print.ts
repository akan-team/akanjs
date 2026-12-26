import { env, fileBlob, isAkanNativeError, platform } from "@akanjs/native/core";
import { print } from "@akanjs/native/plugins/print";

const assert = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message);
};

const code = (call: Promise<unknown>) =>
  call.then(
    () => "resolved",
    (error: unknown) => (isAkanNativeError(error) ? error.code : String(error)),
  );

/** A page as an app has one: fixed, scrolling, and the element deep inside. */
function receipt(): () => void {
  const page = document.createElement("div");
  page.style.cssText = "position:fixed;inset:0;overflow:auto;transform:translateX(0);opacity:0;pointer-events:none";
  page.innerHTML = `<p>Not on paper</p><main style="height:40px;overflow:auto"><section id="selftest-receipt">
<h2>Receipt 1042</h2>${Array.from({ length: 30 }, (_, i) => `<p>Line ${i + 1}</p>`).join("")}</section></main>`;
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

export async function checkPrint(): Promise<string> {
  const desktop = platform === "macos" || platform === "windows" || platform === "linux";
  if (!desktop) {
    assert((await code(print.toPdf())) === "UNSUPPORTED", "toPdf: expected UNSUPPORTED");
    return `open: ${print.implementation("open")}`;
  }
  const remove = receipt();
  try {
    const one = await pdfOf(RECEIPT);
    const box = mediaBox(one.text);
    const [width, height] = [RECEIPT.paper.width, RECEIPT.paper.height].map((mm) => (mm / 25.4) * 72);
    const near = (side = 0, wanted = 0) => Math.abs(side - wanted) < 1.5;
    assert(!box || (near(box[0], width) && near(box[1], height)), `paper ${box} points, not ${width},${height}`);
    const page = await pdfOf();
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
    assert(document.querySelector("[data-akan-native-print]") === null, "the page keeps a mark");
    return `element ${one.size} bytes${box ? ` on ${box.join("×")} points` : ""}, page ${page.size} bytes, ${printers.length} printers${wanted ? `, sent to ${wanted}` : ""}`;
  } finally {
    remove();
  }
}
