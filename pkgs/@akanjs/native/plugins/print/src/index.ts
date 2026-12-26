import {
  type CallOptions,
  definePlugin,
  type FileRef,
  platform,
  type Plugin,
} from "../../../packages/core/src/index.ts";
import type { PrintBridge } from "./common.ts";
import { printPage, withPrintJob } from "./job.ts";
import { web } from "./web.ts";

/** What of the page is printed, and under which name. */
export interface PrintOptions {
  /** An element of the page or its selector. Default: the whole page. */
  element?: Element | string;
  /** The job's name in the printer's queue and the PDF's title. Default: the document's title. */
  title?: string;
}

/** Millimetres. */
export interface PrintPaper {
  width: number;
  height: number;
  /** White space on all four sides. Default: 0, for labels and receipt rolls. */
  margin?: number;
}

export interface PdfOptions extends PrintOptions {
  /**
   * Default: the default printer's paper with the system's margins. An iPhone names no printer: A4, or Letter where the
   * device's region uses it, with half an inch around.
   */
  paper?: PrintPaper;
}

export interface SendOptions extends PdfOptions {
  /** A name `printers()` answered. Default: the system's default printer. */
  printer?: string;
  /** 1 to 999. Default: 1. */
  copies?: number;
}

export interface Printer {
  name: string;
  isDefault: boolean;
}

export interface PrintApi {
  /**
   * The system's print dialog. Resolves when it is closed, whether the person printed or not: browsers do not tell.
   * Rejects NOT_ALLOWED in an app nobody attends (`desktop.recovery: "reload"`).
   */
  open(options?: PrintOptions): Promise<void>;
  /** The printers set up on this computer. */
  printers(): Promise<{ printers: Printer[] }>;
  /**
   * Prints without a dialog. Resolves when the system took the job, not when the paper is out: a printer that is
   * switched off keeps it waiting in its queue. Rejects NOT_FOUND when there is no such printer.
   */
  send(options?: SendOptions): Promise<void>;
  /**
   * Writes the page or the element as a PDF; not on Android. The file lasts until `releaseFile(file)`, else until the app
   * starts again.
   */
  toPdf(options?: PdfOptions): Promise<{ file: FileRef }>;
}

const handle = definePlugin<PrintBridge>("print", {
  methods: ["open", "printers", "send", "toPdf"],
  web,
});

//? WebView2 shows its own print dialog from window.print() only, and tells the page, not the shell, when it closes.
const pagePrints = platform === "windows";

export type Print = Plugin<PrintApi>;

/** Printing: the system's dialog everywhere it has one; without a dialog on the desktops; to a PDF there and on an iPhone. */
export const print: Print = Object.freeze({
  ...handle,
  open: (options?: PrintOptions, call?: CallOptions) =>
    withPrintJob(options, async (job) => {
      await handle.open(job, call ?? {});
      if (pagePrints) await printPage();
    }),
  send: (options?: SendOptions, call?: CallOptions) => withPrintJob(options, (job) => handle.send(job, call ?? {})),
  toPdf: (options?: PdfOptions, call?: CallOptions) => withPrintJob(options, (job) => handle.toPdf(job, call ?? {})),
});
