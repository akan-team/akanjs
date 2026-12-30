import { describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { createPassedPrimitiveReport } from "../workflow/primitiveReport";
import { formatOption, printReport } from "./formatOption";

describe("formatOption", () => {
  test("declares each report format with json as the alternative", () => {
    expect(formatOption("text")).toEqual({ desc: "output format", default: "text", enum: ["text", "json"] });
    expect(formatOption("markdown", "o")).toEqual({
      desc: "output format",
      default: "markdown",
      enum: ["markdown", "json"],
      flag: "o",
    });
    expect(formatOption("json")).toEqual({ desc: "output format", default: "json", enum: ["json"] });
  });

  test("printReport writes the report as json or markdown", () => {
    const report = createPassedPrimitiveReport({ command: "create-view", changedFiles: [], target: "demo" });
    const printed: string[] = [];
    const rawLog = spyOn(Logger, "rawLog").mockImplementation((text?: string) => {
      printed.push(text ?? "");
    });
    printReport(report, "json");
    printReport(report, "markdown");
    const passed = process.exitCode;
    printReport({ ...report, status: "failed" }, "json");
    const failed = process.exitCode;
    process.exitCode = 0;
    rawLog.mockRestore();
    expect([passed ?? 0, failed]).toEqual([0, 1]);
    expect(JSON.parse(printed[0] ?? "")).toEqual(report);
    expect(printed[1]).toContain("create-view");
  });
});
