import { describe, expect, test } from "bun:test";
import { parseSource } from "../util/typescript";
import { ComponentFileScanner } from "./componentFileScanner";

const file = "apps/demo/ui/Card.tsx";
const reported = (content: string) =>
  new ComponentFileScanner()
    .scan([{ file, absolutePath: `/ws/${file}`, content, sourceFile: parseSource(file, content) }])
    .map(({ message }) => message.split(".")[0]);

describe("ComponentFileScanner", () => {
  test("counts a component as exported however the file exports it", () => {
    for (const content of [
      "export const Card = () => null;",
      "export default function Card() { return null; }",
      "const Card = () => null;\nexport { Card };",
      "const Card = () => null;\nexport { Card as default };",
      "const Card = () => null;\nexport default Card;",
      "function Card() { return null; }\nexport default Card;",
    ])
      expect([content, reported(content)]).toEqual([content, []]);
  });

  test("reports a component the file keeps to itself", () => {
    expect(reported("const Row = () => null;\nconst Card = () => <Row />;\nexport default Card;")).toEqual([
      'Component file declares non-exported function "Row"',
    ]);
  });
});
