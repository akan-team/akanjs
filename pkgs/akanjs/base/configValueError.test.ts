import { describe, expect, test } from "bun:test";
import { enumOf } from "./base";
import { ConfigValueError } from "./configValueError";
import { DatabaseModes } from "./databaseModes";
import { EnumLookupError } from "./enumLookupError";

describe("coded base errors", () => {
  test("a database mode refusal carries its code", () => {
    const refused = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return error;
      }
    };
    expect(ConfigValueError.is(refused(() => DatabaseModes.parse("nope", "X")))).toBe(true);
    expect(refused(() => DatabaseModes.parseList(" , ", "X"))).toMatchObject({ code: "noDatabaseMode" });
    expect(
      refused(() => DatabaseModes.resolve({ requested: "cluster", declared: "single", local: false })),
    ).toMatchObject({
      code: "databaseModeNotBuilt",
    });
  });

  test("an enum lookup miss carries its code", () => {
    const Status = enumOf<"Status", number>("Status", [1, 2] as const);
    expect(() => Status.indexOf(4)).toThrow(EnumLookupError);
  });
});
