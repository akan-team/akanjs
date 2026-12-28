import { describe, expect, test } from "bun:test";
import { RoomQuery } from "./roomQuery";

describe("whether the arguments of a live room are the ones its query was built for", () => {
  const markOf = (value: unknown) => RoomQuery.argsMarkOf([value]);

  test("is told by all they hold, in any order of keys", () => {
    const caller = { id: "a", roles: ["user"], self: { team: null, at: 1 } };
    expect(markOf({ self: { at: 1, team: null }, roles: ["user"], id: "a" })).toBe(markOf(caller));
    expect(markOf({ ...caller, roles: ["admin"] })).not.toBe(markOf(caller));
    expect(markOf(undefined)).toBe(markOf(null));
  });

  test("leaves out the token's own times, and no field of the app's that has such a name", () => {
    const tokenOf = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
    const callerOf = (exp: number) => ({ name: "a", iat: exp - 60, exp, nbf: exp - 60, jti: `${exp}` });
    const markOfRenewed = (exp: number, value: object) =>
      RoomQuery.argsMarkOf(RoomQuery.withoutTimesOf(tokenOf(callerOf(exp)), [value]));
    expect(markOfRenewed(100, callerOf(100))).toBe(markOfRenewed(200, callerOf(200)));
    expect(markOfRenewed(100, { exp: 5 })).not.toBe(markOfRenewed(100, { exp: 6 }));
    expect(markOfRenewed(100, { ...callerOf(100), name: "b" })).not.toBe(markOfRenewed(100, callerOf(100)));
    expect(RoomQuery.withoutTimesOf("a device's key", [callerOf(100)])).toEqual([callerOf(100)]);
  });

  test.each([
    [
      "an instance",
      new (class Caller {
        readonly #name = "a";
        isNamed = this.#name.length > 0;
      })(),
    ],
    ["a map", new Map([["a", 1]])],
    ["a function", { on: () => null }],
    ["a number no JSON tells", [Number.NaN]],
    ["a value within itself", Object.assign([], { 0: {} }).map((item, _, all) => Object.assign(item, { all }))],
  ])("is not told of %s", (_, value) => {
    expect(markOf(value)).toBeNull();
  });
});
