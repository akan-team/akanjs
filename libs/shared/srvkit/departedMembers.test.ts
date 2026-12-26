import { describe, expect, test } from "bun:test";
import { via } from "akanjs/constant";

import * as cnst from "../lib/cnst";
import { DepartedMembers } from "./departedMembers";

describe("DepartedMembers", () => {
  test("does nothing unless an app names the days, and refuses a number that is none", () => {
    expect(DepartedMembers.policyOf()).toEqual({ purgeAfterDays: null });
    expect(DepartedMembers.policyOf({})).toEqual({ purgeAfterDays: null });
    expect(DepartedMembers.policyOf({ purgeAfterDays: 0 })).toEqual({ purgeAfterDays: 0 });
    for (const days of [Number.NaN, Number.POSITIVE_INFINITY, -1])
      expect(() => DepartedMembers.policyOf({ purgeAfterDays: days })).toThrow(/invalidPurgeAfterDays/);
  });

  test("empties every secret field but what says what happened to the account", () => {
    const { emptiedFields } = DepartedMembers;
    expect(emptiedFields).toEqual(
      expect.arrayContaining(["name", "accountId", "password", "phone", "discord", "notiInfo", "verifiedEmails"]),
    );
    for (const kept of ["leaveInfo", "restrictInfo", "agreePolicies", "appleRefreshToken", "nickname", "roles"])
      expect(emptiedFields).not.toContain(kept);
  });

  test("takes along the secret fields an app adds to its user, and leaves its other fields", () => {
    class AppUserInput extends via((field) => ({ favoriteColor: field(String).optional() }), cnst.UserInput) {}
    class AppUserObject extends via(
      AppUserInput,
      (field) => ({ residentNumber: field.secret(String).optional() }),
      cnst.UserObject,
    ) {}
    class AppLightUser extends via(AppUserObject, ["nickname"] as const, () => ({}), cnst.LightUser) {}
    class AppUser extends via(AppUserObject, AppLightUser, () => ({}), cnst.User) {}

    expect(AppUser).toBeDefined();
    expect(DepartedMembers.emptiedFields).toContain("residentNumber");
    expect(DepartedMembers.emptiedFields).not.toContain("favoriteColor");
  });
});
