// Desktop: the webview prints, through the shell (shell ops `print.*`): NSPrintOperation on macOS
// (native/desktop/src/print.rs), ICoreWebView2_16 on Windows (win/print.rs), WebKitPrintOperation on Linux
// (linux/print.rs). `print.open` on Windows only refuses an app nobody attends; the page opens the dialog (src/index.ts).
import { rmSync } from "node:fs";
import { join } from "node:path";
import { checkObject } from "../../../packages/core/src/args.ts";
import { appTempDir, makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { checkCopies, checkPaper, checkPrinter, checkTitle, type PrintBridge } from "./common.ts";
import type { Printer } from "./index.ts";

const pdfDir = (ctx: DesktopContext) => join(appTempDir(ctx.app.id), "print");

export function createDesktopPrint() {
  let pdfs = 0;

  return defineDesktopPlugin<PrintBridge>({
    id: "print",
    setup(ctx) {
      // PDFs of an earlier session are no longer reachable (their FileRefs are gone).
      rmSync(pdfDir(ctx), { recursive: true, force: true });
    },
    methods: {
      async open(options, ctx) {
        await ctx.shell("print.open", { title: checkTitle(checkObject(options ?? {}).title) });
      },
      async printers(_args, ctx) {
        return (await ctx.shell("print.printers")) as { printers: Printer[] };
      },
      async send(options, ctx) {
        const o = checkObject(options ?? {});
        await ctx.shell("print.send", {
          title: checkTitle(o.title),
          printer: checkPrinter(o.printer),
          paper: checkPaper(o.paper),
          copies: checkCopies(o.copies),
        });
      },
      async toPdf(options, ctx) {
        const o = checkObject(options ?? {});
        const [title, paper] = [checkTitle(o.title), checkPaper(o.paper)];
        const path = join(makePrivateDir(pdfDir(ctx)), `${process.pid}-${++pdfs}.pdf`);
        await ctx.shell("print.pdf", { path, title, paper });
        return { file: ctx.registerFile(path, "application/pdf", { temporary: true }) };
      },
    },
  });
}

export default createDesktopPrint();
