import { describe, expect, test } from "bun:test";
import { AkanAppConfig } from "./akanConfig";

const base = { name: "repo", version: "1.0.0", description: "repo" };
const configOf = (config: object, packageJson: object = {}) =>
  new AkanAppConfig({ name: "portal" } as never, [], { ...base, ...packageJson }, config, {
    repoName: "akanjs",
    serveDomain: "akanjs.com",
    env: "debug" as const,
    portOffset: 0,
    workspaceRoot: "/workspace",
  });

describe("the production image of an app", () => {
  test("is a Dockerfile given whole for every environment and variant, as it was written", () => {
    const config = configOf({ docker: "FROM scratch" });
    expect([
      config.dockerfile,
      config.dockerfileFor("local"),
      config.dockerfileFor("main", { variant: "edge" }),
    ]).toEqual(["FROM scratch", "FROM scratch", "FROM scratch"]);
  });

  test("installs the version the workspace names, its dependencies before its devDependencies, then akanjs's own", () => {
    const { dependencies } = configOf(
      { externalLibs: ["sharp", "canvas"] },
      { dependencies: { sharp: "2.0.0" }, devDependencies: { sharp: "1.0.0", canvas: "3.0.0" } },
    ).getProductionPackageJson();
    expect(dependencies).toMatchObject({ sharp: "2.0.0", canvas: "3.0.0" });
    expect(dependencies?.react).toMatch(/^[\^~]?\d/);
    expect(() => configOf({ externalLibs: ["gone"] }).getProductionPackageJson()).toThrow(
      new Error("Dependency gone not found in package.json"),
    );
  });

  test("hands out a list of drivers of its own each time", () => {
    const config = configOf({});
    config.getDatabaseModeRuntimePackages("cluster").length = 0;
    expect(config.getDatabaseModeRuntimePackages("cluster")).not.toEqual([]);
  });

  test("names the base paths its pages are served under, and none where there is none", () => {
    const routes = ["shop", "/docs/"].map((basePath) => ({ basePath, domains: {} }));
    expect(configOf({ routes }).getProductionEnv("main")).toMatchObject({
      AKAN_PUBLIC_BASE_PATHS: "shop,docs",
      AKAN_PUBLIC_ENV: "main",
    });
    expect(configOf({}).getProductionEnv()).not.toHaveProperty("AKAN_PUBLIC_BASE_PATHS");
    expect(configOf({}).getProductionEnv().AKAN_PUBLIC_ENV).toBe("debug");
  });
});
