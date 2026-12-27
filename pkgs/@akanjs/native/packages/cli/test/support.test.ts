import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeBoot } from "../src/lib/boot.ts";
import { nativeApi, nativeApiHash } from "../src/lib/compat.ts";
import { androidPlugins, iosPlugins, pageDecls, pluginDecls } from "../src/lib/native-plugins.ts";
import { loadProject, type PluginManifest, type ResolvedPlugin, resolvePlugins } from "../src/lib/project.ts";
import { readPluginSpec } from "../src/lib/spec.ts";

const ROOT = join(import.meta.dir, "../../..");
const plugins = resolvePlugins(
  join(ROOT, "plugins"),
  readdirSync(join(ROOT, "plugins"))
    .filter((id) => existsSync(join(ROOT, "plugins", id, "native-plugin.json")))
    .map((id) => `./${id}`),
);

/** Methods whose whole native body is one UNSUPPORTED rejection, as "<plugin>.<method>". */
const REFUSALS = {
  ios: /func (\w+)\([^{]*\{\s*reply\.reject\(\.unsupported,[^\n]*\)\s*\}/g,
  android: /override fun (\w+)\([^=]*=\s*reply\.reject\(AkanNativeErrorCode\.UNSUPPORTED,[^\n]*\)\n/g,
};
/** What a build leaves out by itself: the shell takes a plugin's own `unsupported` out of what the page is told. */
const LEFT_OUT = /var unsupported: Set<String> \{ \[([^\]]+)\] \}/;
const refused = (platform: "ios" | "android") =>
  (platform === "ios" ? iosPlugins(plugins) : androidPlugins(plugins)).flatMap(({ plugin, sources }) =>
    sources.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      const leftOut = LEFT_OUT.exec(text)?.[1] ?? "";
      return [...text.matchAll(REFUSALS[platform])]
        .filter((m) => !leftOut.includes(`"${m[1]}"`))
        .map((m) => `${plugin.manifest.id}.${m[1]}`);
    }),
  );

describe("what the page is told a phone can do (PL-4)", () => {
  test("a method the platform only refuses is not declared to the page", () => {
    expect(refused("ios").sort()).toEqual([
      "app.exit",
      "app.minimize",
      "camera.takeRestored",
      "file-picker.takeRestored",
      "incoming.setTargets",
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

  test("what print leaves to the app's config was never counted, so installed apps still take web updates", async () => {
    const project = await loadProject(join(ROOT, "examples/sample"));
    const fingerprint = (platform: "ios" | "android", defaultPermissions?: string[]) => {
      const plugins = project.plugins.map((plugin) =>
        plugin.manifest.id === "print" ? { ...plugin, manifest: { ...plugin.manifest, defaultPermissions } } : plugin,
      );
      return makeBoot(project.config, platform, pluginDecls(plugins, platform), false, { ...project, plugins })
        .nativeApi;
    };
    const kept = project.plugins.find(({ manifest }) => manifest.id === "print")?.manifest.defaultPermissions;
    expect(kept).toBeArray();
    for (const platform of ["ios", "android"] as const) expect(fingerprint(platform, kept)).toBe(fingerprint(platform));
  });

  describe("a plugin whose every method is optional", () => {
    const platforms = ["ios", "android", "macos", "windows", "linux"] as const;
    const only = (id: string) => plugins.filter(({ manifest }) => manifest.id === id);
    //? As akanjs does it: every plugin of the list is granted on every platform.
    const hashes = async (added: ResolvedPlugin[]) => {
      const project = await loadProject(join(ROOT, "examples/sample"));
      const listed = [...only("app"), ...added];
      const permissions = listed.map(({ manifest }) => `${manifest.id}:default`);
      const config = { ...project.config, capabilities: [{ identifier: "app", permissions }] };
      return platforms.map((platform) => {
        const decls = pluginDecls(listed, platform);
        return makeBoot(config, platform, decls, false, { ...project, config, plugins: listed }).nativeApi;
      });
    };

    test("leaves an app's native API as it is, and no other plugin does", async () => {
      const without = await hashes([]);
      const leaving: string[] = [];
      for (const plugin of plugins.filter(({ manifest }) => manifest.id !== "app"))
        if ((await hashes([plugin])).some((hash, index) => hash === without[index])) leaving.push(plugin.manifest.id);
      expect(leaving.sort()).toEqual(["barcode", "documents"]);
      for (const id of leaving) expect(await hashes(only(id)), id).toEqual(without);
    });

    test("counts again with a method that is not optional, or with an event", async () => {
      const without = await hashes([]);
      for (const changed of [{ methods: ["read", "scan", "later"] }, { optional: ["read"] }, { events: ["seen"] }]) {
        const plugin = only("barcode").map((p) => ({ ...p, manifest: { ...p.manifest, ...changed } }));
        const same = (await hashes(plugin)).filter((hash, index) => hash === without[index]);
        expect(same, JSON.stringify(changed)).toEqual([]);
      }
    });
  });

  test("a permission type lists every state Android answers with", () => {
    const shell = readFileSync(join(ROOT, "native/android/src/com/akanjs/runtime/AkanNativePlugin.kt"), "utf8");
    const named = /object AkanNativePermission \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    const states = [...named.matchAll(/"([a-z-]+)"/g)].map((m) => m[1] ?? "");
    expect(states).toHaveLength(4);
    // One that is compared on the spot goes no further: bluetooth answers states of its own.
    const compared = /context\.permissionState\(\w+\) == AkanNativePermission\.\w+/g;
    const asking = androidPlugins(plugins).filter(({ sources }) =>
      sources.some((file) => readFileSync(file, "utf8").replace(compared, "").includes("context.permissionState(")),
    );
    const ids = asking.map(({ plugin }) => plugin.manifest.id);
    expect(ids).toContain("camera");
    expect(ids).not.toContain("bluetooth");
    for (const { plugin } of asking) {
      const { declarations } = readPluginSpec(plugin.dir);
      const type = [...declarations.values()].find((d) => d.name.endsWith("PermissionState"));
      const values = type?.kind === "alias" && type.type.kind === "literal" ? type.type.values : [];
      const listed = values.filter((state) => state !== "unknown"); // iOS's answer where it tells none
      expect(listed.sort(), plugin.manifest.id).toEqual([...states].sort());
    }
  });
});
