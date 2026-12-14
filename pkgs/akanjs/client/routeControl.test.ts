import { describe, expect, test } from "bun:test";
import { AkanError } from "../base/akanError";
import { AkanNotFoundError, AkanRedirectError, isRouteControl } from "./routeControl";

describe("route control errors", () => {
  test("carry a code and the status they answer with", () => {
    const missing = new AkanNotFoundError();
    expect(AkanError.is(missing, "notFound")).toBe(true);
    expect(missing.statusCode).toBe(404);
    const redirect = new AkanRedirectError("/en", "push", 308);
    expect(redirect.code).toBe("redirect");
    expect(redirect.statusCode).toBe(308);
    expect(redirect.message).toBe("Redirect to /en");
    expect(isRouteControl(redirect)).toBe(true);
    expect(isRouteControl(missing)).toBe(true);
  });
});
