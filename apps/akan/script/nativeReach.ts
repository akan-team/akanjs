import type { AkanNativeAppConfig } from "akanjs";
import { NativeConfigResolver } from "../../../pkgs/@akanjs/devkit/akanConfig/nativeConfigResolver";
import { NativeConfig } from "../../../pkgs/@akanjs/devkit/mobile/nativeConfig";
import { type BootData, makeBoot } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/boot";
import { pluginDecls } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/native-plugins";
import { type PluginManifest, projectFromConfig } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { aclCheck, listenItem, loadAcl, scopePermits } from "../../../pkgs/@akanjs/native/packages/core/src/acl";
import { externalSchemes, schemeOf } from "../../../pkgs/@akanjs/native/packages/core/src/kernel";
import { BASES } from "../../../pkgs/@akanjs/native/plugins/filesystem/src/common";
import type { NativePlatform, NativeSetup, NativeSupport } from "../common/nativeSupport";
import { nativeRoot } from "./nativeManifests";
import type { NativePages } from "./nativePages";

type Shell = Exclude<NativePlatform, "web">;

interface Opening {
  /** As the plugin's page writes it. */
  setting: string;
  native: AkanNativeAppConfig;
}

interface Ask {
  /** What the call touches, by the fields of the manifest's `scope`. */
  touches?: Record<string, string>;
  /** Absent: an app may do it with the plugin's own setup alone. */
  opens?: Opening;
}

export interface NativeReachInput {
  support: Record<string, NativeSupport>;
  manifests: Record<string, PluginManifest>;
  slides: NativePages["slides"];
  asks?: Record<string, Ask[]>;
  openings?: Record<string, Opening>;
}

interface BuiltApp {
  boot: BootData;
  /** What the shell hands to other apps at all. */
  schemes: string[];
}

interface Call {
  id: string;
  name: string;
  isEvent: boolean;
  on: Shell[];
}

const shells: readonly Shell[] = ["ios", "android", "macos", "windows", "linux"];

const scores = "https://scores.example";
const plainServer: Ask = {
  touches: { url: "http://192.168.0.20:8080/status" },
  opens: { setting: "native.csp", native: { csp: { "connect-src": ["http://192.168.0.20:8080"] } } },
};

/** What a plugin with a `scope` in its manifest is asked for: one thing of each kind its page speaks of. */
const nativeAsks: Record<string, Ask[]> = {
  "external-view": [
    {
      touches: { origin: scores },
      opens: {
        setting: "native.desktop.externalView.allowOrigins",
        native: { desktop: { externalView: { allowOrigins: [scores] } } },
      },
    },
  ],
  filesystem: BASES.map((base) => ({
    touches: { base, path: "My App/notes.txt" },
    ...(base === "documents"
      ? { opens: { setting: "native.documentPaths", native: { documentPaths: ["My App/**"] } } }
      : {}),
  })),
  http: [{ touches: { url: "https://api.example/status" } }, plainServer],
  opener: [
    ...["https://example.com/", "mailto:kim@example.com", "tel:+82212345678"].map((url) => ({ touches: { url } })),
    { touches: { url: "maps://seoul" }, opens: { setting: "native.openUrls", native: { openUrls: ["maps://*"] } } },
  ],
  transfers: [{ touches: { url: "https://api.example/status" } }, plainServer],
};

/** Calls and events a manifest's `defaultPermissions` leave out. */
const nativeOpenings: Record<string, Opening> = {
  "external-view.evaluate": {
    setting: "externalView.evaluate",
    native: { desktop: { externalView: { evaluate: true } } },
  },
  "external-view.sendKey": {
    setting: "externalView.sendKey",
    native: { desktop: { externalView: { sendKey: true } } },
  },
  "print.sendFile": {
    setting: "desktop.print.sendFile",
    native: { desktop: { print: { sendFile: true } } },
  },
  "print.sendRaw": {
    setting: "desktop.print.sendRaw",
    native: { desktop: { print: { sendRaw: true } } },
  },
};

const settingValues: Record<string, AkanNativeAppConfig> = {
  updates: {
    updates: { url: "https://updates.example", publicKey: Buffer.alloc(32, 1).toString("base64") },
  },
  widgets: { widgets: { kinds: [{ id: "today", name: "Today", description: "Today's list" }] } },
  "widgets.liveActivities": { widgets: { liveActivities: { kinds: ["delivery"] } } },
  health: { health: { read: ["steps"], write: ["weight"], page: "/privacy" } },
  localNetwork: { localNetwork: { access: true } },
  incoming: { incoming: { page: "/incoming", share: { text: true } } },
  shortcuts: { shortcuts: [{ id: "new", title: "New", url: "/new" }] },
};

/** Asks the ACL a build writes whether an app that did as a plugin's docs page says may make each of its calls. */
export class NativeReach {
  readonly faults: string[] = [];
  /** `<id>.<call or event>` of all that a shell has. */
  readonly tried = new Set<string>();
  readonly #input: Required<NativeReachInput>;
  readonly #apps = new Map<string, BuiltApp>();

  constructor(input: NativeReachInput) {
    this.#input = { asks: nativeAsks, openings: nativeOpenings, ...input };
  }

  /** What a build of an app with nothing but `setup` and `native` in its `akan.config.ts` carries. */
  static appOf(platform: Shell, setup: NativeSetup, native: AkanNativeAppConfig = {}): BuiltApp {
    const { targets } = new NativeConfigResolver({ app: "shop", repoName: "shop", basePaths: new Set() }).resolve({
      ...NativeReach.#configOf(setup),
      ...native,
    });
    const [target] = Object.values(targets);
    const { config } = NativeConfig.build({
      appPath: nativeRoot,
      target,
      webDir: "web",
      contributions: [],
      locales: ["en"],
      platform,
      publicEnv: { AKAN_PUBLIC_ENV: "main" },
      ...(setup.by === "file" ? { backgroundHandlers: [] } : {}),
    });
    const project = projectFromConfig(config, nativeRoot);
    const boot = makeBoot(project.config, platform, pluginDecls(project.plugins, platform), false, project);
    return {
      boot: JSON.parse(JSON.stringify(boot)) as BootData,
      schemes: externalSchemes(project.config.security?.shell?.externalSchemes),
    };
  }

  static #configOf(setup: NativeSetup): AkanNativeAppConfig {
    if (setup.by === "always" || setup.by === "file") return {};
    if (setup.by === "setting") return settingValues[setup.name] ?? {};
    if (setup.by !== "background") return { [setup.by]: [setup.name] };
    //? The build refuses a background name without the permission it goes on with.
    return {
      background: [setup.name],
      permissions: ["bluetooth", "location", "microphone"],
      ios: { infoPlist: { NSLocationAlwaysAndWhenInUseUsageDescription: "The app tells you when you arrive." } },
    } as AkanNativeAppConfig;
  }

  run(): this {
    const { support, manifests, asks, openings } = this.#input;
    for (const id of Object.keys(support)) this.#plugin(id);
    for (const id of Object.keys(asks).filter((entry) => !manifests[entry]?.scope))
      this.faults.push(`${id}  is asked for things in nativeReach.ts, and has no scope`);
    for (const name of Object.keys(openings).filter((entry) => !this.tried.has(entry)))
      this.faults.push(`${name}  is opened by a setting in nativeReach.ts, and no plugin has it`);
    return this;
  }

  #plugin(id: string) {
    const { support, manifests, asks, openings } = this.#input;
    const { methods = {}, events = {}, setup } = support[id] ?? {};
    if (setup?.by === "setting" && !settingValues[setup.name])
      return void this.faults.push(`${id}  is set up by native.${setup.name}; give it a value in nativeReach.ts`);
    const fields = Object.keys(manifests[id]?.scope?.fields ?? {});
    const things = asks[id];
    if (fields.length && !things)
      return void this.faults.push(`${id}  has a scope; say in nativeReach.ts what its calls are asked for`);
    const scoped = Object.keys(methods).filter((name) => this.#takes(id, name, fields));
    if (fields.length && !scoped.length)
      this.faults.push(`${id}  has a scope, and no call on its page takes any of ${fields.join(", ")}`);
    for (const [name, platforms] of Object.entries({ ...methods, ...events })) {
      const call = { id, name, isEvent: name in events, on: shells.filter((shell) => platforms.includes(shell)) };
      if (!call.on.length) continue;
      this.tried.add(`${id}.${name}`);
      if (!scoped.includes(name)) this.#ask(call, { opens: openings[`${id}.${name}`] });
      else for (const thing of things ?? []) this.#ask(call, thing);
    }
  }

  #slidesOf(id: string) {
    return this.#input.slides.filter((slide) => slide.id === id);
  }

  /** `url` of `openUrl({ url })`, and `origin` of `open({ url, allowOrigins })`. */
  #takes(id: string, name: string, fields: string[]) {
    const args = this.#slidesOf(id)
      .flatMap(({ calls }) => calls)
      .filter((key) => key.startsWith(`${name}(`))
      .map((key) => key.slice(name.length).toLowerCase())
      .join(" ");
    return fields.some((field) => args.includes(field.toLowerCase()));
  }

  #ask(call: Call, { touches, opens }: Ask) {
    const what = `${call.id}.${call.name}${touches ? ` for ${Object.values(touches).join(":")}` : ""}`;
    const fault = (on: Shell[], text: string) => {
      if (on.length) this.faults.push(`${what}  ${text} on ${on.join(", ")}`);
    };
    const refused = call.on.filter((platform) => !this.#isAllowed(call, platform, touches));
    if (!opens) return fault(refused, "is refused, and nativeReach.ts knows no setting that opens it");
    fault(
      call.on.filter((platform) => !refused.includes(platform)),
      `is allowed without ${opens.setting}`,
    );
    fault(
      call.on.filter((platform) => !this.#isAllowed(call, platform, touches, opens.native)),
      `is refused with ${opens.setting} too`,
    );
    if (!this.#slidesOf(call.id).some(({ text }) => text.includes(opens.setting)))
      this.faults.push(`${what}  opens with ${opens.setting}, which its page does not name`);
  }

  #isAllowed(call: Call, platform: Shell, touches: Ask["touches"], native?: AkanNativeAppConfig) {
    const { id, name, isEvent } = call;
    const { boot, schemes } = this.#appFor(id, platform, native);
    const decl = boot.plugins[id];
    if (!decl || (decl !== "web" && !decl.web && !decl[isEvent ? "events" : "methods"].includes(name))) return false;
    const { allowed, scope } = aclCheck(loadAcl(boot).acl, id, isEvent ? listenItem(name) : name);
    if (!allowed || !touches) return allowed;
    if (id === "opener" && !schemes.includes(schemeOf(touches.url ?? "") ?? "")) return false;
    const { pathFields, urlFields } = this.#input.manifests[id]?.scope ?? {};
    return scopePermits(scope, touches, pathFields, urlFields);
  }

  #appFor(id: string, platform: Shell, native?: AkanNativeAppConfig) {
    const setup = this.#input.support[id]?.setup ?? { by: "always" };
    const key = JSON.stringify([platform, setup, native]);
    const app = this.#apps.get(key) ?? NativeReach.appOf(platform, setup, native);
    this.#apps.set(key, app);
    return app;
  }
}
