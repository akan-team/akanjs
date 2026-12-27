import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { APP_PERMISSIONS, BASE_PLUGINS } from "akanjs/native/config";
import { makeBoot } from "../../native/packages/cli/src/lib/boot";
import { pluginDecls } from "../../native/packages/cli/src/lib/native-plugins";
import { projectFromConfig } from "../../native/packages/cli/src/lib/project";
import type { AkanNativeTarget } from "../akanConfig";
import { NativeConfig } from "./nativeConfig";

const appPath = path.resolve(import.meta.dir, "../../../../apps/minimal");
const pluginsDir = path.resolve(import.meta.dir, "../../native/plugins");
const manifestOf = (id: string) => path.join(pluginsDir, id, "native-plugin.json");
const listed = readdirSync(pluginsDir)
  .filter((id) => existsSync(manifestOf(id)) && !(BASE_PLUGINS as readonly string[]).includes(id))
  .sort();
const withNeeds = (id: string): string[] => {
  const { dependencies = [] } = JSON.parse(readFileSync(manifestOf(id), "utf8")) as { dependencies?: string[] };
  return [...new Set([...dependencies.flatMap(withNeeds), id])];
};

const asked: Record<string, Partial<AkanNativeTarget>> = { health: { health: { read: ["steps"], page: "/privacy" } } };

const fingerprint = (platform: "ios" | "android", extra: Partial<AkanNativeTarget>) => {
  const { config } = NativeConfig.build({
    appPath,
    target: { name: "default", appName: "Memo", appId: "com.example.memo", version: "1.0.0", buildNum: 1, ...extra },
    webDir: path.join(appPath, "dist"),
    contributions: [],
    locales: ["en"],
    platform,
  });
  const project = projectFromConfig(config, appPath);
  return makeBoot(project.config, platform, pluginDecls(project.plugins, platform), false, project).nativeApi;
};

// A changed line ends the web updates of installed apps: list the member as `optional`, or say so in a changeset.
test("what a phone app is made of keeps the fingerprint its installed copies ask for web updates with", () => {
  const apps: [string, Partial<AkanNativeTarget>][] = [
    ["an app", {}],
    ["deepLinks", { deepLinks: { schemes: ["memo"] } }],
    ...Object.keys(APP_PERMISSIONS).map((name): [string, Partial<AkanNativeTarget>] => [
      `permission ${name}`,
      { permissions: [name], ...asked[name] } as Partial<AkanNativeTarget>,
    ]),
    ...listed.map((id): [string, Partial<AkanNativeTarget>] => [
      `plugin ${id}`,
      { plugins: withNeeds(id), ...asked[id] },
    ]),
  ];
  expect(
    apps.map(([name, extra]) => `${name}: ios ${fingerprint("ios", extra)}, android ${fingerprint("android", extra)}`),
  ).toMatchSnapshot();
});
