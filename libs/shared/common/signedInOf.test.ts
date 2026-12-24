import { describe, expect, test } from "bun:test";
import { signedInOf } from "./signedInOf";

describe("signedInOf", () => {
  const failing = (error: unknown) => signedInOf<{ id: string }>(() => Promise.reject(error));
  const refused = (statusCode: number) => Object.assign(new Error("refused"), { statusCode });

  test("hands on the account the server knows, and that there is none", async () => {
    expect(await signedInOf(async () => ({ id: "u1" }))).toEqual({ id: "u1" });
    expect(await signedInOf(async () => null)).toBeNull();
  });

  test("a refused token or a removed account is nobody", async () => {
    expect(await Promise.all([401, 403, 404].map((status) => failing(refused(status))))).toEqual([null, null, null]);
  });

  test("a read that got no answer says nothing of who is signed in", async () => {
    const errors = [new TypeError("Failed to fetch"), refused(429), refused(500), refused(503), "offline", null];
    expect(await Promise.all(errors.map(failing))).toEqual(errors.map(() => undefined));
  });
});
