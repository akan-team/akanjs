import { describe, expect, test } from "bun:test";

import {
  capitalize,
  formatNumber,
  formatPhone,
  isEmail,
  isPhoneNumber,
  isValidDate,
  lowerlize,
  mergeVersion,
  splitVersion,
} from ".";

describe("format and validation helpers", () => {
  test("capitalizes and lowerlizes only the first character", () => {
    expect(capitalize("akan")).toBe("Akan");
    expect(capitalize("aKan")).toBe("AKan");
    expect(lowerlize("Akan")).toBe("akan");
    expect(lowerlize("AKan")).toBe("aKan");
  });

  test("formats numbers while preserving decimal text", () => {
    expect(formatNumber("1234567")).toBe("1,234,567");
    expect(formatNumber("1,234,567.89")).toBe("1,234,567.89");
    expect(formatNumber("12abc34")).toBe("1,234");
  });

  test("formats supported phone number lengths", () => {
    expect(formatPhone("0101234567")).toBe("010-123-4567");
    expect(formatPhone("010-1234-5678")).toBe("010-1234-5678");
    expect(formatPhone("0212345678")).toBe("02-1234-5678");
    expect(formatPhone("12345")).toBe("12345");
    expect(formatPhone("")).toBe("");
  });

  test("writes a Korean number that arrives whole with dashes, however its card spells it", () => {
    const spellings = [
      "01012345678",
      "010 1234 5678",
      "010.1234.5678",
      "(010) 1234-5678",
      "+821012345678",
      "+82 10-1234-5678",
      "+82-10-1234-5678",
      "+82 (0)10 1234 5678",
      "+8201012345678",
      "\u202a+82 10-1234-5678\u202c",
      "010\u00a01234\u00a05678",
    ];
    for (const spelling of spellings) expect([spelling, formatPhone(spelling)]).toEqual([spelling, "010-1234-5678"]);
    expect(formatPhone("011 234 5678")).toBe("011-234-5678");
    expect(formatPhone("+82 31-123-4567")).toBe("031-123-4567");
  });

  test("leaves a number of another country, and one that is not whole, as it is", () => {
    const kept = ["+12125551234", "+1-2125551234", "+1 (415) 555-2671", "12125551234", "+447911123456", "+82", "+82 0"];
    for (const text of [...kept, "010-1234-567", "010-12", "0504-1234-5678", "call 01012345678"])
      expect([text, formatPhone(text)]).toEqual([text, text]);
  });

  test("grows dashes as a number is typed, and lets one be deleted", () => {
    const typed = (keys: string) => [...keys].reduce((text, key) => formatPhone(`${text}${key}`), "");
    expect(typed("0101234567")).toBe("010-123-4567");
    expect(typed("01012345678")).toBe("010-1234-5678");
    expect(typed("+821012345678")).toBe("010-1234-5678");
    expect(typed("+82 10-1234-5678")).toBe("010-1234-5678");
    for (const oneDashDeleted of ["0101234-5678", "010-12345678", "010123-4567", "010-1234567"])
      expect(formatPhone(oneDashDeleted)).toBe(oneDashDeleted);
  });

  test("validates email and phone strings", () => {
    expect(isEmail("user@example.com")).toBe(true);
    expect(isEmail("user.name@example.co.kr")).toBe(true);
    expect(isEmail("not-an-email")).toBe(false);
    expect(isEmail(null)).toBe(false);
    expect(isEmail("first-last@mail.example-host.io")).toBe(true);
    for (const real of ["first+tag@gmail.com", "o'brien@example.com", "x@example.photography", "a..b@docomo.example"])
      expect([real, isEmail(real)]).toEqual([real, true]);
    expect(isEmail("a@b-co")).toBe(false);
    expect(isEmail("a@b@example.com")).toBe(false);
    expect(isEmail("a b@example.com")).toBe(false);
    for (const twoOrNone of [
      "a<b@example.com>",
      "a,b@example.com",
      "a;b@example.com",
      '"a"b@example.com',
      "a:b@example.com",
    ])
      expect([twoOrNone, isEmail(twoOrNone)]).toEqual([twoOrNone, false]);
    expect(isEmail(`${"0".repeat(5000)}!`)).toBe(false);
    expect(isEmail(`0@${"0".repeat(5000)}!`)).toBe(false);

    expect(isPhoneNumber("010-1234-5678")).toBe(true);
    expect(isPhoneNumber("031-123-4567")).toBe(true);
    expect(isPhoneNumber("01012345678")).toBe(false);
    const korean = ["02-123-4567", "02-1234-5678", "0505-123-4567", "0507-1234-5678", "070-1234-5678"];
    const abroad = ["+14155552671", "+1 415 555 2671", "+1 (415) 555-2671", "+44 20 7946 0958", "+82 10-1234-5678"];
    for (const real of [...korean, ...abroad, "+6834000", formatPhone("0212345678"), formatPhone("+821012345678")])
      expect([real, isPhoneNumber(real)]).toEqual([real, true]);
    const none = [
      "415-555-2671",
      "+0 415 555 2671",
      "+1",
      "+1 415",
      `+${"1".repeat(16)}`,
      "+1 415 555 2671 ext 3",
      "+-",
    ];
    for (const text of [...none, "010-12345678", "010-1234-567"])
      expect([text, isPhoneNumber(text)]).toEqual([text, false]);
    expect(isPhoneNumber(undefined)).toBe(false);
  });

  test("a 02 or 050x number ends in its own groups, typed with dashes or without, and gives up a dash", () => {
    const typed = (keys: string) => [...keys].reduce((text, key) => formatPhone(`${text}${key}`), "");
    for (const phone of ["02-123-4567", "02-1234-5678", "0505-123-4567", "0507-1234-5678"]) {
      const digits = phone.replaceAll("-", "");
      for (const written of [typed(phone), typed(digits), formatPhone(phone), formatPhone(digits)])
        expect([written, isPhoneNumber(written)]).toEqual([phone, true]);
      for (const oneDashDeleted of [phone.replace("-", ""), phone.replace(/-(?=\d+$)/, "")])
        expect(formatPhone(oneDashDeleted)).toBe(oneDashDeleted);
    }
  });

  test("validates dates from strings and Date instances", () => {
    expect(isValidDate("2025-01-01")).toBe(true);
    expect(isValidDate("not-a-date")).toBe(false);
    expect(isValidDate(new Date("2025-01-01T00:00:00.000Z"))).toBe(true);
    expect(isValidDate(new Date("not-a-date"))).toBe(false);
  });

  test("splits and merges semantic version parts", () => {
    expect(splitVersion("1.2.3")).toEqual({ major: "1", minor: "2", patch: "3" });
    expect(mergeVersion(1, 2, 3)).toBe("1.2.3");
    expect(() => splitVersion("1.2")).toThrow("Invalid version");
  });
});
