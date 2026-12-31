import { describe, expect, test } from "bun:test";
import { MissingPackage } from "./missingPackage";

describe("MissingPackage", () => {
  test("names what Bun's bundler and its runtime could not find, a scope kept and a subpath dropped", () => {
    const messages = [
      'Could not resolve: "slugify". Maybe you need to "bun install"?',
      "Cannot find package 'pretty-ms' imported from /srv/app/apps/shop/lib/task/task.service.ts",
      "Cannot find package '@scope/kit' imported from /srv/a.ts\nCould not resolve: \"@scope/kit/deep.js\"",
    ];
    expect(messages.map(MissingPackage.namesIn)).toEqual([["slugify"], ["pretty-ms"], ["@scope/kit"]]);
  });

  test("names no file, alias or builtin, which no install brings", () => {
    const messages = [
      "Cannot find module './post/post.constant' imported from /srv/app/apps/shop/lib/cnst.ts",
      'Could not resolve: "../ui/Card"',
      "Cannot find module '/srv/app/apps/shop/gone.ts' imported from /srv/a.ts",
      'Could not resolve: "@apps/shop/ui"',
      "Cannot find package '@libs/billing' imported from /srv/a.ts",
      'Could not resolve: "node:fsx"',
      "Unexpected token",
    ];
    expect(messages.flatMap(MissingPackage.namesIn)).toEqual([]);
  });
});
