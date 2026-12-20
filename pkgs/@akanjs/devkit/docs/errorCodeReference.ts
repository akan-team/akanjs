import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { devkitAssetDir } from "../util/devkitAssets";
import { type ErrorCodeRow, ErrorCodeScan } from "./errorCodeScan";

export interface ErrorCodeGroup {
  codes: string[];
  byStatus: boolean;
  statusCode: number | null;
  error: string;
  forwarded: boolean;
  wire: boolean;
  file: string;
}

export interface ErrorCodeData {
  groups: ErrorCodeGroup[];
  statuses: { statusCode: number; code: string; reason: string }[];
  keys: { key: string; en: string; ko: string }[];
}

export class ErrorCodeReference {
  static readonly guideline = "errorCodes";
  static readonly dictionaryFile = "dictionary/base.dictionary.ts";

  static target() {
    return path.join(
      devkitAssetDir("guidelines"),
      ErrorCodeReference.guideline,
      `${ErrorCodeReference.guideline}.instruction.md`,
    );
  }

  static collect(akanjsDir: string): ErrorCodeRow[] {
    return new ErrorCodeScan(akanjsDir).rows();
  }

  static data(akanjsDir: string): ErrorCodeData {
    const scan = new ErrorCodeScan(akanjsDir);
    const groups = new Map<string, ErrorCodeGroup>();
    for (const { code, ...row } of scan.rows()) {
      const key = `${row.error}|${row.statusCode}|${row.forwarded}|${row.wire}|${row.file}|${row.byStatus}`;
      const group = groups.get(key) ?? { codes: [], ...row };
      if (code !== null && !group.codes.includes(code)) group.codes.push(code);
      groups.set(key, group);
    }
    return {
      groups: [...groups.values()],
      statuses: [...scan.statuses].map(([statusCode, [code, reason]]) => ({ statusCode, code, reason })),
      keys: ErrorCodeReference.#dictionaryKeys(akanjsDir),
    };
  }

  static render(akanjsDir: string): string {
    const scan = new ErrorCodeScan(akanjsDir);
    const rows = scan.rows();
    const yesNo = (value: boolean) => (value ? "yes" : "no");
    return [
      "# Akan.js error codes",
      "",
      "Generated from the akanjs sources of this release: every code a framework error carries, so a caller branches on",
      "`error.code`, or the `code` of the JSON it was answered with, rather than on the message.",
      "",
      "- A **forwarded** error answers with its own JSON. Any other `AkanError` answers with its code and status, and in",
      "  production with the status's reason in place of its message, which can name a table, a file or what a provider",
      "  said (`akan start` and `AKAN_ERROR_DETAIL=1` keep the message).",
      "- **Code on the wire** says whether that JSON carries `code`. A forwarded error whose JSON leaves it out is told",
      "  apart by its `error` key and status.",
      "- An app's own failure is a dictionary `Err`, which carries its key in `error` instead of one of these codes.",
      '- In code, `AkanError.is(error, "<code>")` tests any framework error for a code, and `<Class>.is(error)` one class.',
      "",
      "## Codes",
      "",
      "| Codes | Status | Error | Forwarded | Code on the wire | Source |",
      "|---|---|---|---|---|---|",
      ...ErrorCodeReference.#grouped(rows).map(
        ({ row, cells }) =>
          `| ${cells.join(", ")} | ${row.statusCode ?? "set when thrown"} | \`${row.error}\` | ${yesNo(row.forwarded)} | ${yesNo(row.wire)} | \`${row.file}\` |`,
      ),
      "",
      "## Codes by status",
      "",
      "An error coded by its status, such as an `Exception`, takes its code from `AkanError.codeOfStatus`:",
      "",
      "| Status | Code | Reason |",
      "|---|---|---|",
      ...[...scan.statuses].map(([status, [code, reason]]) => `| ${status} | \`${code}\` | ${reason} |`),
      "",
      "Any other status is coded `http<status>`, with the reason `Internal Server Error` from 500 and `Request Failed`",
      "below it.",
      "",
    ].join("\n");
  }

  static #grouped(rows: ErrorCodeRow[]) {
    const groups = new Map<string, { row: ErrorCodeRow; cells: string[] }>();
    for (const row of rows) {
      const key = `${row.error}|${row.statusCode}|${row.forwarded}|${row.wire}|${row.file}`;
      const cell = ErrorCodeReference.#codeCell(row);
      const group = groups.get(key);
      if (!group) groups.set(key, { row, cells: [cell] });
      else if (!group.cells.includes(cell)) group.cells.push(cell);
    }
    return [...groups.values()];
  }

  static #dictionaryKeys(akanjsDir: string) {
    const file = path.join(akanjsDir, ErrorCodeReference.dictionaryFile);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const keys: ErrorCodeData["keys"] = [];
    const visit = (node: ts.Node) => {
      const [sentences] = ts.isCallExpression(node) ? node.arguments : [];
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "error" &&
        sentences &&
        ts.isObjectLiteralExpression(sentences)
      )
        for (const entry of sentences.properties) {
          if (!ts.isPropertyAssignment(entry) || !ts.isArrayLiteralExpression(entry.initializer)) continue;
          const [en, ko] = entry.initializer.elements;
          if (en && ko && ts.isStringLiteralLike(en) && ts.isStringLiteralLike(ko))
            keys.push({ key: `base.error.${entry.name.getText(source)}`, en: en.text, ko: ko.text });
        }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return keys;
  }

  static #codeCell(row: ErrorCodeRow) {
    if (row.code !== null) return `\`${row.code}\``;
    return row.byStatus ? "by status" : "set when thrown";
  }
}

if (import.meta.main) {
  const akanjsDir = path.resolve(import.meta.dir, "../../../akanjs");
  const target = ErrorCodeReference.target();
  await Bun.write(target, ErrorCodeReference.render(akanjsDir));
}
