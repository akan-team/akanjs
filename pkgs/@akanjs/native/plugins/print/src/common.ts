import { checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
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

export interface PrintBridge {
  open(job?: OpenJob): Promise<void>;
  printers(): Promise<{ printers: Printer[] }>;
  send(job?: SendJob): Promise<void>;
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

export function checkCopies(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 999)
    throw invalidArgs("copies must be a whole number from 1 to 999");
  return value;
}

export const checkPrinter = (value: unknown) => text(value, "printer");

export const checkTitle = (value: unknown) => text(value, "title");
