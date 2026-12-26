import { describe, expect, test } from "bun:test";
import { RouteSourceValidator } from "./routeSourceValidator";

const devOnlyOf = (config: string, head = "") =>
  RouteSourceValidator.validateRouteSourceExports(
    `import { page } from "akanjs/client";\nimport { shared } from "../shared";\n${head}\nexport default page()${config}.render(() => null);\n`,
    "page/tool.tsx",
    "page",
  ).devOnly;

describe("DevOnlyConfig", () => {
  test("reads the literal wherever the file holds it: inline, a quoted key, a const, a spread, an earlier .config()", () => {
    expect(devOnlyOf(".config({ devOnly: true })")).toBe(true);
    expect(devOnlyOf('.config({ ["devOnly"]: true })')).toBe(true);
    expect(devOnlyOf(".config(tool)", "const tool = { devOnly: true } satisfies PageConfig;")).toBe(true);
    expect(devOnlyOf(".config({ ...tool, cache: true })", "const tool = { devOnly: true } as const;")).toBe(true);
    expect(devOnlyOf(".config(tool)", "const base = { devOnly: true };\nconst tool = { ...base };")).toBe(true);
    expect(devOnlyOf(".config({ devOnly: true }).config({ cache: true })")).toBe(true);
  });

  test("reads a config that never names it as a normal page", () => {
    expect(devOnlyOf("")).toBe(false);
    expect(devOnlyOf(".config({ cache: true })")).toBe(false);
    expect(devOnlyOf(".config(tool)", "const tool = { safeArea: true };")).toBe(false);
    expect(devOnlyOf(".config({ ...(flag ? { cache: true } : {}), ...(flag && { safeArea: true }) })")).toBe(false);
  });

  test("lets a literal after a part it cannot read decide", () => {
    expect(devOnlyOf(".config({ ...shared, devOnly: false })")).toBe(false);
    expect(devOnlyOf(".config({ ...shared, devOnly: true })")).toBe(true);
    expect(devOnlyOf(".config({ devOnly: true, ...tool })", "const tool = { devOnly: false };")).toBe(false);
  });

  test("refuses a config that may name it where the build cannot read, naming the part", () => {
    const refusals = {
      ".config(shared)": "`shared` in its .config() may set devOnly",
      ".config({ ...shared })": "`shared` in its .config() may set devOnly",
      ".config({ devOnly: true, ...shared })": "`shared` in its .config() may set devOnly",
      ".config({ [key]: true })": "`[key]` in its .config() may set devOnly",
      ".config(flag ? { devOnly: true } : {})": "`flag ? { devOnly: true } : {}` in its .config() may set devOnly",
      ".config({ ...(flag && { devOnly: true }) })": "`flag && { devOnly: true }` in its .config() may set devOnly",
      ".config(toolConfig({ cache: true }))": "`toolConfig({ cache: true })` in its .config() may set devOnly",
    };
    for (const [config, reason] of Object.entries(refusals)) expect(() => devOnlyOf(config)).toThrow(reason);
    expect(() => devOnlyOf(".config(tool)", "let tool = { cache: true };")).toThrow("`tool` in its .config()");
  });

  test("refuses the shorthand as it refuses a variable", () => {
    for (const config of [
      ".config({ devOnly })",
      ".config({ devOnly: devOnly })",
      ".config({ get devOnly() { return true; } })",
    ])
      expect(() => devOnlyOf(config, "const devOnly = true;")).toThrow("devOnly must be a literal true or false");
  });
});
