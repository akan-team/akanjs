import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { CsrArtifactBuilder } from "./csrArtifactBuilder";
import { CsrChunks } from "./csrChunks";

const makeTempRoot = tempDirs("akan-csr-artifact-");
const akanjsRoot = path.resolve(import.meta.dir, "../../../akanjs");

const paths = { compilerOptions: { paths: { "@apps/*": ["./apps/*"] } } };

const appOf = async (i18n: { defaultLocale: string; locales: string[] }) => {
  const root = await makeTempRoot();
  const appDir = path.join(root, "apps/demo");
  await write(path.join(root, "tsconfig.json"), JSON.stringify(paths));
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules", "akanjs"));
  await symlink(
    path.dirname(Bun.resolveSync("react/package.json", akanjsRoot)),
    path.join(root, "node_modules", "react"),
  );
  await write(path.join(appDir, "client.ts"), "export {};\n");
  await write(path.join(appDir, "env/env.client.ts"), "export const env = {};\n");
  await write(path.join(appDir, "lib/dict.ts"), "export const getAllDictionary = () => ({});\n");
  await write(
    path.join(appDir, "page/_index.tsx"),
    'import { page } from "akanjs/client";\nexport default page().render(() => null);\n',
  );
  return {
    name: "demo",
    cwdPath: appDir,
    dist: { cwdPath: path.join(root, "dist/apps/demo") },
    workspace: { workspaceRoot: root },
    getPageKeys: async () => ["./_index.tsx"],
    getConfig: async () => ({ basePaths: [], optimizeImports: [], barrelImports: [], i18n }),
    getTsConfig: async () => paths,
    getPublicEnv: () => ({}),
    log: () => undefined,
    verbose: () => undefined,
    logger: { warn: () => undefined },
  };
};

describe("CsrArtifactBuilder.build", () => {
  test("names the app's default locale on the shell a native app opens before its bundle runs", async () => {
    const app = await appOf({ defaultLocale: "ko", locales: ["en", "ko"] });

    const built = await new CsrArtifactBuilder(app as never, BuildTarget.production(app as never)).build();

    const html = await Bun.file(path.join(built?.outputDir ?? "", "index.html")).text();
    expect(html).toContain('<html lang="ko">');
  }, 30_000);

  test("writes the reload for scripts a deploy took ahead of the scripts themselves", async () => {
    const app = await appOf({ defaultLocale: "en", locales: ["en"] });

    const built = await new CsrArtifactBuilder(app as never, BuildTarget.production(app as never)).build();

    const html = await Bun.file(path.join(built?.outputDir ?? "", "index.html")).text();
    const entry = html.search(/<script\b(?![^>]*\sasync)[^>]*\ssrc="\.\/_akan\/csr\//);
    expect(html.indexOf(CsrChunks.goneScript)).toBeGreaterThan(0);
    expect(entry).toBeGreaterThan(html.indexOf(CsrChunks.goneScript));
  }, 30_000);
});
