import path from "node:path";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { createServerEnvPlugin } from "../transforms/serverEnvPlugin";
import { ServerEnvProfile } from "../transforms/serverEnvProfile";

export interface BuildServerEnvOptions {
  environment?: string;
  profile?: string;
  secretEnv?: "read";
}

export class BuildServerEnv {
  readonly #app: App;
  readonly #environment?: string;
  readonly #profile?: string;
  readonly #secretEnv?: "read";
  #plugin: BunPlugin | null = null;
  #carried: string[] = [];
  #libEnvsLeftOut = new Map<string, Map<string, string[]>>();

  constructor(app: App, { environment, profile, secretEnv }: BuildServerEnvOptions) {
    this.#app = app;
    this.#environment = environment;
    this.#profile = profile;
    this.#secretEnv = secretEnv;
  }

  get dir() {
    return path.join(this.#app.cwdPath, "env");
  }

  get carried(): readonly string[] {
    return this.#carried;
  }

  get profiles() {
    return [...(this.#profile ? [this.#profile] : []), ...this.#carried];
  }

  carry(profiles: readonly string[]) {
    this.#carried = profiles.filter((profile) => profile !== this.#profile);
  }

  async assertShippable(environment: string) {
    for (const profile of this.profiles)
      await ServerEnvProfile.assertShippable({ envDir: this.dir, environment, profile });
  }

  //? One plugin for every server-side bundle of the build: the backend, the RSC worker and the SSR route bundle.
  plugin(baseEnv: string, branches: Iterable<string>): BunPlugin {
    this.#plugin ??= createServerEnvPlugin({
      envDir: this.dir,
      environment: this.#environment ?? baseEnv,
      environments: ["local", "testing", ...branches],
      profile: this.#profile,
      profiles: this.#carried,
      secrets: this.#secretEnv,
      onLibEnv: (file, { profile, profileFile, stripped }) => {
        if (profileFile || !stripped.length) return;
        const libEnvs = this.#libEnvsLeftOut.get(profile) ?? new Map<string, string[]>();
        this.#libEnvsLeftOut.set(profile, libEnvs.set(file, stripped));
      },
    });
    return this.#plugin;
  }

  tellLibEnvsLeftOut() {
    for (const [profile, libEnvs] of this.#libEnvsLeftOut) {
      const leftOut = ServerEnvProfile.leftOutNotice(profile, this.#app.workspace.workspaceRoot, libEnvs);
      if (leftOut) this.#app.logger.debug(leftOut);
    }
  }
}
