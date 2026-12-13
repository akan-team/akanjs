import { describe, expect, test } from "bun:test";
import ts from "typescript";
import type { SourceFileInfo } from "./qualityScanner";
import { TestOnlyExportScanner } from "./testOnlyExportScanner";

const fileOf = (file: string, content: string): SourceFileInfo => ({
  file,
  absolutePath: `/repo/${file}`,
  content,
  sourceFile: ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  ),
});

const scan = (files: Record<string, string>) =>
  new TestOnlyExportScanner().scan(Object.entries(files).map(([file, content]) => fileOf(file, content)));

const layout = [
  "export const groupLabelHeight = 30;",
  "export const computeGroupBoxes = () => [groupLabelHeight];",
  "export const groupEdgeStrips = (pad: number): number[] => (pad > 0 ? groupEdgeStrips(pad - 1) : []);",
  "export const layoutBoard = () => 1;",
  "",
].join("\n");

const layoutTest = [
  'import { computeGroupBoxes, groupEdgeStrips, groupLabelHeight, layoutBoard } from "./boardLayout";',
  "test(() => [computeGroupBoxes(), groupEdgeStrips(1), groupLabelHeight, layoutBoard()]);",
  "",
].join("\n");

describe("TestOnlyExportScanner", () => {
  test("flags an export only tests reference, even when it calls itself", () => {
    const warnings = scan({
      "apps/demo/webkit/boardLayout.ts": layout,
      "apps/demo/webkit/boardLayout.test.ts": layoutTest,
      "apps/demo/ui/Board.tsx":
        'import { layoutBoard } from "@apps/demo/webkit";\nexport const Board = () => layoutBoard();\n',
    });

    expect(warnings.map((warning) => warning.message)).toEqual([
      'Exported "computeGroupBoxes" is referenced only by tests: apps/demo/webkit/boardLayout.test.ts.',
      'Exported "groupEdgeStrips" is referenced only by tests: apps/demo/webkit/boardLayout.test.ts.',
    ]);
    expect(warnings[0]).toMatchObject({
      rule: "akan.global.test-only-export",
      scope: "global",
      file: "apps/demo/webkit/boardLayout.ts",
      line: 2,
      locations: [{ file: "apps/demo/webkit/boardLayout.test.ts", line: 1 }],
    });
  });

  test("passes an export another source file uses, or that a function in its own file uses", () => {
    const warnings = scan({
      "apps/demo/webkit/boardLayout.ts": layout,
      "apps/demo/webkit/boardLayout.test.ts": layoutTest,
      "apps/demo/ui/Board.tsx": [
        'import * as webkit from "@apps/demo/webkit";',
        "export const Board = () => [webkit.computeGroupBoxes(), webkit.groupEdgeStrips(2), webkit.layoutBoard()];",
        "",
      ].join("\n"),
    });

    expect(warnings).toEqual([]);
  });

  test("flags an export of common/ or srvkit/ that no file references, but not one of ui/ or webkit/", () => {
    const warnings = scan({
      "apps/demo/common/unused.ts": "export const unused = 1;\nexport const used = 2;\n",
      "apps/demo/srvkit/relay.ts": "export class Relay {}\n",
      "apps/demo/ui/Spare.tsx": "export const Spare = () => null;\n",
      "apps/demo/page/_index.tsx": 'import { used } from "@apps/demo/common";\nexport default () => used;\n',
      "apps/other/page/_index.tsx": "const unused = 3;\nexport default () => unused;\n",
    });

    expect(warnings.map(({ rule, file, line, message }) => ({ rule, file, line, message }))).toEqual([
      {
        rule: "akan.global.unused-export",
        file: "apps/demo/common/unused.ts",
        line: 1,
        message: 'Exported "unused" is referenced by no other file of its app.',
      },
      {
        rule: "akan.global.unused-export",
        file: "apps/demo/srvkit/relay.ts",
        line: 1,
        message: 'Exported "Relay" is referenced by no other file of its app.',
      },
    ]);
  });

  test("leaves lib facets and lib modules alone", () => {
    expect(
      scan({
        "libs/demo/common/unused.ts": "export const unused = 1;\n",
        "libs/demo/webkit/signedIn.ts": "export const signedIn = () => true;\n",
        "libs/demo/webkit/signedIn.test.ts": 'import { signedIn } from "./signedIn";\ntest(() => signedIn());\n',
        "apps/demo/lib/post/post.constant.ts": "export class PostInput {}\n",
        "apps/demo/lib/post/post.signal.test.ts": "const input = new PostInput();\n",
      }),
    ).toEqual([]);
  });
});
