import { describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { InputParser } from "akanjs/constant";
import { McpExecutionContext } from "../server/mcp/McpExecutionContext";
import { deserializeArg } from "./argDeserializer";
import { ArgItems } from "./argItems";
import { EndpointInfo } from "./endpointInfo";
import { JsonSchemaBuilder } from "./schema/JsonSchemaBuilder";

const id = "0123456789abcdef01234567";
const ids = (count: number) => Array.from({ length: count }, () => id);
const refusalOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
};

describe("list argument limit", () => {
  test("a list over the default is refused by a typed 400 before any of it is parsed", () => {
    const arg = EndpointInfo.getArgInfo("body", "userIds", [ID]);
    expect(deserializeArg(arg, ids(ArgItems.defaultMax))).toHaveLength(ArgItems.defaultMax);

    const parse = spyOn(InputParser, "parse");
    const refusal = refusalOf(() => deserializeArg(arg, ids(300_000)));
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect(refusal).toMatchObject({
      error: "base.error.tooManyItems",
      statusCode: 400,
      data: { name: "userIds", max: ArgItems.defaultMax },
    });
  });

  test("an argument names its own limit, lower, higher or none", () => {
    const few = EndpointInfo.getArgInfo("body", "userIds", [ID], { maxItems: 2 });
    expect(deserializeArg(few, ids(2))).toHaveLength(2);
    expect(refusalOf(() => deserializeArg(few, ids(3)))).toMatchObject({ data: { max: 2 } });
    for (const maxItems of [20_000, Infinity]) {
      const many = EndpointInfo.getArgInfo("body", "points", [Int], { maxItems });
      expect(deserializeArg(many, Array(20_000).fill(1))).toHaveLength(20_000);
    }
  });

  test("a nested list is counted whole, empty lists among it", () => {
    const grid = EndpointInfo.getArgInfo("body", "grid", [[Int]], { maxItems: 6 });
    expect(
      deserializeArg(grid, [
        [1, 2],
        [3, 4],
      ]),
    ).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(
      refusalOf(() =>
        deserializeArg(grid, [
          [1, 2, 3],
          [4, 5],
        ]),
      ),
    ).toMatchObject({ statusCode: 400 });
    expect(refusalOf(() => deserializeArg(grid, Array(7).fill([])))).toMatchObject({ statusCode: 400 });
  });

  test("an agent's call is refused in words, and its schema says a named limit", () => {
    const arg = EndpointInfo.getArgInfo("body", "userIds", [ID], { maxItems: 2 });
    const context = new McpExecutionContext(new Request("http://localhost/mcp"), {});
    expect(() => context.parseArg(arg, ids(3))).toThrow('Argument "userIds" takes at most 2 items.');

    const schema = new JsonSchemaBuilder();
    const wire = { type: "body", refName: "ID", name: "userIds", arrDepth: 1 } as const;
    expect(schema.arg({ ...wire, maxItems: 2 })).toMatchObject({ type: "array", maxItems: 2 });
    expect(schema.arg(wire)).not.toHaveProperty("maxItems");
  });

  test("a limit on an argument that is no list, or one no list fits, is refused where it is declared", () => {
    expect(() => EndpointInfo.getArgInfo("body", "userId", ID, { maxItems: 2 })).toThrow("userId");
    for (const maxItems of [0, -1, Number.NaN])
      expect(() => EndpointInfo.getArgInfo("body", "userIds", [ID], { maxItems })).toThrow("userIds");
  });
});
