import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeBoot } from "../src/lib/boot.ts";
import { nativeApi, nativeApiHash } from "../src/lib/compat.ts";
import { androidPlugins, iosPlugins, pageDecls, pluginDecls } from "../src/lib/native-plugins.ts";
import { loadProject, type PluginManifest, resolvePlugins } from "../src/lib/project.ts";
import { readPluginSpec } from "../src/lib/spec.ts";

const ROOT = join(import.meta.dir, "../../..");
const plugins = readdirSync(join(ROOT, "plugins"))
  .filter((id) => existsSync(join(ROOT, "plugins", id, "native-plugin.json")))
  .flatMap((id) => resolvePlugins(join(ROOT, "plugins", id), ["."]));

/** Methods whose whole native body is one UNSUPPORTED rejection, as "<plugin>.<method>". */
const REFUSALS = {
  ios: /func (\w+)\([^{]*\{\s*reply\.reject\(\.unsupported,[^\n]*\)\s*\}/g,
  android: /override fun (\w+)\([^=]*=\s*reply\.reject\(AkanNativeErrorCode\.UNSUPPORTED,[^\n]*\)\n/g,
};
const refused = (platform: "ios" | "android") =>
  (platform === "ios" ? iosPlugins(plugins) : androidPlugins(plugins)).flatMap(({ plugin, sources }) =>
    sources.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(REFUSALS[platform])].map((m) => `${plugin.manifest.id}.${m[1]}`),
    ),
  );

describe("what the page is told a phone can do (PL-4)", () => {
  test("a method the platform only refuses is not declared to the page", () => {
    expect(refused("ios").sort()).toEqual([
      "app.exit",
      "app.minimize",
      "camera.takeRestored",
      "file-picker.takeRestored",
      "widget.requestPin",
    ]);
    expect(refused("android")).toEqual(["widget.setControl"]);
    for (const platform of ["ios", "android"] as const) {
      const told = pageDecls(pluginDecls(plugins, platform), plugins, platform);
      for (const name of refused(platform)) {
        const [id, method] = name.split(".") as [string, string];
        const decl = told[id] as { methods: string[] };
        expect(decl.methods.length, name).toBeGreaterThan(0);
        expect(decl.methods, name).not.toContain(method);
      }
    }
  });

  test("leaving it out keeps the native API, so installed apps still take web updates", async () => {
    const project = await loadProject(join(ROOT, "examples/sample"));
    const decls = pluginDecls(project.plugins, "ios");
    const boot = makeBoot(project.config, "ios", decls, false, project);
    expect((boot.plugins.app as { methods: string[] }).methods).toEqual(["getInfo", "getLaunchUrl"]);
    expect((decls.app as { methods: string[] }).methods).toEqual(["getInfo", "getLaunchUrl", "exit", "minimize"]);
    expect(boot.nativeApi).toBe(nativeApiHash(nativeApi(project, "ios", decls, boot.acl, boot.runtimeVersion)));
  });

  test("a method added later is told to the page, and installed apps still take web updates", async () => {
    const project = await loadProject(join(ROOT, "examples/sample"));
    const fingerprint = (added: Partial<PluginManifest>) => {
      const plugins = project.plugins.map((plugin) =>
        plugin.manifest.id === "haptics" ? { ...plugin, manifest: { ...plugin.manifest, ...added } } : plugin,
      );
      const boot = makeBoot(project.config, "ios", pluginDecls(plugins, "ios"), false, { ...project, plugins });
      return { hash: boot.nativeApi, told: (boot.plugins.haptics as { methods: string[] }).methods };
    };
    const methods = [...(project.plugins.find(({ manifest }) => manifest.id === "haptics")?.manifest.methods ?? [])];
    const before = fingerprint({});
    const added = fingerprint({ methods: [...methods, "later"], optional: ["later"] });
    expect(added).toEqual({ hash: before.hash, told: [...before.told, "later"] });
    expect(fingerprint({ methods: [...methods, "later"] }).hash).not.toBe(before.hash);
  });

  //? `permissions: ["barcode"]` named no plugin in 4.0.2, and akanjs grants every plugin of the list on every platform.
  test("the barcode plugin changes nothing where it has no part, so those apps still take web updates", async () => {
    const project = await loadProject(join(ROOT, "examples/sample"));
    const fingerprint = (platform: "ios" | "android" | "macos" | "windows" | "linux", ids: string[]) => {
      const plugins = resolvePlugins(ROOT, ids);
      const config = {
        ...project.config,
        capabilities: [{ identifier: "app", permissions: ids.map((id) => `${id}:default`) }],
      };
      return makeBoot(config, platform, pluginDecls(plugins, platform), false, { ...project, config, plugins })
        .nativeApi;
    };
    const changed = (["ios", "android", "macos", "windows", "linux"] as const).filter(
      (platform) =>
        fingerprint(platform, ["app", "preferences", "barcode"]) !== fingerprint(platform, ["app", "preferences"]),
    );
    expect(changed).toEqual(["ios", "macos"]);
  });

  test("a permission type lists every state Android answers with", () => {
    const shell = readFileSync(join(ROOT, "native/android/src/com/akanjs/runtime/AkanNativePlugin.kt"), "utf8");
    const named = /object AkanNativePermission \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    const states = [...named.matchAll(/"([a-z-]+)"/g)].map((m) => m[1] ?? "");
    expect(states).toHaveLength(4);
    const asking = androidPlugins(plugins).filter(({ sources }) =>
      sources.some((file) => readFileSync(file, "utf8").includes("context.permissionState(")),
    );
    expect(asking.map(({ plugin }) => plugin.manifest.id)).toContain("camera");
    for (const { plugin } of asking) {
      const { declarations } = readPluginSpec(plugin.dir);
      const type = [...declarations.values()].find((d) => d.name.endsWith("PermissionState"));
      const listed = type?.kind === "alias" && type.type.kind === "literal" ? [...type.type.values] : [];
      expect(listed.sort(), plugin.manifest.id).toEqual([...states].sort());
    }
  });
});
