import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NativePackageGuard } from "./nativePackageGuard";

let root = "";

const manifest = (name: string, rest: object = {}) => JSON.stringify({ name, version: "1.0.0", ...rest });
const files: { [file: string]: string | Buffer } = {
  "node_modules/static-addon/package.json": manifest("static-addon"),
  "node_modules/static-addon/index.js": 'module.exports = require("./build/addon.node");\n',
  "node_modules/static-addon/build/addon.node": "addon",
  "node_modules/found-addon/package.json": manifest("found-addon"),
  "node_modules/found-addon/index.js":
    'const path = require("node:path");\nmodule.exports = () => require(path.join(__dirname, "build", "found.node"));\n',
  "node_modules/found-addon/build/found.node": "addon",
  "node_modules/picture/package.json": manifest("picture", {
    optionalDependencies: { "@picture/one-os": "1.0.0", "@picture/other-os": "1.0.0" },
  }),
  "node_modules/picture/index.js": 'module.exports = (os) => require("@picture/" + os);\n',
  "node_modules/@picture/one-os/package.json": manifest("@picture/one-os", { os: ["linux"], main: "picture.node" }),
  "node_modules/@picture/one-os/picture.node": "addon",
  "node_modules/report/package.json": manifest("report"),
  "node_modules/report/index.js": 'const picture = require("picture");\nmodule.exports = () => picture("one-os");\n',
  "node_modules/converter/package.json": manifest("converter"),
  "node_modules/converter/index.js": 'module.exports = () => __dirname + "/vendor/convert";\n',
  "node_modules/converter/vendor/convert": Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]),
  "node_modules/plain/package.json": manifest("plain", { sideEffects: false }),
  "node_modules/plain/index.js": 'export const plain = () => "plain";\n',
  "node_modules/plain/LICENSE": "MIT\n",
  "node_modules/unused-addon/package.json": manifest("unused-addon", { sideEffects: false }),
  "node_modules/unused-addon/index.js": 'export const load = () => import.meta.dir + "/x.node";\n',
  "node_modules/unused-addon/x.node": "addon",
  "libs/media/srvkit/image.ts": 'import found from "found-addon";\nexport const image = () => found();\n',
  "libs/media/common/index.ts": 'export { load } from "unused-addon";\nexport { plain } from "plain";\n',
  "apps/portal/main.ts":
    'import { image } from "../../libs/media/srvkit/image";\nimport report from "report";\nconsole.log(image, report);\n',
  "apps/portal/green.ts":
    'import addon from "static-addon";\nimport { plain } from "../../libs/media/common";\nconsole.log(addon, plain);\n',
  "apps/portal/tool.ts": 'import convert from "converter";\nconsole.log(convert());\n',
};

const metafileOf = async (entry: string, external: string[] = []) => {
  const result = await Bun.build({
    entrypoints: [path.join(root, "apps", "portal", entry)],
    outdir: path.join(root, "out", entry),
    target: "bun",
    metafile: true,
    external,
  });
  expect(result.success).toBe(true);
  return result.metafile;
};

const messageOf = async (metafiles: (Bun.BuildMetafile | undefined)[]) => {
  const dependencies = Object.fromEntries(["found-addon", "report", "static-addon"].map((name) => [name, "1.0.0"]));
  const getPackageJson = async () => ({ name: "repo", version: "1.0.0", dependencies }) as never;
  return await NativePackageGuard.assert(metafiles, {
    name: "portal",
    workspace: { workspaceRoot: root, getPackageJson },
  }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
};

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "native-guard-"));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("NativePackageGuard", () => {
  test("names each package whose native file stayed behind, who imports it, and the line that keeps it out", async () => {
    const main = await metafileOf("main.ts");
    expect(await messageOf([main, undefined, main])).toBe(
      [
        "The server bundle holds packages without their native files, so they fail where the build runs:",
        "  found-addon (build/found.node), imported by libs/media/srvkit/image.ts",
        "  picture (@picture/one-os), imported by apps/portal/main.ts through report",
        "Keep them out of the bundle, and the image installs them whole. Beside the names already there:",
        '  libs/media/akan.config.ts: externalLibs: ["found-addon"],',
        '  apps/portal/akan.config.ts: externalLibs: ["report"],',
      ].join("\n"),
    );
  });

  test("names a package that brings a program without an extension", async () => {
    expect(await messageOf([await metafileOf("tool.ts")])).toContain(
      "converter (vendor/convert), imported by apps/portal/tool.ts",
    );
  });

  test("passes a native file the bundler took along, a package left outside, and one that no code uses", async () => {
    expect(await messageOf([await metafileOf("green.ts")])).toBeNull();
    expect(await messageOf([await metafileOf("main.ts", ["found-addon", "report"])])).toBeNull();
  });
});
