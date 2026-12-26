import { describe, expect, test } from "bun:test";
import { StoreAccountId } from "./storeAccountId";

describe("StoreAccountId", () => {
  test("an id goes into a UUID and comes back, in whichever case the store answers", () => {
    const uuid = StoreAccountId.toUuid("65a1b2c3d4e5f60718293a4b");
    expect(uuid).toBe("65a1b2c3-d4e5-8f60-8718-293a4b000000");
    expect(StoreAccountId.fromUuid(uuid.toUpperCase())).toBe("65a1b2c3d4e5f60718293a4b");
  });

  test("a UUID of the app's own stays what it is", () => {
    for (const uuid of ["7e3fb20b-4cdb-47cc-936d-99d65f608138", "019503f1-7c2a-7b3e-8a51-2f0c1d000000"]) {
      expect(StoreAccountId.toUuid(uuid)).toBe(uuid);
      expect(StoreAccountId.fromUuid(uuid)).toBe(uuid);
    }
  });
});
