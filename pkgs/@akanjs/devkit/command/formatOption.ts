import { Logger } from "akanjs/common";
import { renderPrimitiveReport } from "../workflow/render";
import type { PrimitiveFormat, PrimitiveWriteReport } from "../workflow/types";

const formatChoices = { text: ["text", "json"], markdown: ["markdown", "json"], json: ["json"] } as const;
export type FormatKind = keyof typeof formatChoices;

interface FormatOption<Kind extends FormatKind> {
  readonly desc: "output format";
  readonly default: Kind;
  readonly enum: (typeof formatChoices)[Kind];
  readonly flag?: string;
}

export const formatOption = <const Kind extends FormatKind>(kind: Kind, flag?: string): FormatOption<Kind> => ({
  desc: "output format",
  default: kind,
  enum: formatChoices[kind],
  ...(flag ? { flag } : {}),
});

export const printReport = (report: PrimitiveWriteReport, format: PrimitiveFormat) => {
  Logger.rawLog(renderPrimitiveReport(report, format));
  if (report.status === "failed") process.exitCode = 1;
};
