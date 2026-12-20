import { describe, expect, test } from "bun:test";
import { WithheldEnvFile } from "../lint/withheldEnvFile";
import { BunCheckOutput } from "./bunCheckOutput";

const root = "/work/space";

describe("BunCheckOutput", () => {
  test("reads one record per diagnostic, with the lines that elaborate it", () => {
    const { records, summary } = BunCheckOutput.read(
      [
        "apps/demo/page/(docs)/_index.tsx(4,14): error TS2322: Type '(value: number) => void' is not assignable to type 'Handler'.",
        "  Types of parameters 'value' and 'value' are incompatible.",
        "    Type 'string' is not assignable to type 'number'.",
        "apps/demo/server.ts(6,3): warning TS6133: 'port' is declared but its value is never read.",
        "error TS18003: No inputs were found in config file 'tsconfig.json'.",
        "",
      ].join("\n"),
      root,
    );

    expect(records).toEqual([
      {
        file: "apps/demo/page/(docs)/_index.tsx",
        line: 4,
        col: 14,
        code: "TS2322",
        severity: "error",
        message: [
          "Type '(value: number) => void' is not assignable to type 'Handler'.",
          "  Types of parameters 'value' and 'value' are incompatible.",
          "    Type 'string' is not assignable to type 'number'.",
        ].join("\n"),
      },
      {
        file: "apps/demo/server.ts",
        line: 6,
        col: 3,
        code: "TS6133",
        severity: "warning",
        message: "'port' is declared but its value is never read.",
      },
      {
        file: null,
        line: 0,
        col: 0,
        code: "TS18003",
        severity: "error",
        message: "No inputs were found in config file 'tsconfig.json'.",
      },
    ]);
    expect(summary).toEqual([]);
  });

  test("keeps the summary apart from the diagnostics, and drops a repeated one", () => {
    const line = "libs/kit/index.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.";
    const { records, summary } = BunCheckOutput.read(
      [line, line, "Found 2 errors in 1 file, checked 12 files [3.10ms]", "", "  2  libs/kit/index.ts:1"].join("\r\n"),
      root,
    );

    expect(records.map(({ file, line: row, col }) => [file, row, col])).toEqual([["libs/kit/index.ts", 1, 14]]);
    expect(summary).toEqual(["Found 2 errors in 1 file, checked 12 files [3.10ms]", "  2  libs/kit/index.ts:1"]);
  });

  test("names a file from the root when the checker printed it from the root's real path", () => {
    const { records } = BunCheckOutput.read(
      [
        "../../../var/work/apps/demo/server.ts(1,1): error TS2304: Cannot find name 'a'.",
        "libs/kit/index.ts(2,2): error TS2304: Cannot find name 'b'.",
      ].join("\n"),
      "/var/work",
      "/private/var/work",
    );

    expect(records.map(({ file }) => file)).toEqual(["apps/demo/server.ts", "libs/kit/index.ts"]);
  });

  test("withholds the text of an env file's diagnostic, its elaboration included", () => {
    const sentinel = "SENTINEL_JWT_SECRET_4f9c2a71e0b3";
    const { records, summary } = BunCheckOutput.read(
      [
        `apps/demo/env/env.server.main.ts(3,5): error TS2322: Type '"${sentinel}"' is not assignable to type '"other"'.`,
        `  The expected type comes from property 'jwt' which holds '"${sentinel}"'.`,
        "apps/demo/server.ts(1,1): error TS2304: Cannot find name 'a'.",
      ].join("\n"),
      root,
    );

    expect(records).toEqual([
      {
        file: "apps/demo/env/env.server.main.ts",
        line: 3,
        col: 5,
        code: "TS2322",
        severity: "error",
        message: WithheldEnvFile.note,
      },
      {
        file: "apps/demo/server.ts",
        line: 1,
        col: 1,
        code: "TS2304",
        severity: "error",
        message: "Cannot find name 'a'.",
      },
    ]);
    expect(JSON.stringify({ records, summary })).not.toContain(sentinel);
    expect(BunCheckOutput.print(records)).toBe(
      [
        `apps/demo/env/env.server.main.ts:3:5 - error TS2322: ${WithheldEnvFile.note}\n`,
        "apps/demo/server.ts:1:1 - error TS2304: Cannot find name 'a'.\n",
      ].join("\n"),
    );
  });
});
