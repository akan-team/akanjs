import { describe, expect, test } from "bun:test";
import { AkanAppConfig } from "./akanConfig";
import type { AkanRouteConfig } from "./types";

const packageJson = { name: "repo", version: "1.0.0", description: "repo" };
const configOf = (routes: AkanRouteConfig[], name = "portal", serveDomain = "akanjs.com") =>
  new AkanAppConfig(
    { name } as never,
    [],
    packageJson,
    { routes },
    {
      repoName: "akanjs",
      serveDomain,
      env: "debug" as const,
      portOffset: 0,
      workspaceRoot: "/workspace",
    },
  );

describe("the routes of an app", () => {
  test("give an app without a base path its hosts, in lower case and without a port, then one per branch", () => {
    const config = configOf(
      [{ domains: { main: ["Portal.Example.com:8080", ""] as string[], staging: ["portal.example.com"] } }],
      "Portal",
      "Akan.Example",
    );
    expect([...config.domains]).toEqual([
      "portal.example.com",
      "portal-debug.akan.example",
      "portal-develop.akan.example",
      "portal-main.akan.example",
      "portal-staging.akan.example",
    ]);
    expect([...config.branches]).toEqual(["debug", "develop", "main", "staging"]);
    expect([config.basePaths.size, config.subRoutes.size]).toEqual([0, 0]);
  });

  test("give each base path its own hosts, gathered over every route that names it", () => {
    const config = configOf([
      { basePath: "/shop/", domains: { main: ["shop.example.com"] } },
      { domains: { main: ["example.com"] } },
      { basePath: "shop", domains: { develop: ["dev.shop.example.com"] } },
    ]);
    expect([...config.basePaths]).toEqual(["shop"]);
    expect([...config.domains]).toEqual(["example.com"]);
    expect([...config.subRoutes].map(([basePath, hosts]) => [basePath, [...hosts]])).toEqual([
      [
        "shop",
        [
          "shop.example.com",
          "dev.shop.example.com",
          "shop-debug.akanjs.com",
          "shop-develop.akanjs.com",
          "shop-main.akanjs.com",
        ],
      ],
    ]);
  });

  test("take one set of lib pages per base path, said once or the same twice", () => {
    const shop = (syncPageLibs: string[] | boolean) => ({ basePath: "shop", domains: {}, syncPageLibs });
    expect(() => configOf([shop(["shared"]), shop(["shared"])])).not.toThrow();
    expect(() => configOf([shop(["shared"]), shop(true)])).toThrow(
      new Error(
        'Two routes in apps/portal/akan.config.ts share basePath "shop" and set different syncPageLibs: a basePath mounts one set of lib pages, so set it on one of them.',
      ),
    );
    expect(() => configOf([{ domains: {}, syncPageLibs: false }])).toThrow(
      new Error(
        "A route in apps/portal/akan.config.ts sets syncPageLibs without a basePath: only a basePath has lib pages of its own, so set the app's syncPageLibs.",
      ),
    );
  });
});
