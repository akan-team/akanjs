import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { TestFolders } from "akanjs/test/testFolders";
import { MissingPackage } from "./missingPackage";

const folders: ReturnType<typeof TestFolders.make>[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => folder.remove()));
});

const workspaceWith = async (...packages: string[]) => {
  const folder = TestFolders.make("akan-missing-package");
  folders.push(folder);
  for (const file of packages) await Bun.write(path.join(folder.dir, file, "package.json"), "{}\n");
  return folder.dir;
};

describe("MissingPackage", () => {
  test("names a package that is not there, a scope kept and a subpath dropped", async () => {
    const root = await workspaceWith();
    const messages = [
      'Could not resolve: "slugify". Maybe you need to "bun install"?',
      "Cannot find package 'pretty-ms' imported from /srv/app/apps/shop/lib/task/task.service.ts",
      "Cannot find module 'pretty-ms/x' imported from /srv/app/apps/shop/lib/task/task.service.ts",
      "Cannot find module '@scope/kit' imported from /srv/a.ts\nCould not resolve: \"@scope/kit/deep.js\"",
    ];
    expect(messages.map((message) => MissingPackage.in(message, root))).toEqual([
      ["slugify"],
      ["pretty-ms"],
      ["pretty-ms"],
      ["@scope/kit"],
    ]);
  });

  test("names none for a wrong path into a package that is there, in the workspace, around it, in one scope or as source", async () => {
    const root = await workspaceWith(
      "node_modules/akanjs",
      "node_modules/@scope/kit",
      "shop/libs/shared/node_modules/react-icons",
      "shop/pkgs/@shop/kit",
    );
    const messages = [
      'Could not resolve: "akanjs/uii"',
      "Cannot find module 'akanjs/uii' imported from /srv/a.ts",
      'Could not resolve: "@scope/kit/zz". Maybe you need to "bun install"?',
      'Could not resolve: "react-icons/zz"',
      'Could not resolve: "@shop/kit/zz"',
    ];
    expect(messages.flatMap((message) => MissingPackage.in(message, path.join(root, "shop")))).toEqual([]);
  });

  test("names the package whose stylesheet a page or a stylesheet imports", async () => {
    const root = await workspaceWith();
    const message =
      'Boot build failed: [css] failed to resolve stylesheet import "some-picker/dist/style.css" from /srv/app/apps/shop/page';
    expect(MissingPackage.in(message, root)).toEqual(["some-picker"]);
  });

  test("names no file, alias or built-in, which no install brings", async () => {
    const root = await workspaceWith();
    const messages = [
      "Cannot find module './post/post.constant' imported from /srv/app/apps/shop/lib/cnst.ts",
      'Could not resolve: "../ui/Card"',
      "Cannot find module '/srv/app/apps/shop/gone.ts' imported from /srv/a.ts",
      'Could not resolve: "@apps/shop/ui"',
      "Cannot find package '@libs/billing' imported from /srv/a.ts",
      'Could not resolve: "node:fsx". Maybe you need to "bun install"?',
      "Cannot find package 'bun:sqlit' imported from /srv/a.ts",
      "Cannot find module 'fs/promisess' imported from /srv/a.ts",
      "Unexpected token",
    ];
    expect(messages.flatMap((message) => MissingPackage.in(message, root))).toEqual([]);
  });

  test("names no path alias of a tsconfig, of the workspace or of an app, but a package that only begins like one", async () => {
    const root = await workspaceWith();
    const tsconfig = (paths: string) => `{ // paths\n  "compilerOptions": { "paths": { ${paths} }, },\n}\n`;
    await Bun.write(path.join(root, "tsconfig.json"), tsconfig('"kit": ["./kit.ts"], "*": ["./types/*"]'));
    await Bun.write(
      path.join(root, "apps/shop/tsconfig.json"),
      tsconfig('"@ui/*": ["./ui/*"], "assets/img/*": ["./i/*"]'),
    );
    const inside = ['"@ui/Button"', '"@ui/Card/Head"', '"kit"', '"assets/img/logo.png"'];
    expect(inside.flatMap((path) => MissingPackage.in(`Could not resolve: ${path}`, root))).toEqual([]);
    const outside = ['"@uikit/Button"', '"kitten"', '"slugify"'];
    expect(outside.flatMap((path) => MissingPackage.in(`Could not resolve: ${path}`, root))).toEqual([
      "@uikit/Button",
      "kitten",
      "slugify",
    ]);
  });
});
