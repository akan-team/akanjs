import { base64ToBytes, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import type { FileRef } from "../../../packages/core/src/index.ts";
import type { Printer, PrintPaper } from "./index.ts";

/** What crosses the bridge: the page prepares the element itself (job.ts). */
interface OpenJob {
  title?: string;
}

interface PdfJob extends OpenJob {
  paper?: PrintPaper;
}

interface SendJob extends PdfJob {
  printer?: string;
  copies?: number;
}

interface OpenFileJob extends OpenJob {
  /** The PDF, in base64. */
  data: string;
}

interface SendFileJob extends SendJob {
  data: string;
}

interface RawJob extends OpenJob {
  data: string;
  printer?: string;
}

/**
 * A PDF has methods of its own: an app built before them would ignore the argument and print the page, and these it
 * refuses.
 */
export interface PrintBridge {
  open(job?: OpenJob): Promise<void>;
  openFile(job: OpenFileJob): Promise<void>;
  printers(): Promise<{ printers: Printer[] }>;
  send(job?: SendJob): Promise<void>;
  sendFile(job: SendFileJob): Promise<void>;
  sendRaw(job: RawJob): Promise<void>;
  toPdf(job?: PdfJob): Promise<{ file: FileRef }>;
}

//? The longest roll a label or receipt driver takes is a few metres; WebView2 fails without a message on huge pages.
const MAX_MM = 5000;

const text = (value: unknown, key: string): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !value.trim()) throw invalidArgs(`${key} must be a non-empty string`);
  return value;
};

const isMm = (value: unknown, min: number): value is number =>
  typeof value === "number" && value >= min && value <= MAX_MM;

export function checkPaper(value: unknown): Required<PrintPaper> | undefined {
  if (value === undefined || value === null) return undefined;
  const { width, height, margin = 0 } = checkObject(value, "paper");
  if (!isMm(width, 1) || !isMm(height, 1))
    throw invalidArgs(`paper.width and paper.height must be millimetres from 1 to ${MAX_MM}`);
  if (!isMm(margin, 0) || margin * 2 >= Math.min(width, height))
    throw invalidArgs("paper.margin must leave room between the margins");
  return { width, height, margin };
}

/** The paper for a PDF, whose pages bring their margins along. */
export function checkFilePaper(value: unknown): Required<PrintPaper> | undefined {
  const paper = checkPaper(value);
  if (paper?.margin) throw invalidArgs("paper.margin is for a page or an element: a PDF has its own margins");
  return paper;
}

export function checkData(value: unknown): Uint8Array {
  if (typeof value !== "string" || !value) throw invalidArgs("data must be base64 and not empty");
  return base64ToBytes(value);
}

export function checkCopies(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 999)
    throw invalidArgs("copies must be a whole number from 1 to 999");
  return value;
}

export const checkPrinter = (value: unknown) => text(value, "printer");

export const checkTitle = (value: unknown) => text(value, "title");
