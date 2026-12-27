import {
  type CallOptions,
  definePlugin,
  type FileRef,
  platform,
  type Plugin,
} from "../../../packages/core/src/index.ts";
import type { PrintBridge } from "./common.ts";
import { fileJob, rawJob } from "./file.ts";
import { printPage, withPrintJob } from "./job.ts";
import { web } from "./web.ts";

/** What of the page is printed, and under which name. */
export interface PrintOptions {
  /** An element of the page or its selector. Default: the whole page. */
  element?: Element | string;
  /** The job's name in the printer's queue and the PDF's title. Default: the document's title. */
  title?: string;
}

/** A PDF: its bytes, or a file the app holds, such as one of `toPdf`, `filePicker` or `filesystem`. */
export type PrintFile = Uint8Array | Blob | FileRef;

export interface OpenOptions extends PrintOptions {
  /** Prints this PDF and not the page, through `openFile`. */
  file?: PrintFile;
}

/** Millimetres. */
export interface PrintPaper {
  width: number;
  height: number;
  /** White space on all four sides. Default: 0, for labels and receipt rolls. A PDF has its own and takes none. */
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
  /**
   * Prints this PDF and not the page, through `sendFile`, and so with `native.desktop.print.sendFile: true` alone. It
   * keeps its own size, and is made smaller where it is larger than the paper.
   */
  file?: PrintFile;
  /** A name `printers()` answered. Default: the system's default printer. */
  printer?: string;
  /** 1 to 999. Default: 1. */
  copies?: number;
}

export interface RawOptions {
  /** What the printer is sent, unchanged: ESC/POS for a receipt printer, ZPL for a label printer. */
  data: Uint8Array;
  /** A name `printers()` answered. Default: the system's default printer. */
  printer?: string;
  /** The job's name in the printer's queue. Default: the app's name. */
  title?: string;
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
  open(options?: OpenOptions): Promise<void>;
  /**
   * What `open` calls for a `file`. A browser and an app that was built before PDFs could be printed lack it: there
   * `isSupported("openFile")` is false, and the call rejects UNSUPPORTED.
   */
  openFile(options: OpenOptions): Promise<void>;
  /** The printers set up on this computer. */
  printers(): Promise<{ printers: Printer[] }>;
  /**
   * Prints without a dialog. Resolves when the system took the job, not when the paper is out: a printer that is
   * switched off keeps it waiting in its queue. Rejects NOT_FOUND when there is no such printer.
   */
  send(options?: SendOptions): Promise<void>;
  /**
   * What `send` calls for a `file`, as `open` calls `openFile`. Rejects NOT_ALLOWED unless
   * `native.desktop.print.sendFile` is true in `akan.config.ts`.
   */
  sendFile(options: SendOptions): Promise<void>;
  /**
   * Sends bytes in the printer's own language, without a dialog and without a driver changing them. Resolves and rejects
   * as `send` does, and rejects UNSUPPORTED on a Linux computer without the `lp` command (`cups-client`), and NOT_ALLOWED
   * unless `native.desktop.print.sendRaw` is true in `akan.config.ts`.
   */
  sendRaw(options: RawOptions): Promise<void>;
  /**
   * Writes the page or the element as a PDF; not on Android. The file lasts until `releaseFile(file)`, else until the app
   * starts again.
   */
  toPdf(options?: PdfOptions): Promise<{ file: FileRef }>;
}

const handle = definePlugin<PrintBridge>("print", {
  methods: ["open", "openFile", "printers", "send", "sendFile", "sendRaw", "toPdf"],
  web,
});

//? WebView2 shows its own print dialog from window.print() only, and tells the page, not the shell, when it closes.
const pagePrints = platform === "windows";

const openFile = async (options: OpenOptions, call?: CallOptions) =>
  handle.openFile(await fileJob(options), call ?? {});

const sendFile = async (options: SendOptions, call?: CallOptions) =>
  handle.sendFile(await fileJob(options), call ?? {});

export type Print = Plugin<PrintApi>;

/** Printing: the system's dialog everywhere it has one; without a dialog on the desktops; to a PDF there and on an iPhone. */
export const print: Print = Object.freeze({
  ...handle,
  open: async (options?: OpenOptions, call?: CallOptions) => {
    if (options?.file !== undefined) return openFile(options, call);
    return withPrintJob(options, async (job) => {
      await handle.open(job, call ?? {});
      if (pagePrints) await printPage();
    });
  },
  openFile,
  send: async (options?: SendOptions, call?: CallOptions) =>
    options?.file !== undefined
      ? sendFile(options, call)
      : withPrintJob(options, (job) => handle.send(job, call ?? {})),
  sendFile,
  sendRaw: async (options: RawOptions, call?: CallOptions) => handle.sendRaw(rawJob(options), call ?? {}),
  toPdf: (options?: PdfOptions, call?: CallOptions) => withPrintJob(options, (job) => handle.toPdf(job, call ?? {})),
});
