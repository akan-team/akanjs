// Desktop: the webview prints, through the shell (shell ops `print.*`): NSPrintOperation on macOS
// (native/desktop/src/print.rs), ICoreWebView2_16 on Windows (win/print.rs), WebKitPrintOperation on Linux
// (linux/print.rs). `print.open` on Windows only refuses an app nobody attends; the page opens the dialog (src/index.ts).
//
// A PDF goes to the shell as a file: PDFKit on macOS, Windows.Data.Pdf drawn on the printer (win/print_file.rs), GTK's
// dialog on Linux (linux/print_file.rs). Linux needs no dialog for `sendFile`, and neither macOS nor Linux for `sendRaw`:
// that is CUPS' own `lp`, which macOS brings and Linux may lack.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkObject } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { appTempDir, makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import {
  checkCopies,
  checkData,
  checkFilePaper,
  checkPaper,
  checkPrinter,
  checkTitle,
  type PrintBridge,
} from "./common.ts";
import type { Printer } from "./index.ts";

const jobsDir = (ctx: DesktopContext) => join(appTempDir(ctx.app.id), "print");

export type Runner = (argv: string[]) => Promise<{ code: number; stderr: string }>;

const spawnRunner: Runner = async (argv) => {
  const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  return { code, stderr };
};

export interface DesktopPrintOptions {
  /** Runs `lp`. Tests give a stand-in, so nothing reaches a printer. */
  run?: Runner;
  /** Where `lp` is, or null. */
  lp?: () => string | null;
  platform?: NodeJS.Platform;
}

/** The name CUPS knows a printer by. macOS shows people another one: "Office Printer" is Office_Printer. */
async function queueOf(printer: string | undefined, ctx: DesktopContext, platform: NodeJS.Platform): Promise<string> {
  if (platform === "darwin") return ((await ctx.shell("print.queue", { printer })) as { queue: string }).queue;
  const { printers } = (await ctx.shell("print.printers")) as { printers: Printer[] };
  const found = printers.find((p) => (printer === undefined ? p.isDefault : p.name === printer));
  if (found) return found.name;
  throw new AkanNativeError(
    "NOT_FOUND",
    printer === undefined ? "this computer has no default printer" : `there is no printer called "${printer}"`,
  );
}

export function createDesktopPrint({
  run = spawnRunner,
  lp = () => Bun.which("lp"),
  platform = process.platform,
}: DesktopPrintOptions = {}) {
  let files = 0;

  const newFile = (ctx: DesktopContext, extension: string) =>
    join(makePrivateDir(jobsDir(ctx)), `${process.pid}-${++files}.${extension}`);

  async function withFile(
    ctx: DesktopContext,
    extension: string,
    bytes: Uint8Array,
    use: (path: string) => Promise<unknown>,
  ) {
    const path = newFile(ctx, extension);
    writeFileSync(path, bytes, { mode: 0o600 });
    try {
      await use(path);
    } finally {
      rmSync(path, { force: true });
    }
  }

  /**
   * The dialog belongs to its call: taken back, or with its page gone, it closes. The page has put itself back by then,
   * and the dialog would print all of it.
   */
  async function showDialog(ctx: DesktopContext, op: string, args: Record<string, unknown>) {
    const tag = crypto.randomUUID();
    const dismiss = () =>
      void ctx
        .shell("print.dismiss", { tag })
        .catch((error: unknown) => console.warn("[akan-native] print: print.dismiss failed", error));
    //? On Windows the page opens its dialog itself, and nothing closes the one a PDF has.
    const signal = platform === "win32" ? undefined : ctx.signal;
    signal?.addEventListener("abort", dismiss, { once: true });
    try {
      await ctx.shell(op, { ...args, tag });
    } finally {
      signal?.removeEventListener("abort", dismiss);
    }
  }

  async function sendWithLp(ctx: DesktopContext, printer: string | undefined, args: string[]) {
    const command = lp();
    if (!command)
      throw new AkanNativeError("UNSUPPORTED", "this computer has no lp command: install cups-client to print this");
    const queue = await queueOf(printer, ctx, platform);
    const { code, stderr } = await run([command, "-d", queue, ...args]);
    if (code !== 0) throw new AkanNativeError("INTERNAL", `lp did not take the job (${code}): ${stderr.trim()}`);
  }

  return defineDesktopPlugin<PrintBridge>({
    id: "print",
    setup(ctx) {
      // PDFs of an earlier session are no longer reachable (their FileRefs are gone).
      rmSync(jobsDir(ctx), { recursive: true, force: true });
    },
    methods: {
      async open(options, ctx) {
        await showDialog(ctx, "print.open", { title: checkTitle(checkObject(options ?? {}).title) });
      },
      async openFile(options, ctx) {
        const o = checkObject(options);
        const title = checkTitle(o.title) ?? ctx.app.name;
        await withFile(ctx, "pdf", checkData(o.data), (path) => showDialog(ctx, "print.openFile", { path, title }));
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
      async sendFile(options, ctx) {
        const o = checkObject(options);
        const [title, printer] = [checkTitle(o.title) ?? ctx.app.name, checkPrinter(o.printer)];
        const [paper, copies] = [checkFilePaper(o.paper), checkCopies(o.copies)];
        const media = paper ? ["-o", `media=Custom.${paper.width}x${paper.height}mm`] : [];
        await withFile(ctx, "pdf", checkData(o.data), (path) =>
          platform === "linux"
            ? sendWithLp(ctx, printer, ["-t", title, "-n", String(copies), ...media, path])
            : ctx.shell("print.sendFile", { path, title, printer, paper, copies }),
        );
      },
      async sendRaw(options, ctx) {
        const o = checkObject(options);
        const [title, printer] = [checkTitle(o.title) ?? ctx.app.name, checkPrinter(o.printer)];
        await withFile(ctx, "raw", checkData(o.data), (path) =>
          platform === "win32"
            ? ctx.shell("print.raw", { path, title, printer })
            : sendWithLp(ctx, printer, ["-t", title, "-o", "raw", path]),
        );
      },
      async toPdf(options, ctx) {
        const o = checkObject(options ?? {});
        const [title, paper] = [checkTitle(o.title), checkPaper(o.paper)];
        const path = newFile(ctx, "pdf");
        await ctx.shell("print.pdf", { path, title, paper });
        return { file: ctx.registerFile(path, "application/pdf", { temporary: true }) };
      },
    },
  });
}

export default createDesktopPrint();
