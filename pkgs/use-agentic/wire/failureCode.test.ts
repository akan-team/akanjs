import { describe, expect, test } from "bun:test";
import { codeOfAnswer, codeOfStatus, failureCodeOf, isFailureCode } from "./failureCode";

describe("failureCode", () => {
  test("names a status as akanjs's AkanError does, and one it has no name for by its number", () => {
    expect([401, 403, 429, 500, 418].map(codeOfStatus)).toEqual([
      "unauthorized",
      "forbidden",
      "tooManyRequests",
      "internalError",
      "http418",
    ]);
  });

  test("takes a dictionary key or a camelCase token, never prose or a proxy's code", () => {
    expect(["note.error.missing", "notFound", "ECONNRESET", "not found", "x".repeat(65), 3].map(isFailureCode)).toEqual(
      [true, true, false, false, false, false],
    );
  });

  test("reads an answer's key before its token, except on a 401 or 403", () => {
    expect(codeOfAnswer(400, { error: "note.error.missing", code: "badRequest" })).toBe("note.error.missing");
    expect(codeOfAnswer(403, { error: "note.error.owner", code: "forbidden" })).toBe("forbidden");
    expect(codeOfAnswer(403, { error: "note.error.owner" })).toBe("forbidden");
    expect(codeOfAnswer(502, { code: "ECONNRESET" })).toBe("badGateway");
    expect(codeOfAnswer(500, "<html>")).toBe("internalError");
  });

  test("reads what a thrown value named itself", () => {
    expect(failureCodeOf({ error: "note.error.missing", code: "x" })).toBe("note.error.missing");
    expect(failureCodeOf({ code: "rateLimited" })).toBe("rateLimited");
    expect(failureCodeOf({ code: "Rate limited" })).toBeUndefined();
    expect(failureCodeOf("note.error.missing")).toBeUndefined();
  });
});
