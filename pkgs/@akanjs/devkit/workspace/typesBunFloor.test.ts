import { describe, expect, test } from "bun:test";
import { TypesBunFloor } from "./typesBunFloor";

describe("TypesBunFloor", () => {
  test("is below for a 1.4 or older range and not for 1.5, newer, or a tag", () => {
    expect(["^1.4.9", "~1.3.0", "1.4.0", ">=1.4.0 <2", "^0.9.0"].map((range) => TypesBunFloor.isBelow(range))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(
      ["^1.5.0", "1.5.2", "^1.6.1", "^2.0.0", "latest", "workspace:*", undefined].map(TypesBunFloor.isBelow),
    ).toEqual([false, false, false, false, false, false, false]);
  });

  test("raises a declared lower range in either field and adds nothing when it is not declared", () => {
    const low = {
      dependencies: { "@types/bun": "^1.4.0" },
      devDependencies: { "@types/bun": "1.3.0", other: "1.0.0" },
    };
    expect(TypesBunFloor.raise(low)).toBe(true);
    expect(low).toEqual({
      dependencies: { "@types/bun": "^1.5.0" },
      devDependencies: { "@types/bun": "^1.5.0", other: "1.0.0" },
    });
    const none = { devDependencies: { typescript: "5.9.0" } };
    expect(TypesBunFloor.raise(none)).toBe(false);
    expect(none).toEqual({ devDependencies: { typescript: "5.9.0" } });
  });
});
