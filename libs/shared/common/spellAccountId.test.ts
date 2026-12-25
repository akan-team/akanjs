import { describe, expect, test } from "bun:test";

import { accountIdSpellingsOf, spellAccountId } from "./spellAccountId";

describe("spellAccountId", () => {
  test("gives a mailbox one spelling however it was typed", () => {
    for (const typed of ["Kang@Example.com", "KANG@EXAMPLE.COM", " kang@example.com ", "kang@example.com"])
      expect([typed, spellAccountId(typed)]).toEqual([typed, "kang@example.com"]);
  });

  test("keeps a tag and the dots of a name, which may be accounts of their own", () => {
    expect(spellAccountId("Kang.M+Work@Gmail.com")).toBe("kang.m+work@gmail.com");
  });

  test("folds A to Z only, so an id with any other letter keeps that letter", () => {
    for (const letter of ["É", "Ñ", "Ω", "İ", "ı", "ſ", "\u212A"])
      expect(spellAccountId(`${letter}Mil@Example.com`)).toBe(`${letter}mil@example.com`);
  });

  test("leaves an SSO row's id, and one that is no address, as it is", () => {
    for (const id of ["apple:001Ab.CD", "github:1234", "OldLogin", "remote:Kang@example.com", " Kang", "a@b@C"])
      expect(spellAccountId(id)).toBe(id);
  });
});

describe("accountIdSpellingsOf", () => {
  test("names the typed spelling, the stored one and the one with a phone's capital, each once", () => {
    expect(accountIdSpellingsOf("KANG@example.com")).toEqual([
      "KANG@example.com",
      "kang@example.com",
      "Kang@example.com",
    ]);
    expect(accountIdSpellingsOf("kang@example.com")).toEqual(["kang@example.com", "Kang@example.com"]);
    expect(accountIdSpellingsOf("1kang@example.com")).toEqual(["1kang@example.com"]);
  });

  test("names no capital for a first letter outside a to z", () => {
    for (const id of ["émil@example.com", "ıan@example.com", "ſam@example.com"])
      expect(accountIdSpellingsOf(id)).toEqual([id]);
  });

  test("names no other spelling of an id that is no address", () => {
    for (const id of ["apple:001Ab.CD", "oldlogin"]) expect(accountIdSpellingsOf(id)).toEqual([id]);
  });
});
