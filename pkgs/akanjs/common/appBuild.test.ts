import { describe, expect, test } from "bun:test";
import { appBuildContract } from "./appBuild";

const { acceptOf, read, readAccept, textOf } = appBuildContract;
const build = { platform: "ios", version: "1.4.2", build: 57 } as const;

describe("the build an installed app names in its calls", () => {
  test("goes with the framework's own Accept, and comes off again", () => {
    expect(textOf(build)).toBe("ios-1.4.2+57");
    expect(acceptOf("application/json", "ios-1.4.2+57")).toBe("application/json;akan-app=ios-1.4.2+57");
    expect(acceptOf("application/json, */*", "ios-1.4.2+57")).toBe("application/json;akan-app=ios-1.4.2+57, */*");
    expect(acceptOf("application/json;akan-app=ios-1.4.1+56", "ios-1.4.2+57")).toBe(
      "application/json;akan-app=ios-1.4.2+57",
    );
    expect(acceptOf("application/json;akan-app=ios-1.4.1+56", null)).toBe("application/json");
    expect(acceptOf("text/csv", "ios-1.4.2+57")).toBe("text/csv");
    expect(readAccept("application/json;akan-app=ios-1.4.2+57, */*")).toEqual(build);
  });

  test("stays a value of `Accept` a cross-origin call may send without asking", () => {
    const longest = textOf({ platform: "windows", version: "999999999.999999999.999999999", build: 2_100_000_000 });
    const accept = acceptOf("application/json, */*", longest);
    expect(read(longest)).not.toBeNull();
    expect(accept.length).toBeLessThanOrEqual(128);
    expect(accept).not.toMatch(/["():<>?@[\\\]{}]/);
  });

  test("is nothing when a browser, or a caller writing its own text, sent it", () => {
    for (const accept of [
      null,
      "application/json",
      "text/html,application/xhtml+xml",
      "application/json;akan-app=",
      "application/json;akan-app=ios-1.4.2",
      "application/json;akan-app=web-1.4.2+57",
      "application/json;akan-app=ios-1.4.2+57\u001b[2J",
      `application/json;akan-app=ios-${"9".repeat(200)}+1`,
    ])
      expect(readAccept(accept)).toBeNull();
  });
});
